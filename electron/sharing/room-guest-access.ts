import { createHash, createHmac, generateKeyPairSync, randomBytes } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';
import { GUEST_INVITE_TTL, ROOM_GUEST_PREFIX, type RoomGuestGrant,
  type RoomGuestPermissions, type RoomGuestSnapshot } from '../../shared/room-guest-access';
import type { RoomState } from '../../shared/types';
import { openDirectFile, type DirectFile } from './direct-file';

export type GuestChatIdentity = { pub: string; priv: string; label: string };
type Grant = RoomGuestGrant & { roomId: string; stamp: string; hash: string; fileKey: Buffer; identity: GuestChatIdentity; inFlight: number; lastChat: number };
type Download = { grant: Grant; file: DirectFile; fileId: string; expiresAt: number; lastUsed: number; timer: NodeJS.Timeout };
const MAX_GRANTS = 64;
const MAX_REQUESTS_PER_GRANT = 4;
const MAX_DOWNLOADS = 32;
const CONTROL_LIMIT = 12_000;
const time = () => Date.now();
const random = () => randomBytes(32).toString('base64url');
const digest = (value: string) => createHash('sha256').update(value).digest('hex');
export const canManageGuestAccess = (room: RoomState | null): room is RoomState => !!room && !room.kicked && room.canManage
  && room.members.some(member => member.isSelf && member.memberId === room.ownerId);
export const guestRoomStamp = (room: RoomState) => JSON.stringify([room.ownerId, room.topicHash]);
const fileHandle = (grant: Grant, fileId: string) => createHmac('sha256', grant.fileKey).update(fileId).digest('base64url');
const DOWNLOAD_PREFIX = ROOM_GUEST_PREFIX + 'api/download/';

function send(res: ServerResponse, status: number, value?: unknown): void {
  if (res.destroyed || res.headersSent) return;
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'private, no-store',
    'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff' }).end(value === undefined ? undefined : JSON.stringify(value));
}

function permissions(value: unknown): RoomGuestPermissions {
  const row = value as Partial<RoomGuestPermissions> | null;
  if (typeof row?.download !== 'boolean' || typeof row.chat !== 'boolean') throw Error('Invalid guest permissions');
  return { download: row.download, chat: row.chat };
}

function publicGrant(grant: Grant): RoomGuestGrant {
  const { id, label, expiresAt, download, chat } = grant;
  return { id, label, expiresAt, download, chat };
}

function snapshot(room: RoomState, grant: Grant): RoomGuestSnapshot {
  const codePattern = room.code && new RegExp(room.code.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/-/g, '[-\\s]+') + '(?:~[a-f0-9]{32})?', 'gi');
  const visible = (value: string) => codePattern ? value.replace(codePattern, '•••') : value;
  const chat = room.chat.slice(-150).map(message => ({
    name: visible(message.name).slice(0, 128),
    text: visible(room.chatEdits?.[message.id]?.text ?? message.text).slice(0, 2000),
    at: message.at,
  }));
  const files = room.files.map(file => ({ id: fileHandle(grant, file.fileId), name: visible(file.name), size: file.size,
    available: grant.download && room.transfers[file.fileId]?.haveLocally === true }));
  return { name: visible(room.name), topic: visible(room.topic ?? ''), permissions: permissions(grant), files, chat };
}

async function readText(req: IncomingMessage): Promise<string> {
  if (req.headers['content-type'] !== 'text/plain; charset=utf-8' || req.headers['transfer-encoding']) throw Error('Invalid content type');
  const size = Number(req.headers['content-length']);
  if (!Number.isSafeInteger(size) || size <= 0 || size > CONTROL_LIMIT) throw Error('Invalid message size');
  const chunks: Buffer[] = [];
  let bytes = 0;
  const deadline = setTimeout(() => req.destroy(), 5000);
  try {
    for await (const chunk of req) {
      const piece = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      bytes += piece.length;
      if (bytes > size) throw Error('Message too large');
      chunks.push(piece);
    }
    if (bytes !== size) throw Error('Incomplete message');
  } finally { clearTimeout(deadline); }
  const text = Buffer.concat(chunks).toString('utf8').trim();
  if (!text || text.length > 2000) throw Error('Invalid message');
  return text;
}

/**
 * The owner is the authority for these HTTPS guests. They receive a bearer
 * scoped to one room and no mesh invitation, tracker URL, or group key.
 */
export class RoomGuestAccess {
  private readonly grants = new Map<string, Grant>();
  private readonly byHash = new Map<string, Grant>();
  private readonly downloads = new Map<string, Download>();
  private generation = 0;

  constructor(private readonly state: (roomId: string) => Promise<RoomState | null>,
    private readonly resolveFile: (roomId: string, fileId: string) => Promise<{ filename: string; proof: string }>,
    private readonly post: (roomId: string, identity: GuestChatIdentity, text: string, roomStamp: string) => Promise<void>) {}

  async create(roomId: string, rawLabel: unknown, settings: unknown) {
    const generation = this.generation;
    const room = await this.authority(roomId);
    if (generation !== this.generation) throw Error('DIRECT_ACCESS');
    const opts = permissions(settings);
    const label = typeof rawLabel === 'string' ? rawLabel.replace(/\p{Cc}|\p{Bidi_Control}/gu, ' ').trim().replace(/\s+/g, ' ') : '';
    if (!label || label.length > 40) throw Error('Invalid guest label');
    this.sweep();
    if (this.grants.size >= MAX_GRANTS) throw Error('Guest invitations limit reached');
    const token = random();
    const keys = generateKeyPairSync('ed25519', { publicKeyEncoding: { type: 'spki', format: 'pem' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' } });
    const grant: Grant = { ...opts, id: random(), hash: digest(token), fileKey: randomBytes(32), roomId, stamp: guestRoomStamp(room), label,
      expiresAt: time() + GUEST_INVITE_TTL, identity: { pub: keys.publicKey, priv: keys.privateKey, label }, inFlight: 0, lastChat: 0 };
    this.grants.set(grant.id, grant);
    this.byHash.set(grant.hash, grant);
    return { grant: publicGrant(grant), token };
  }

  async list(roomId: string): Promise<RoomGuestGrant[]> {
    this.observe(roomId, await this.authority(roomId));
    this.sweep();
    return [...this.grants.values()].filter(grant => grant.roomId === roomId).map(publicGrant);
  }

  async update(roomId: string, id: string, settings: unknown): Promise<RoomGuestGrant> {
    const room = await this.authority(roomId);
    const grant = this.grants.get(id);
    if (!grant || grant.roomId !== roomId || !this.active(grant, room)) throw Error('Guest invitation expired');
    const next = permissions(settings);
    if (grant.download && !next.download) this.closeGrantDownloads(grant);
    Object.assign(grant, next);
    return publicGrant(grant);
  }

  async revoke(roomId: string, id: string): Promise<void> {
    await this.authority(roomId);
    const grant = this.grants.get(id);
    if (grant?.roomId === roomId) this.drop(grant);
  }

  observe(roomId: string, room: RoomState | null): void {
    for (const grant of this.grants.values()) {
      if (grant.roomId === roomId && (!canManageGuestAccess(room) || grant.stamp !== guestRoomStamp(room))) this.drop(grant);
    }
    let available: Set<string> | undefined;
    for (const [route, download] of this.downloads) {
      if (download.grant.roomId !== roomId) continue;
      available ??= new Set(room?.files.filter(file => room.transfers[file.fileId]?.haveLocally).map(file => file.fileId));
      if (!available.has(download.fileId)) this.closeDownload(route);
    }
  }

  stop(): void {
    this.generation++;
    for (const grant of this.grants.values()) this.drop(grant);
  }

  readonly handle = (req: IncomingMessage, res: ServerResponse): boolean => {
    const prefix = ROOM_GUEST_PREFIX + 'api/';
    const url = req.url ?? '';
    if (!url.startsWith(prefix)) return false;
    this.sweep();
    void this.dispatch(req, res, url.slice(prefix.length)).catch(() => send(res, 404));
    return true;
  };

  private async dispatch(req: IncomingMessage, res: ServerResponse, route: string): Promise<void> {
    if (route.startsWith('download/') && (req.method === 'GET' || req.method === 'HEAD')) {
      const download = this.downloads.get(req.url!);
      if (!download) { send(res, 404); return; }
      const room = await this.state(download.grant.roomId);
      if (this.downloads.get(req.url!) !== download || !this.active(download.grant, room) || !download.grant.download
        || !room.transfers[download.fileId]?.haveLocally || !room.files.some(file => file.fileId === download.fileId)) {
        this.closeDownload(req.url!); send(res, 404); return;
      }
      download.lastUsed = time();
      await download.file.serve(req, res, download.expiresAt, req.url);
      return;
    }
    const token = req.headers.authorization?.match(/^Bearer ([A-Za-z0-9_-]{43})$/)?.[1];
    const grant = token ? this.byHash.get(digest(token)) : undefined;
    if (!grant || grant.expiresAt <= time()) { send(res, 404); return; }
    if (grant.inFlight >= MAX_REQUESTS_PER_GRANT) { send(res, 429); return; }
    grant.inFlight++;
    try {
      const room = await this.state(grant.roomId);
      if (!this.active(grant, room) || res.destroyed) { send(res, 404); return; }
      if (route === 'snapshot' && req.method === 'GET') {
        send(res, 200, snapshot(room, grant)); return;
      }
      if (route === 'chat' && req.method === 'POST') {
        if (!grant.chat) { send(res, 403); return; }
        if (time() - grant.lastChat < 2000) { send(res, 429); return; }
        // The caller supplies only text. Identity, room and authority are
        // assigned here, and are checked again after reading the body.
        grant.lastChat = time();
        const text = await readText(req);
        if (!this.active(grant, await this.state(grant.roomId)) || !grant.chat || res.destroyed) { send(res, 403); return; }
        await this.post(grant.roomId, grant.identity, text, grant.stamp);
        send(res, 204); return;
      }
      const handle = route.match(/^file\/([A-Za-z0-9_-]{43})$/)?.[1];
      if (!handle || req.method !== 'POST') { send(res, 404); return; }
      if (!grant.download) { send(res, 403); return; }
      const fileId = room.files.find(file => fileHandle(grant, file.fileId) === handle)?.fileId;
      if (!fileId || !room.transfers[fileId]?.haveLocally) { send(res, 404); return; }
      for (const [url, download] of this.downloads) {
        if (download.grant === grant && download.fileId === fileId) {
          download.lastUsed = time();
          send(res, 200, { url }); return;
        }
      }
      const { filename, proof } = await this.resolveFile(grant.roomId, fileId);
      if (typeof proof !== 'string' || !proof || !path.isAbsolute(filename)) { send(res, 404); return; }
      const file = await openDirectFile(filename, proof);
      let issued = false;
      try {
        const current = await this.state(grant.roomId);
        if (!this.active(grant, current) || !grant.download || !current.transfers[fileId]?.haveLocally || !current.files.some(f => f.fileId === fileId)
          || res.destroyed) { send(res, 403); return; }
        if (!this.reserveDownload()) { send(res, 429); return; }
        const url = DOWNLOAD_PREFIX + random();
        const expiresAt = Math.min(grant.expiresAt, time() + 60 * 60_000);
        const timer = setTimeout(() => this.closeDownload(url), expiresAt - time());
        this.downloads.set(url, { grant, file, fileId, expiresAt, lastUsed: time(), timer });
        issued = true;
        send(res, 200, { url });
      } finally {
        if (!issued) await file.close();
      }
    } finally { grant.inFlight--; }
  }

  private async authority(roomId: string): Promise<RoomState> {
    const room = await this.state(roomId);
    if (!canManageGuestAccess(room)) throw Error('ROOM_GUEST_ADMIN');
    return room;
  }

  private active(grant: Grant, room: RoomState | null): room is RoomState {
    return this.grants.get(grant.id) === grant && grant.expiresAt > time() && canManageGuestAccess(room) && grant.stamp === guestRoomStamp(room);
  }

  private sweep(): void {
    for (const grant of this.grants.values()) if (grant.expiresAt <= time()) this.drop(grant);
  }

  private drop(grant: Grant): void {
    this.grants.delete(grant.id);
    this.byHash.delete(grant.hash);
    this.closeGrantDownloads(grant);
  }

  private closeGrantDownloads(grant: Grant): void {
    for (const [route, download] of this.downloads) if (download.grant === grant) this.closeDownload(route);
  }

  private reserveDownload(): boolean {
    if (this.downloads.size < MAX_DOWNLOADS) return true;
    let oldest: [string, Download] | undefined;
    for (const entry of this.downloads) {
      const download = entry[1];
      if (!download.file.serving && (!oldest || download.lastUsed < oldest[1].lastUsed)) oldest = entry;
    }
    if (!oldest) return false;
    this.closeDownload(oldest[0]);
    return true;
  }

  private closeDownload(route: string): void {
    const download = this.downloads.get(route);
    if (!download) return;
    this.downloads.delete(route);
    clearTimeout(download.timer);
    void download.file.close().catch(() => {});
  }
}
