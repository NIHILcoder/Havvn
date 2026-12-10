import { app, BrowserWindow, dialog, ipcMain } from 'electron';
import { createHash, createHmac, randomUUID } from 'node:crypto';
import { constants, createWriteStream } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { isRoomPublicationPath, ROOM_PUBLICATION_EXTENSION, ROOM_PUBLICATION_EXTENSIONS,
  type RoomPublication, type RoomPublicationOpenResult } from '../../shared/room-publications';
import type { RoomManager } from '../sharing/room-manager';
import { assertSyncPlainPath } from '../sharing/room-sync-snapshot';
import { registerPublicSharesIpc } from './public-shares';

const HASH = /^[a-f0-9]{64}$/;
const MAX_FILE = 2 * 1024 ** 3;
const MAX_MANIFEST = 1024 * 1024;

async function readManifest(filename: string): Promise<unknown> {
  if (!path.isAbsolute(filename) || !isRoomPublicationPath(filename)) throw new Error('Invalid publication file');
  const file = await fs.open(filename, constants.O_RDONLY | constants.O_NONBLOCK);
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.size > MAX_MANIFEST) throw new Error('Invalid publication file size');
    const buffer = Buffer.alloc(MAX_MANIFEST + 1);
    let length = 0;
    while (length < buffer.length) {
      const { bytesRead } = await file.read(buffer, length, buffer.length - length, length);
      if (!bytesRead) break;
      length += bytesRead;
    }
    if (length > MAX_MANIFEST) throw new Error('Invalid publication file size');
    return JSON.parse(buffer.toString('utf8', 0, length));
  } finally { await file.close(); }
}

export function registerRoomPublicationsIpc(window: BrowserWindow, manager: Pick<RoomManager, 'publicationRooms'>,
  dialogs: Pick<typeof dialog, 'showOpenDialog' | 'showSaveDialog'> = dialog): void {
  const token = process.env.HAVVN_ROOM_P2P_TOKEN ?? '';
  const port = Number(process.env.HAVVN_ROOM_P2P_PORT);
  const enabled = HASH.test(token) && Number.isInteger(port) && port > 0 && port <= 65535;
  const service = `http://127.0.0.1:${port}/v1`;
  let choosing = false;

  function checkSender(event: Electron.IpcMainInvokeEvent) {
    if (event.sender !== window.webContents || event.senderFrame !== event.sender.mainFrame) throw new Error('Untrusted publication request');
  }
  const publicShares = registerPublicSharesIpc(window, checkSender, dialogs);

  const scopeFor = (code: string) => createHmac('sha256', Buffer.from(token, 'hex')).update(`havvn-room-publications-v1\0${code}`).digest('hex');

  function context(event: Electron.IpcMainInvokeEvent, roomId: string) {
    checkSender(event);
    if (typeof roomId !== 'string' || !roomId || roomId.length > 128) throw new Error('Invalid room');
    if (!enabled) return null;
    const room = manager.publicationRooms().find(room => room.roomId === roomId);
    return room ? `${service}/rooms/${scopeFor(room.code)}/publications` : null;
  }

  function exchange(url: string, options?: RequestInit & { duplex?: 'half' }, timeout = 10000) {
    return fetch(url, { ...options, redirect: 'error', signal: AbortSignal.timeout(timeout),
      headers: { ...options?.headers, Authorization: `Bearer ${token}` } });
  }

  async function request(url: string, options?: RequestInit & { duplex?: 'half' }, timeout?: number) {
    const response = await exchange(url, options, timeout);
    if (response.ok) return response;
    await response.body?.cancel();
    throw new Error(`Room publication service returned HTTP ${response.status}`);
  }

  async function list(url: string): Promise<RoomPublication[]> {
    return (await request(url)).json() as Promise<RoomPublication[]>;
  }

  ipcMain.handle('rooms:publicationsOpen', async (event, filename?: string): Promise<RoomPublicationOpenResult> => {
    checkSender(event);
    if (filename === undefined) {
      if (choosing) return { status: 'canceled' };
      choosing = true;
      try {
        const result = await dialogs.showOpenDialog(BrowserWindow.getFocusedWindow() ?? window, {
          properties: ['openFile'], filters: [{ name: 'Havvn', extensions: ROOM_PUBLICATION_EXTENSIONS }],
        });
        if (result.canceled || !result.filePaths[0]) return { status: 'canceled' };
        filename = result.filePaths[0];
      } finally { choosing = false; }
    }
    let manifest: unknown;
    try { manifest = await readManifest(filename); }
    catch { return { status: 'invalid' }; }
    if (publicShares.accepts(manifest)) return publicShares.open(manifest);
    if (!enabled) return { status: 'disabled' };
    const scopes = new Map(manager.publicationRooms().map(room => [scopeFor(room.code), room.roomId]));
    try {
      const response = await exchange(`${service}/publications/resolve`, { method: 'POST',
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ scopes: [...scopes.keys()], manifest }) });
      if (!response.ok) {
        await response.body?.cancel();
        return { status: response.status === 422 ? 'invalid' : response.status === 404 ? 'missing' : 'offline' };
      }
      const { scope, publication } = await response.json() as { scope: string; publication: RoomPublication };
      const roomId = scopes.get(scope);
      if (!roomId || context(event, roomId) !== `${service}/rooms/${scope}/publications`) return { status: 'missing' };
      return { status: 'found', roomId, publication };
    } catch { return { status: 'offline' }; }
  });

  ipcMain.handle('rooms:publicationsList', async (event, roomId: string) => {
    const url = context(event, roomId);
    return url ? list(url) : null;
  });

  ipcMain.handle('rooms:publicationsPublish', async (event, roomId: string) => {
    const url = context(event, roomId);
    if (!url || choosing) return false;
    choosing = true;
    try {
      const owner = BrowserWindow.getFocusedWindow() ?? window;
      const picked = await dialogs.showOpenDialog(owner, { properties: ['openFile'] });
      const filename = picked.filePaths[0];
      if (picked.canceled || !filename) return false;
      if (context(event, roomId) !== url) throw new Error('Room publication context changed');
      const handle = await fs.open(filename, 'r');
      try {
        const info = await handle.stat();
        if (!info.isFile() || info.size > MAX_FILE) throw new Error('Choose a regular file up to 2 GiB');
        const input = handle.createReadStream({ autoClose: false });
        try {
          const body = info.size ? Readable.toWeb(input) as BodyInit : undefined;
          const response = await request(url, { method: 'POST', duplex: 'half', body,
            headers: { 'Content-Length': String(info.size), 'X-Havvn-Filename': encodeURIComponent(path.basename(filename)) } }, 15 * 60_000);
          await response.body?.cancel();
        } finally { input.destroy(); }
        return true;
      } finally { await handle.close(); }
    } finally { choosing = false; }
  });

  ipcMain.handle('rooms:publicationsSave', async (event, roomId: string, id: string, kind: 'file' | 'manifest') => {
    const url = context(event, roomId);
    if (!url || choosing) return false;
    if (typeof id !== 'string' || !HASH.test(id) || (kind !== 'file' && kind !== 'manifest')) throw new Error('Invalid publication');
    choosing = true;
    try {
      const item = (await list(url)).find(entry => entry.id === id);
      if (!item || (kind === 'file' && item.status === 'unavailable')) throw new Error('Publication is unavailable');
      const name = item.name.replace(/[<>:"/\\|?*\p{Cc}]/gu, '_');
      const picked = await dialogs.showSaveDialog(BrowserWindow.getFocusedWindow() ?? window, {
        defaultPath: kind === 'manifest' ? `${path.parse(name).name}.${ROOM_PUBLICATION_EXTENSION}` : name,
        ...(kind === 'manifest' ? { filters: [{ name: 'Havvn', extensions: [ROOM_PUBLICATION_EXTENSION] }] } : {}),
      });
      if (picked.canceled || !picked.filePath) return false;
      if (context(event, roomId) !== url) throw new Error('Room publication context changed');
      const target = path.resolve(picked.filePath);
      const relative = path.relative(app.getPath('userData'), target);
      if (!relative || (!relative.startsWith('..' + path.sep) && !path.isAbsolute(relative))) {
        throw new Error('Choose a location outside application storage');
      }
      assertSyncPlainPath(target);
      const staged = path.join(path.dirname(target), `.havvn-${randomUUID()}.tmp`);
      const response = await request(`${url}/${id}/${kind}`, undefined, 15 * 60_000);
      if (!response.body) throw new Error('Missing publication data');
      const limit = kind === 'file' ? item.size : MAX_MANIFEST;
      const sha256 = createHash('sha256');
      let bytes = 0;
      try {
        await pipeline(Readable.fromWeb(response.body as Parameters<typeof Readable.fromWeb>[0]), new Transform({
          transform(chunk: Buffer, _encoding, done) {
            bytes += chunk.length;
            if (bytes > limit) { done(new Error('Publication exceeds its declared size')); return; }
            if (kind === 'file') sha256.update(chunk);
            done(null, chunk);
          },
        }), createWriteStream(staged, { flags: 'wx', mode: 0o600 }));
        if (kind === 'file' && (bytes !== item.size || sha256.digest('hex') !== item.sha256)) {
          throw new Error('Publication verification failed');
        }
        if (context(event, roomId) !== url) throw new Error('Room publication context changed');
        assertSyncPlainPath(target);
        await fs.link(staged, target);
        return true;
      } finally { await fs.rm(staged, { force: true }); }
    } finally { choosing = false; }
  });
}
