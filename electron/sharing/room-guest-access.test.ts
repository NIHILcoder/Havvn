import { once } from 'node:events';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GUEST_INVITE_TTL, parseRoomGuestLink, type RoomGuestSnapshot } from '../../shared/room-guest-access';
import type { RoomState } from '../../shared/types';
import { guestRoomStamp, RoomGuestAccess } from './room-guest-access';
import { roomFileStamp } from './room-file-storage';

const code = 'swift-amber-calm-otter-comet-48219';
const owner = 'a'.repeat(32);
const fileId = 'b'.repeat(40);
const noWrite = { download: false, chat: false };
const permitted = { download: true, chat: true };
const base = '/room-guest/api/';
const invite = `${code}~${owner}`;
let room: RoomState;
let access: RoomGuestAccess;
let server: http.Server;
let origin: string;
let directory: string;
let file: string;
const resolveFile = vi.fn<(roomId: string, fileId: string) => Promise<{ filename: string; proof: string }>>();
const post = vi.fn(async () => {});

beforeEach(async () => {
  room = {
    roomId: 'room-a', canManage: true, ownerId: owner, name: 'Room A', topic: 'Test', topicHash: 'topic-a',
    code, invite, folder: 'secret-local-folder', members: [{ isSelf: true, memberId: owner }],
    files: [{ fileId, name: 'example.txt', size: 13, infoHash: fileId, magnet: `magnet:?xt=urn:btih:${fileId}` }],
    transfers: { [fileId]: { haveLocally: true, localPath: 'secret-local-path' } },
    chat: [{ id: 'msg', name: 'Alice', text: `Room invite: havvn://join/${invite}`, at: Date.now(), pub: 'private-chat-fields' }],
  } as RoomState;
  directory = await fs.mkdtemp(path.join(os.tmpdir(), 'havvn-guest-'));
  file = path.join(directory, 'example.txt');
  await fs.writeFile(file, 'private bytes');
  const proof = roomFileStamp(file)!;
  resolveFile.mockReset().mockResolvedValue({ filename: file, proof });
  post.mockClear();
  access = new RoomGuestAccess(async id => id === room.roomId ? room : null, resolveFile, post);
  server = http.createServer((req, res) => { if (!access.handle(req, res)) res.writeHead(404).end(); });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw Error('Missing loopback listener');
  origin = 'http://127.0.0.1:' + address.port;
});

afterEach(async () => {
  access?.stop();
  server?.closeAllConnections();
  if (server?.listening) await new Promise<void>(resolve => server.close(() => resolve()));
  if (directory) await fs.rm(directory, { recursive: true, force: true });
  vi.restoreAllMocks();
});

function request(route: string, token?: string, method = 'GET', body?: string) {
  const headers = new Headers();
  if (token) headers.set('authorization', 'Bearer ' + token);
  if (body) headers.set('content-type', 'text/plain; charset=utf-8');
  return fetch(origin + base + route, { method, headers, body });
}

async function snapshot(token: string): Promise<RoomGuestSnapshot> {
  const response = await request('snapshot', token);
  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toContain('no-store');
  return response.json();
}

describe('restricted room guest authorization', () => {
  it('keeps a read-only token out of chat, downloads, and room management even when requests are made directly', async () => {
    const { grant, token } = await access.create(room.roomId, 'Reader', noWrite);
    const view = await snapshot(token);
    expect(view.permissions).toEqual(noWrite);
    expect(view.files).toEqual([{ name: 'example.txt', size: 13, available: false, id: expect.stringMatching(/^[\w-]{43}$/) }]);
    expect(view.chat).toEqual([{ name: 'Alice', text: 'Room invite: havvn://join/•••', at: room.chat[0].at }]);
    for (const secret of [owner, code, invite, 'secret-local-', fileId, 'magnet:', 'private-chat-fields', room.topicHash, grant.id]) {
      expect(JSON.stringify(view)).not.toContain(secret);
    }
    expect((await request('snapshot', grant.id)).status).toBe(404);
    expect((await request('snapshot', invite)).status).toBe(404);
    expect((await request('file/' + view.files[0].id, token, 'POST')).status).toBe(403);
    expect((await request('chat', token, 'POST', 'write')).status).toBe(403);
    for (const route of ['create', 'permissions', 'revoke', 'upload', 'voice', 'transfer', 'snapshot?admin=true']) {
      expect((await request(route, token, 'POST', 'admin=true')).status).toBe(404);
    }
    expect(resolveFile).not.toHaveBeenCalled();
    expect(post).not.toHaveBeenCalled();
    expect(await access.list(room.roomId)).toEqual([grant]);
  });

  it('enforces permissions immediately, binds the chat author at the host, and revokes issued download tickets', async () => {
    const { grant, token } = await access.create(room.roomId, 'Reader', noWrite);
    const other = await access.create(room.roomId, 'Other', permitted);
    const fileHandle = (await snapshot(token)).files[0].id;
    expect((await snapshot(other.token)).files[0].id).not.toBe(fileHandle);
    await expect(access.update(room.roomId, grant.id, { download: true, chat: 'true' })).rejects.toThrow('Invalid guest permissions');
    await access.update(room.roomId, grant.id, permitted);
    expect((await request('chat', token, 'POST', '  hello  ')).status).toBe(204);
    expect(post).toHaveBeenCalledWith(room.roomId, expect.objectContaining({ label: 'Reader', pub: expect.stringContaining('PUBLIC KEY') }), 'hello', guestRoomStamp(room));
    expect((await request('chat', token, 'POST', 'again')).status).toBe(429);
    expect((await request('file/' + fileHandle, other.token, 'POST')).status).toBe(404);
    expect((await request('file/' + fileId, token, 'POST')).status).toBe(404);
    const issued = await request('file/' + fileHandle, token, 'POST');
    expect(issued.status).toBe(200);
    const { url } = await issued.json() as { url: string };
    expect(url).not.toContain(token);
    expect(resolveFile).toHaveBeenCalledExactlyOnceWith(room.roomId, fileId);
    const bytes = await fetch(origin + url, { headers: { Range: 'bytes=0-6' } });
    expect(bytes.status).toBe(206);
    expect(await bytes.text()).toBe('private');
    await access.update(room.roomId, grant.id, noWrite);
    expect((await fetch(origin + url)).status).toBe(404);
    expect((await request('chat', token, 'POST', 'again')).status).toBe(403);
    expect((await snapshot(token)).permissions).toEqual(noWrite);
    await access.revoke(room.roomId, grant.id);
    expect((await request('snapshot', token)).status).toBe(404);
    expect((await request('snapshot', other.token)).status).toBe(200);
  });

  it('rejects changed files and denies late download authorization after a guest is revoked', async () => {
    const { grant, token } = await access.create(room.roomId, 'Reader', permitted);
    const handle = (await snapshot(token)).files[0].id;
    const proof = roomFileStamp(file)!;
    await fs.writeFile(file, 'changed bytes');
    expect((await request('file/' + handle, token, 'POST')).status).toBe(404);
    let finish!: () => void;
    let requested!: () => void;
    const started = new Promise<void>(resolve => { requested = resolve; });
    resolveFile.mockImplementationOnce(() => new Promise(resolve => {
      requested();
      finish = () => resolve({ filename: file, proof: roomFileStamp(file)! });
    }));
    const response = request('file/' + handle, token, 'POST');
    await started;
    await access.revoke(room.roomId, grant.id);
    finish();
    expect((await response).status).toBe(403);
    expect(proof).not.toBe(roomFileStamp(file));
  });

  it('rejects administration with a changed local role and drops links after authority loss, expiry or shutdown', async () => {
    const first = await access.create(room.roomId, 'Reader', permitted);
    room.ownerId = 'd'.repeat(32); // Even a client-supplied canManage=true is insufficient.
    await expect(access.create(room.roomId, 'Reader', permitted)).rejects.toThrow('ROOM_GUEST_ADMIN');
    await expect(access.update(room.roomId, first.grant.id, permitted)).rejects.toThrow('ROOM_GUEST_ADMIN');
    await expect(access.revoke(room.roomId, first.grant.id)).rejects.toThrow('ROOM_GUEST_ADMIN');
    expect((await request('snapshot', first.token)).status).toBe(404);
    access.observe(room.roomId, room);
    room.ownerId = owner;
    expect((await request('snapshot', first.token)).status).toBe(404);
    const next = await access.create(room.roomId, 'Next', noWrite);
    room.topicHash = 'topic-b';
    expect((await request('snapshot', next.token)).status).toBe(404);
    expect(await access.list(room.roomId)).toEqual([]);
    const last = await access.create(room.roomId, 'Last', noWrite);
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + GUEST_INVITE_TTL + 2);
    expect((await request('snapshot', last.token)).status).toBe(404);
    vi.restoreAllMocks();
    const ending = await access.create(room.roomId, 'Ending', noWrite);
    access.stop();
    expect((await request('snapshot', ending.token)).status).toBe(404);
  });
});

it('opens only HTTPS guest links with a separate fragment token', () => {
  const token = 'x'.repeat(43);
  const guest = `https://8.8.8.8/room-guest/#${token}`;
  expect(parseRoomGuestLink(guest)).toBe(guest);
  expect(parseRoomGuestLink(`https://[2001:4860:4860::8888]/room-guest/#${token}`)).toContain(token);
  for (const value of [invite, guest.replace('https:', 'http:'), guest.replace('room-guest', 'room'), guest.replace('#', '?token='),
    guest.replace('8.8.8.8', 'someone.example'), guest.replace('8.8.8.8', 'name@8.8.8.8')]) expect(parseRoomGuestLink(value)).toBeNull();
});
