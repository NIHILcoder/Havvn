import { createHash, randomBytes } from 'node:crypto';
import { parseSeedCall, seedCallHash, seedCallText, SEED_CALL_HISTORY_LIMIT, SEED_CALL_LIFETIME, SEED_CALL_WINDOW } from '../../shared/seed-calls';
import type { SeedCallAction, SeedCallError, SeedCallFrame, SeedCallState } from '../../shared/seed-calls';
import type { Download, RoomChatMessage } from '../../shared/types';

const CLOCK_SKEW = 2 * 60_000;
const MAX_ACTIVE = 2;

interface Room {
  id: string;
  name: string;
  available: boolean;
  bans?: string[];
}

interface SeedCallDependencies {
  downloads(): Promise<Download[]>;
  download(id: string): Promise<Download | null>;
  update(id: string, fields: Partial<Download>): Promise<void>;
  rooms(): Room[];
  chat(roomId: string): RoomChatMessage[];
  self(): string;
  send(roomId: string, text: string, id?: string): Promise<unknown>;
  native(): Promise<boolean>;
  start(id: string, request: string, until: number): Promise<boolean>;
  stop(id: string, request: string): Promise<void>;
  onError(error: unknown): void;
}

interface Call {
  id: string;
  by: string;
  hash: string;
  at: number;
  expiresAt: number;
  closed: boolean;
  readyBy: Set<string>;
}

/** Project only original authenticated messages. Chat edits never change a call. */
export function readSeedCalls(messages: readonly RoomChatMessage[], bans: readonly string[], now: number): Map<string, Call> {
  const calls = new Map<string, Call>();
  const responses: { frame: Exclude<SeedCallFrame, { kind: 'call' }>; message: RoomChatMessage }[] = [];
  for (const message of messages) {
    if (message.chatV !== 2 || !message.pub || !message.sig || !message.contextSig || bans.includes(message.memberId) ||
        !Number.isSafeInteger(message.at) || message.at > now + CLOCK_SKEW || now >= message.at + SEED_CALL_LIFETIME) continue;
    const frame = parseSeedCall(message.text);
    if (!frame) continue;
    if (frame.kind === 'call') {
      if (frame.expiresAt <= now || frame.expiresAt > message.at + SEED_CALL_LIFETIME + CLOCK_SKEW) continue;
      calls.set(message.id, { id: message.id, by: message.memberId, hash: frame.hash, at: message.at,
        expiresAt: frame.expiresAt, closed: false, readyBy: new Set() });
    } else responses.push({ frame, message });
  }
  for (const { frame, message } of responses) {
    const call = calls.get(frame.request);
    if (!call || message.at < call.at - CLOCK_SKEW) continue;
    if (frame.kind === 'close' && call.by === message.memberId) call.closed = true;
    if (frame.kind === 'ready' && call.by !== message.memberId) call.readyBy.add(message.memberId);
  }
  return calls;
}

export class SeedCalls {
  private readonly working = new Map<string, { call: Call; cancelled: boolean }>();
  private readonly actions = new Set<string>();
  private readonly retryAt = new Map<string, number>();
  private ticking = false;
  private nextIdleScanAt = 0;

  constructor(private readonly deps: SeedCallDependencies) {}

  async state(id: string): Promise<SeedCallState> {
    const d = await this.deps.download(id);
    if (d?.seedCallRoom || d?.seedCallRequest || d?.seedCallLease) this.nextIdleScanAt = 0;
    const known = !!d && seedCallHash(d.infoHash) && d.status !== 'removed';
    const rooms = known ? this.deps.rooms() : [];
    const now = Date.now();
    const request = d?.seedCallRequest;
    const room = request && rooms.find(r => r.id === request.roomId);
    const call = room && request && this.calls(room, now).get(request.id);
    return {
      rooms: rooms.filter(r => r.available).map(({ id, name }) => ({ id, name })),
      canRequest: known && d.progress < 1,
      canOffer: known && d.progress === 1 && await this.deps.native(),
      roomId: d?.seedCallRoom?.id,
      request: room && request && !call?.closed && now < (call?.expiresAt ?? request.at + SEED_CALL_LIFETIME)
        ? { roomId: room.id, published: !!call, ready: !!call?.readyBy.size, cancelled: !!request.cancelled,
          expiresAt: call?.expiresAt ?? request.at + SEED_CALL_LIFETIME } : undefined,
      seeding: !!d?.seedCallLease && d.status === 'seeding',
    };
  }

  async act(id: string, roomId: string, action: SeedCallAction): Promise<SeedCallError | undefined> {
    if (this.actions.has(id)) return 'busy';
    this.actions.add(id);
    try {
      const d = await this.deps.download(id);
      if (!d || d.status === 'removed') return 'download';
      if (action === 'disable') {
        await this.deps.update(id, { seedCallRoom: undefined });
        await this.stop(d);
        return;
      }
      const now = Date.now();
      const room = this.deps.rooms().find(r => r.id === roomId);
      if (action === 'cancel') {
        if (d.seedCallRequest?.roomId !== roomId) return;
        await this.deps.update(id, { seedCallRequest: { ...d.seedCallRequest, cancelled: true } });
        if (room?.available) await this.close(d);
        return;
      }
      if (!room?.available) return 'room';
      if (!seedCallHash(d.infoHash)) return 'download';
      if (action === 'enable') {
        if (!await this.deps.native()) return 'unsupported';
        if (d.progress !== 1) return 'download';
        if (d.seedCallRoom?.id !== roomId) {
          await this.stop(d);
          await this.deps.update(id, { seedCallRoom: { id: roomId, enabledAt: now } });
        }
        return;
      }
      if (d.progress >= 1) return 'download';
      const calls = this.calls(room, now);
      if (d.seedCallRequest && now < d.seedCallRequest.at + SEED_CALL_LIFETIME) {
        if (d.seedCallRequest.roomId !== roomId || d.seedCallRequest.cancelled) return 'busy';
        if (!calls.has(d.seedCallRequest.id)) {
          await this.publish(d.infoHash, d.seedCallRequest);
        }
        return;
      }
      if ([...calls.values()].filter(c => c.by === this.deps.self() && !c.closed).length >= 5) return 'full';
      const request = { id: randomBytes(16).toString('hex'), roomId, at: now };
      await this.deps.update(id, { seedCallRequest: request });
      await this.publish(d.infoHash, request);
    } finally {
      this.actions.delete(id);
      this.nextIdleScanAt = 0;
    }
  }

  private calls(room: Room, now: number): Map<string, Call> {
    return readSeedCalls(this.deps.chat(room.id), room.bans ?? [], now);
  }

  private publish(hash: string, request: NonNullable<Download['seedCallRequest']>): Promise<unknown> {
    const expiresAt = request.at + SEED_CALL_LIFETIME;
    return this.deps.send(request.roomId, seedCallText({ kind: 'call', hash, expiresAt }), request.id);
  }

  private async close(d: Download): Promise<void> {
    const request = d.seedCallRequest!;
    const id = createHash('sha256').update(`seed-close/v1:${request.id}`).digest('hex').slice(0, 32);
    await this.deps.send(request.roomId, seedCallText({ kind: 'close', request: request.id }), id);
    await this.deps.update(d.id, { seedCallRequest: undefined });
  }

  private async stop(d: Download): Promise<void> {
    const work = this.working.get(d.id);
    if (work) work.cancelled = true;
    const request = d.seedCallLease?.request ?? work?.call.id;
    if (request) await this.deps.stop(d.id, request);
  }

  async tick(): Promise<void> {
    if (this.ticking || Date.now() < this.nextIdleScanAt) return;
    this.ticking = true;
    try {
      const downloads = await this.deps.downloads();
      const relevant = downloads.filter(d => d.status !== 'removed' && (d.seedCallRoom || d.seedCallLease || d.seedCallRequest));
      if (!relevant.length) {
        if (!this.actions.size) this.nextIdleScanAt = Date.now() + 60_000;
        this.retryAt.clear();
        return;
      }
      const now = Date.now();
      for (const [id, at] of this.retryAt) if (at <= now) this.retryAt.delete(id);
      const rooms = new Map(this.deps.rooms().map(room => [room.id, room]));
      const snapshots = new Map<string, Map<string, Call>>();
      const calls = (room: Room) => {
        if (!snapshots.has(room.id)) snapshots.set(room.id, this.calls(room, now));
        return snapshots.get(room.id)!;
      };
      const self = this.deps.self();
      const native = await this.deps.native();
      let slots = MAX_ACTIVE - relevant.filter(d => d.seedCallLease && !this.working.has(d.id)).length - this.working.size;

      for (const d of relevant) {
        if (this.actions.has(d.id)) continue;
        this.actions.add(d.id);
        try {
          const request = d.seedCallRequest;
          if (request) {
            const room = rooms.get(request.roomId);
            if (now >= request.at + SEED_CALL_LIFETIME) {
              await this.deps.update(d.id, { seedCallRequest: undefined });
            } else if (room?.available) {
              const call = calls(room).get(request.id);
              if (call?.closed) await this.deps.update(d.id, { seedCallRequest: undefined });
              else if (request.cancelled || d.progress === 1 && (d.status === 'completed' || d.status === 'seeding')) {
                if (this.shouldTry(`close:${request.id}`, now)) await this.close(d);
              }
              else if (!call && seedCallHash(d.infoHash) && this.shouldTry(request.id, now)) {
                await this.publish(d.infoHash, request);
              }
            }
          }
          if (!native) continue;
          const room = d.seedCallRoom && rooms.get(d.seedCallRoom.id);
          const active = d.seedCallLease?.request ?? this.working.get(d.id)?.call.id;
          if (active) {
            const call = room && calls(room).get(active);
            if (!room || !call || call.closed) await this.stop(d);
            if (this.working.has(d.id) || !call || call.closed || !room?.available ||
                d.status !== 'seeding' || call.by === self || call.readyBy.has(self)) continue;
            // Recover a locally started lease if the first acknowledgement failed.
            if (this.shouldTry(call.id, now)) await this.ack(room.id, call);
          } else if (room?.available && slots > 0 && d.status === 'completed' && d.progress === 1) {
            const call = [...calls(room).values()].find(c => c.hash === d.infoHash && !c.closed && c.by !== self &&
              c.at + CLOCK_SKEW >= d.seedCallRoom!.enabledAt && !this.wasHandled(d, c, now) && !this.retryAt.has(c.id));
            if (call) {
              slots--;
              this.shouldTry(call.id, now);
              void this.offer(d, room.id, call, now).catch(this.deps.onError);
            }
          }
        } catch (error) { this.deps.onError(error); }
        finally { this.actions.delete(d.id); }
      }
    } finally { this.ticking = false; }
  }

  private shouldTry(id: string, now: number): boolean {
    if ((this.retryAt.get(id) ?? 0) > now) return false;
    this.retryAt.set(id, now + 60_000);
    return true;
  }

  private wasHandled(d: Download, call: Call, now: number): boolean {
    const handled = d.seedCallHandled?.filter(item => item.expiresAt > now) ?? [];
    return handled.length >= SEED_CALL_HISTORY_LIMIT || call.readyBy.has(this.deps.self()) || handled.some(item => item.id === call.id);
  }

  private async offer(d: Download, roomId: string, call: Call, now: number): Promise<void> {
    const work = { call, cancelled: false };
    this.working.set(d.id, work);
    try {
      const current = await this.deps.download(d.id);
      if (work.cancelled || current?.seedCallRoom?.id !== roomId || current.infoHash !== call.hash ||
          current.seedCallRoom.enabledAt !== d.seedCallRoom?.enabledAt) return;
      const started = await this.deps.start(d.id, call.id, Math.min(call.expiresAt, now + SEED_CALL_WINDOW));
      if (!started || work.cancelled) return;
      const room = this.deps.rooms().find(r => r.id === roomId && r.available);
      const latest = room && this.calls(room, Date.now()).get(call.id);
      if (!latest || latest.closed) await this.stop({ ...d, seedCallLease: undefined });
      else await this.ack(roomId, call);
    } finally { this.working.delete(d.id); }
  }

  private async ack(roomId: string, call: Call): Promise<void> {
    // A deterministic per-member id keeps retries idempotent.
    const id = createHash('sha256').update(`seed-ready/v1:${roomId}:${this.deps.self()}:${call.id}`).digest('hex').slice(0, 32);
    await this.deps.send(roomId, seedCallText({ kind: 'ready', request: call.id }), id);
  }
}
