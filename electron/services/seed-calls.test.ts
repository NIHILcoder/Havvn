import { describe, expect, it, vi } from 'vitest';
import { seedCallText, parseSeedCall, SEED_CALL_LIFETIME, SEED_CALL_WINDOW } from '../../shared/seed-calls';
import type { Download, RoomChatMessage } from '../../shared/types';
import { readSeedCalls, SeedCalls } from './seed-calls';

const hash = 'a'.repeat(40);
const requestId = 'c'.repeat(32);
const roomId = 'private-room';
const now = Date.now();

function message(id: string, memberId: string, text: string, at = now): RoomChatMessage {
  return { id, memberId, text, at, name: memberId, avatarSeed: '', chatV: 2, pub: 'pub', sig: 'sig', contextSig: 'context' };
}

function client(memberId: string, chats: RoomChatMessage[], overrides: Partial<Download> = {}) {
  const download = { id: 'my-download', infoHash: hash, status: 'downloading', progress: .97, ...overrides } as Download;
  const room = { id: roomId, name: 'Archive', available: true };
  const start = vi.fn(async (_id: string, id: string, until: number) => {
    download.seedCallLease = { request: id, until };
    download.seedCallHandled = [{ id, expiresAt: until + SEED_CALL_LIFETIME }];
    download.status = 'seeding';
    return true;
  });
  const stop = vi.fn(async () => {
    download.seedCallLease = undefined;
    download.status = 'completed';
  });
  const errors = vi.fn();
  const service = new SeedCalls({
    downloads: async () => [{ ...download }],
    download: async id => id === download.id ? { ...download } : null,
    update: async (_id, fields) => { Object.assign(download, fields); },
    rooms: () => [room],
    chat: () => chats,
    self: () => memberId,
    send: async (_room, text, id) => {
      if (!id) throw new Error('Expected a stable id');
      if (!chats.some(entry => entry.id === id)) chats.push(message(id, memberId, text, Date.now()));
    },
    native: async () => true,
    start,
    stop,
    onError: errors,
  });
  return { service, download, start, stop, room, errors };
}

describe('seed calls over room history', () => {
  it('scopes messages to the version, signature envelope, current author and lifetime', () => {
    const call = message(requestId, 'asker', seedCallText({ kind: 'call', hash, expiresAt: now + SEED_CALL_LIFETIME }));
    const close = seedCallText({ kind: 'close', request: requestId });
    const ready = message('ready', 'seeder', seedCallText({ kind: 'ready', request: requestId }));
    const result = readSeedCalls([message('wrong', 'seeder', close), ready, call], [], now);
    expect(result.get(requestId)).toMatchObject({ closed: false, readyBy: new Set(['seeder']) });
    expect(readSeedCalls([message('right', 'asker', close), call], [], now).get(requestId)?.closed).toBe(true);
    expect(readSeedCalls([call], ['asker'], now).size).toBe(0);
    expect(readSeedCalls([call], [], now + SEED_CALL_LIFETIME).size).toBe(0);
    expect(readSeedCalls([{ ...call, at: now - 60 * 60_000 }], [], now).size).toBe(0);
    expect(readSeedCalls([{ ...call, contextSig: undefined }], [], now).size).toBe(0);
    expect(parseSeedCall(call.text + '\n')).toBeUndefined();
    expect(parseSeedCall('Havvn seed v2 call ' + hash)).toBeUndefined();
  });

  it('recovers a request from history when the opted-in client returns and stops on completion', async () => {
    const chat: RoomChatMessage[] = [];
    const requester = client('asker', chat);
    const seeder = client('seeder', chat, { status: 'completed', progress: 1 });
    await seeder.service.act(seeder.download.id, roomId, 'enable');
    seeder.room.available = false;
    await requester.service.act(requester.download.id, roomId, 'request');
    const request = requester.download.seedCallRequest!;
    await seeder.service.tick();
    expect(seeder.start).not.toHaveBeenCalled();

    seeder.room.available = true;
    await seeder.service.tick();
    await vi.waitFor(() => expect(chat).toHaveLength(2));
    expect(seeder.start).toHaveBeenCalledWith(seeder.download.id, request.id, expect.any(Number));
    expect(seeder.start.mock.calls[0][2]).toBeLessThanOrEqual(Date.now() + SEED_CALL_WINDOW);
    expect((await requester.service.state(requester.download.id)).request?.ready).toBe(true);
    Object.assign(requester.download, { progress: 1, status: 'seeding' });
    await requester.service.tick();
    await seeder.service.tick();
    expect(seeder.stop).toHaveBeenCalledWith(seeder.download.id, request.id);
    await seeder.service.tick();
    expect(seeder.start).toHaveBeenCalledTimes(1);
    expect(requester.download.seedCallRequest).toBeUndefined();
    expect(seeder.errors).not.toHaveBeenCalled();
  });

  it('ignores a local torrent without permission and one in a different room', async () => {
    const chat = [message(requestId, 'asker', seedCallText({ kind: 'call', hash, expiresAt: now + SEED_CALL_LIFETIME }))];
    const seeder = client('seeder', chat, { status: 'completed', progress: 1 });
    await seeder.service.tick();
    seeder.download.seedCallRoom = { id: 'different-room', enabledAt: now };
    await seeder.service.state(seeder.download.id);
    await seeder.service.tick();
    expect(seeder.start).not.toHaveBeenCalled();
  });

  it('retains a cancellation during a disconnect and publishes it after reconnecting', async () => {
    const chat: RoomChatMessage[] = [];
    const requester = client('asker', chat);
    await requester.service.act(requester.download.id, roomId, 'request');
    const request = requester.download.seedCallRequest!;
    requester.room.available = false;
    await requester.service.act(requester.download.id, roomId, 'cancel');
    expect((await requester.service.state(requester.download.id)).request?.cancelled).toBe(true);
    await requester.service.tick();
    expect(chat).toHaveLength(1);
    requester.room.available = true;
    await requester.service.tick();
    expect(chat).toHaveLength(2);
    expect(readSeedCalls(chat, [], Date.now()).get(request.id)?.closed).toBe(true);
  });
});
