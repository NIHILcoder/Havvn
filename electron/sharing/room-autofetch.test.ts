/**
 * Integration test for the per-room auto-download toggle.
 *
 * Same harness as room-revive.test.ts: REAL room-engine instances with the
 * Electron/WebTorrent/tracker boundaries mocked, wired together in memory.
 *
 *   Auto-download can pull approved files. Every newly announced version
 *   needs explicit consent in either mode.
 */
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import fs from 'fs';
import { collectRoomSharePaths } from './room-share-paths';
import os from 'os';
import path from 'path';

type Sent = { channel: string; payload: any };
type EngineCtx = {
  listeners: Record<string, (e: any, msg: any) => void>;
  sent: Sent[];
};

const H = vi.hoisted(() => ({
  trackers: [] as any[],   // FakeTracker instances in creation order
  beforeSeed: undefined as undefined | ((filename: string, options: { getAnnounceOpts(): { numwant: number } }) => Promise<void>),
}));

// WebTorrent stand-in: infoHash comes from real single-file torrent metadata, so the fileId
// is deterministic from content. add() never completes — a transfer stuck at
// 'downloading' is exactly what these tests assert on.
vi.mock('webtorrent', async () => {
  const { default: fsMod } = await import('node:fs');
  const { default: createTorrent } = await import('create-torrent');
  const { default: parseTorrent } = await import('parse-torrent');
  class FakeTorrent {
    handlers: Record<string, any[]> = {};
    torrentFile?: Buffer;
    destroyed = false;
    infoHash: string; magnetURI: string; length: number; progress: number; done: boolean;
    constructor(infoHash: string, length: number, done: boolean) {
      this.infoHash = infoHash;
      this.magnetURI = 'magnet:?xt=urn:btih:' + infoHash;
      this.length = length; this.done = done; this.progress = done ? 1 : 0;
    }
    on(ev: string, fn: any): void { (this.handlers[ev] ??= []).push(fn); }
    once(ev: string, fn: any): void { this.on(ev, fn); }
  }
  class FakeWebTorrent {
    throttleUpload(): void { /* no-op */ }
    throttleDownload(): void { /* no-op */ }
    torrents = new Map<string, FakeTorrent>();
    handlers: Record<string, any[]> = {};
    on(ev: string, fn: any): void { (this.handlers[ev] ??= []).push(fn); }
    once(ev: string, fn: any): void { this.on(ev, fn); }
    removeListener(ev: string, fn: any): void {
      this.handlers[ev] = (this.handlers[ev] ?? []).filter((f) => f !== fn);
    }
    seed(p: string, opts: any, cb: (t: any) => void): void {
      const hash = () => createTorrent(p, { name: opts.name, announce: [] }, (error, bytes) => {
        if (error) throw error;
        const raw = Buffer.from(bytes!), meta = parseTorrent(raw);
        const t = this.torrents.get(meta.infoHash) ?? new FakeTorrent(meta.infoHash, meta.length, true);
        t.torrentFile = raw;
        this.torrents.set(meta.infoHash, t); cb(t);
      });
      if (H.beforeSeed) void H.beforeSeed(p, opts).then(hash, error => { for (const listener of this.handlers.error || []) listener(error); });
      else hash();
    }
    add(source: string | Buffer, _opts: any, cb: (t: any) => void): FakeTorrent {
      const meta = parseTorrent(source);
      const t = new FakeTorrent(meta.infoHash, meta.length || 0, Buffer.isBuffer(source));
      this.torrents.set(meta.infoHash, t);
      // A magnet has not received metadata yet, so it cannot call onready.
      if (Buffer.isBuffer(source)) { t.torrentFile = source; cb(t); }
      return t;
    }
    get(infoHash: string): FakeTorrent | null {
      return (infoHash && this.torrents.get(infoHash)) || null;
    }
    remove(t: FakeTorrent, done?: () => void): void {
      this.torrents.delete(t.infoHash);
      t.destroyed = true;
      for (const close of t.handlers.close ?? []) close();
      done?.();
    }
    destroy(done?: () => void): void { this.torrents.clear(); done?.(); }
  }
  return { default: FakeWebTorrent };
});

// Rendezvous tracker stand-in: never touches the network; the test injects
// wires by emitting 'peer' on the captured instance.
vi.mock('bittorrent-tracker', () => {
  class FakeTracker {
    handlers: Record<string, any[]> = {};
    constructor() { H.trackers.push(this); }
    on(ev: string, fn: any): void { (this.handlers[ev] ??= []).push(fn); }
    emitPeer(peer: any): void { for (const fn of this.handlers['peer'] ?? []) fn(peer); }
    start(): void { /* no-op */ }
    stop(): void { /* no-op */ }
    destroy(): void { /* no-op */ }
  }
  return { default: FakeTracker };
});

/** In-memory simple-peer stand-in; a connected pair delivers each other's frames. */
class FakePeer {
  connected = true;
  other: FakePeer | null = null;
  handlers: Record<string, any[]> = {};
  on(ev: string, fn: any): void { (this.handlers[ev] ??= []).push(fn); }
  once(ev: string, fn: any): void { this.on(ev, fn); }
  send(data: any): void {
    const o = this.other;
    if (!o || !o.connected) return;
    queueMicrotask(() => { for (const fn of o.handlers['data'] ?? []) fn(data); });
  }
  destroy(): void {
    this.connected = false;
    for (const fn of this.handlers['close'] ?? []) fn();
  }
}

function connect(a: { tracker: any }, b: { tracker: any }): [FakePeer, FakePeer] {
  const pA = new FakePeer(); const pB = new FakePeer();
  pA.other = pB; pB.other = pA;
  a.tracker.emitPeer(pA);
  b.tracker.emitPeer(pB);
  return [pA, pB];
}

const flush = async (rounds = 25): Promise<void> => {
  for (let i = 0; i < rounds; i++) await new Promise((r) => setTimeout(r, 0));
};

type Engine = EngineCtx & { tracker?: any };

let reqSeq = 2000;
async function cmd<T = any>(inst: Engine, msg: Record<string, unknown>, timeout = 2000): Promise<T> {
  const reqId = ++reqSeq;
  inst.listeners['room-cmd'](null, { reqId, ...msg });
  const res = await vi.waitFor(() => {
    const response = inst.sent.filter((s) => s.channel === 'room-res').map((s) => s.payload).find((p) => p?.reqId === reqId);
    if (!response) throw new Error('engine sent no response');
    return response;
  }, { timeout, interval: 10 });
  if (!res.ok) throw new Error(res.error);
  return res.data as T;
}

/** Boot a fresh room-engine module instance (a simulated separate install). */
async function makeEngine(): Promise<Engine> {
  const ctx: Engine = { listeners: {}, sent: [] };
  vi.resetModules();
  vi.doMock('electron', () => ({
    ipcRenderer: {
      on: (channel: string, fn: any) => { ctx.listeners[channel] = fn; },
      send: (channel: string, ...args: any[]) => { ctx.sent.push({ channel, payload: args[0] }); },
    },
  }));
  await import('./room-engine');
  return ctx;
}

const ROOM_ID = 'room-autofetch-1';
const CODE = 'ember-graphite-olive-hairline';

function joinPayload(memberId: string, folder: string, autoFetch?: boolean) {
  return {
    type: 'join',
    payload: {
      roomId: ROOM_ID, name: 'Fetch test room', code: CODE, folder,
      self: { memberId, name: memberId, avatarSeed: memberId, pub: '', priv: '' },
      useTurn: false, turnServers: [],
      tombstones: {}, manifest: [], ownerId: 'A', mutes: [], history: [], chat: [],
      identities: {}, e2e: false, secret: '', cacheDir: '',
      ...(autoFetch === undefined ? {} : { autoFetch }),
    },
  };
}

let dir: string;
let sourceFile: string;

beforeAll(() => {
  (globalThis as any).window = globalThis; // engine reads window.* for native WebRTC
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'room-autofetch-'));
  sourceFile = path.join(dir, 'episode.mkv');
  fs.writeFileSync(sourceFile, 'autofetch test content -> deterministic fileId');
  for (const d of ['a', 'b', 'c', 'd']) fs.mkdirSync(path.join(dir, d));
});
afterAll(() => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ } });

describe('room auto-download toggle', () => {
  let A: Engine;
  let fileId: string;

  it('requires approval for a new peer share with auto-download enabled', async () => {
    A = await makeEngine();
    const B = await makeEngine();
    await cmd(A, joinPayload('A', path.join(dir, 'a')));
    await cmd(B, joinPayload('B', path.join(dir, 'b'))); // autoFetch omitted → true
    A.tracker = H.trackers[0]; B.tracker = H.trackers[1];
    connect(A, B);
    await flush();

    const stateA = await cmd(A, { type: 'addFiles', roomId: ROOM_ID, paths: [sourceFile] });
    fileId = stateA.files[0].fileId;
    await flush();

    const stateB = await cmd(B, { type: 'snapshot', roomId: ROOM_ID });
    expect(stateB.autoFetch).toBe(true);
    expect(stateB.files.map((f: any) => f.fileId)).toEqual([fileId]);
    expect(stateB.transfers[fileId]?.phase).toBe('awaiting-approval');
  });

  it('manual: the share is listed but nothing fetches', async () => {
    const C = await makeEngine();
    await cmd(C, joinPayload('C', path.join(dir, 'c'), false));
    C.tracker = H.trackers[H.trackers.length - 1];
    connect(A, C);
    await flush();

    const stateC = await cmd(C, { type: 'snapshot', roomId: ROOM_ID });
    expect(stateC.autoFetch).toBe(false);
    expect(stateC.files.map((f: any) => f.fileId)).toEqual([fileId]); // visible…
    expect(stateC.transfers[fileId]?.phase).toBe('awaiting-approval');

    // An explicit fetch pulls exactly that file.
    const fetched = await cmd(C, { type: 'fetchFile', roomId: ROOM_ID, fileId });
    expect(['queued', 'downloading']).toContain(fetched.transfers[fileId]?.status); // acceptance does not wait for completion
    await flush();
    expect((await cmd(C, { type: 'snapshot', roomId: ROOM_ID })).transfers[fileId]?.status).toBe('downloading');
  });

  it('keeps new files gated when auto-download is enabled later and accepts only explicit IDs', async () => {
    const D = await makeEngine();
    await cmd(D, joinPayload('D', path.join(dir, 'd'), false));
    D.tracker = H.trackers[H.trackers.length - 1];
    connect(A, D);
    await flush();

    let stateD = await cmd(D, { type: 'snapshot', roomId: ROOM_ID });
    expect(stateD.transfers[fileId]?.phase).toBe('awaiting-approval');

    await cmd(D, { type: 'setAutoFetch', roomId: ROOM_ID, autoFetch: true });
    stateD = await cmd(D, { type: 'snapshot', roomId: ROOM_ID });
    expect(stateD.autoFetch).toBe(true);
    expect(stateD.transfers[fileId]?.phase).toBe('awaiting-approval');
    await cmd(D, { type: 'approveRoomFiles', roomId: ROOM_ID, fileIds: ['not-present'] });
    expect((await cmd(D, { type: 'snapshot', roomId: ROOM_ID })).transfers[fileId]?.phase).toBe('awaiting-approval');
    await cmd(D, { type: 'approveRoomFiles', roomId: ROOM_ID, fileIds: [fileId, fileId] });
    await flush();
    expect((await cmd(D, { type: 'snapshot', roomId: ROOM_ID })).transfers[fileId]?.status).toBe('downloading');
  });

  it('fetchFile on an unknown file fails loudly', async () => {
    await expect(cmd(A, { type: 'fetchFile', roomId: ROOM_ID, fileId: 'nope' }))
      .rejects.toThrow(/not found/i);
  });

  it('reports the skipped path in a partially successful share', async () => {
    const E = await makeEngine();
    await cmd(E, joinPayload('E', path.join(dir, 'd'), false));
    const missing = path.join(dir, 'missing.txt');
    const state = await cmd<any>(E, { type: 'addFiles', roomId: ROOM_ID, paths: [sourceFile, missing] });
    expect(state.files).toHaveLength(1);
    expect(state.fileAdd).toMatchObject({ added: 1, failed: 1, failedFiles: [{ name: 'missing.txt', reason: expect.any(String) }] });
    await cmd(E, { type: 'netSuspend' });
  });

  it('resumes an explicit request when an offline source reconnects in manual mode', async () => {
    const sender = await makeEngine();
    await cmd(sender, joinPayload('sender', path.join(dir, 'a'), false));
    sender.tracker = H.trackers.at(-1);
    const published = await cmd(sender, { type: 'addFiles', roomId: ROOM_ID, paths: [sourceFile] });
    const file = published.files[0];
    const receiver = await makeEngine();
    const join = joinPayload('receiver', path.join(dir, 'd'), false);
    await cmd(receiver, { ...join, payload: { ...join.payload, manifest: [file] } });
    receiver.tracker = H.trackers.at(-1);
    await cmd(receiver, { type: 'fetchFile', roomId: ROOM_ID, fileId: file.fileId });
    await flush();
    const client = (globalThis as any).__clients.get(ROOM_ID);
    for (const noPeers of client.get(file.fileId).handlers.noPeers) noPeers('tracker');
    await flush();
    expect((await cmd(receiver, { type: 'snapshot', roomId: ROOM_ID })).transfers[file.fileId].phase).toBe('waiting-source');
    connect(sender, receiver);
    await vi.waitFor(async () => {
      const state = await cmd(receiver, { type: 'snapshot', roomId: ROOM_ID });
      expect(state.transfers[file.fileId].phase).toBe('downloading');
    });
    await cmd(receiver, { type: 'netSuspend' });
    await cmd(sender, { type: 'netSuspend' });
  });
});

it('adds all 117 files of a nested folder in one operation and reports a file that vanished after selection', async () => {
  const root = path.join(dir, 'bulk');
  const nested = path.join(root, 'nested');
  fs.mkdirSync(nested, { recursive: true });
  for (let i = 0; i < 117; i++) {
    fs.writeFileSync(path.join(i % 2 ? nested : root, `file-${i}.txt`), `file number ${i}`);
  }
  const paths = await collectRoomSharePaths([root, nested]);
  expect(paths).toHaveLength(117);
  const sender = await makeEngine();
  await cmd(sender, joinPayload('Bulk', path.join(dir, 'a'), false));
  try {
    const result = await cmd(sender, { type: 'addFiles', roomId: ROOM_ID, paths: [...paths, path.join(root, 'gone.txt')] }, 10_000);
    expect(result.fileAdd).toEqual({ added: 117, failed: 1, failedFiles: [{ name: 'gone.txt', reason: expect.any(String) }] });
    expect(result.files).toHaveLength(117);
    const progress = sender.sent.filter(event => event.channel === 'room-add-files-progress').map(event => event.payload.processed);
    expect(progress).toEqual(Array.from({ length: 119 }, (_, index) => index));
  } finally {
    await cmd(sender, { type: 'leave', roomId: ROOM_ID });
  }
}, 15_000);

it('prepares one encrypted successor while publishing and advertises all seeds passively', async () => {
  const root = path.join(dir, 'staging-fixture'), cacheDir = path.join(root, 'cache');
  fs.mkdirSync(root, { recursive: true });
  const paths = ['first.bin', 'second.bin', 'third.bin', 'other.bin'].map((name, index) => {
    const file = path.join(root, name); fs.writeFileSync(file, Buffer.alloc(64 * 1024, index)); return file;
  });
  const sender = await makeEngine();
  const join = joinPayload('A', path.join(root, 'downloads'), false);
  await cmd(sender, { ...join, payload: { ...join.payload, e2e: true, cacheDir, secret: 'a'.repeat(64) } });
  let observedCache: string[] = [];
  const offers: number[] = [];
  let announceFirst!: () => void;
  const firstSeed = new Promise<void>(resolve => { announceFirst = resolve; });
  H.beforeSeed = async (filename, options) => {
    offers.push(options.getAnnounceOpts().numwant);
    if (path.basename(filename) !== 'first.bin.enc') return;
    announceFirst();
    for (let attempt = 0; attempt < 50; attempt++) {
      observedCache = fs.readdirSync(cacheDir).flatMap(entry => fs.readdirSync(path.join(cacheDir, entry)));
      if (observedCache.includes('second.bin.enc')) return;
      await new Promise(resolve => setTimeout(resolve, 10));
    }
  };
  try {
    const first = cmd(sender, { type: 'addFiles', roomId: ROOM_ID, paths: paths.slice(0, 3) }, 4000);
    await firstSeed;
    await expect(cmd(sender, { type: 'addFiles', roomId: ROOM_ID, paths: paths.slice(3) })).rejects.toThrow('already being added');
    const batch = await first;
    const single = await cmd(sender, { type: 'addFiles', roomId: ROOM_ID, paths: paths.slice(3) }, 4000);
    expect(observedCache.sort()).toEqual(['first.bin.enc', 'second.bin.enc']);
    expect(batch.fileAdd).toEqual({ added: 3, failed: 0 });
    expect(single.fileAdd).toEqual({ added: 1, failed: 0 });
    expect(offers).toEqual([0, 0, 0, 0]);
    expect(sender.sent.filter(event => event.channel === 'room-manifest-add').map(event => event.payload.file.name))
      .toEqual(paths.map(filename => path.basename(filename)));
  } finally {
    H.beforeSeed = undefined;
    await cmd(sender, { type: 'leave', roomId: ROOM_ID });
  }
}, 10_000);
