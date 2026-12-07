import { createCipheriv, randomBytes } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { afterEach, expect, it, vi } from 'vitest';
import { downloadGuestFile } from './file-download';
import type { RoomFile } from '../shared/types';

const hash = 'a'.repeat(40);
const file: RoomFile = {
  fileId: hash, infoHash: hash, name: 'file.txt', size: 3, magnetURI: 'magnet:?xt=urn:btih:' + hash,
  addedBy: 'owner', addedByName: 'Owner', addedAt: 1,
};
const signal = () => new AbortController().signal;
afterEach(() => vi.unstubAllGlobals());

function installTorrent(blob: Blob, name: string, modern = false) {
  const ready = vi.fn((_options: unknown) => {});
  const destroy = vi.fn();
  const getBlob = vi.fn((cb: (err: null, value: Blob) => void) => cb(null, blob));
  const readBlob = vi.fn(async () => blob);
  const torrentFile = { name, length: blob.size, ...(modern ? { blob: readBlob } : { getBlob }) };
  const torrent = Object.assign(new EventEmitter(), { infoHash: hash, files: [torrentFile], done: true });
  vi.stubGlobal('WebTorrent', class extends EventEmitter {
    constructor(options: unknown) { super(); ready(options); }
    add(_magnet: string, _options: unknown, callback: (t: typeof torrent) => void) {
      queueMicrotask(() => callback(torrent));
      return torrent;
    }
    destroy = destroy;
  });
  return { ready, destroy, getBlob, readBlob };
}

it('downloads a verified single-file torrent using the supplied room ICE servers', async () => {
  const client = installTorrent(new Blob(['abc']), file.name);
  const ice = [{ urls: 'turns:relay.example.test', username: 'test', credential: 'fixture' }];
  const blob = await downloadGuestFile(file, ['wss://tracker.example.test'], ice, [], signal(), vi.fn());
  expect(await blob.text()).toBe('abc');
  expect(client.ready).toHaveBeenCalledWith(expect.objectContaining({ tracker: { rtcConfig: { iceServers: ice } } }));
  expect(client.destroy).toHaveBeenCalledOnce();
});

it('downloads a file when the browser WebTorrent client exposes the promise-based Blob API', async () => {
  const client = installTorrent(new Blob(['abc']), file.name, true);
  expect(await (await downloadGuestFile(file, [], [], [], signal(), vi.fn())).text()).toBe('abc');
  expect(client.readBlob).toHaveBeenCalledOnce();
  expect(client.destroy).toHaveBeenCalledOnce();
});

it('rejects mismatched metadata before reading a browser download', async () => {
  const client = installTorrent(new Blob(['abc']), 'other.txt');
  await expect(downloadGuestFile(file, [], [], [], signal(), vi.fn())).rejects.toThrow(/metadata/);
  expect(client.getBlob).not.toHaveBeenCalled();
  expect(client.destroy).toHaveBeenCalledOnce();
});

it('authenticates desktop ciphertext before making a browser download available', async () => {
  const key = new Uint8Array(randomBytes(32)), iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const blob = new Blob([new Uint8Array(Buffer.concat([iv, cipher.update('abc'), cipher.final(), cipher.getAuthTag()]))]);
  const encrypted = { ...file, enc: true };
  installTorrent(blob, 'file.txt.enc');
  expect(await (await downloadGuestFile(encrypted, [], [], [key], signal(), vi.fn())).text()).toBe('abc');
  await expect(downloadGuestFile(encrypted, [], [], [new Uint8Array(32)], signal(), vi.fn())).rejects.toThrow(/authentication/);
});
