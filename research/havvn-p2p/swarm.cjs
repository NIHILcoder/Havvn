const { createHash, randomUUID, timingSafeEqual } = require('node:crypto');
const { createWriteStream } = require('node:fs');
const fs = require('node:fs/promises');
const { createServer } = require('node:http');
const path = require('node:path');
const { pipeline } = require('node:stream/promises');
const { sha256, storeBlock } = require('./manifest.cjs');

const INV_LIMIT = 1024 * 1024;
const validBlock = (set, hash, bytes) => bytes.length === set.lengths.get(hash) && sha256(bytes) === hash;

async function readBlock(directory, set, hash) {
  const filename = path.join(directory, hash);
  try {
    const stat = await fs.lstat(filename);
    if (!stat.isFile() || stat.size !== set.lengths.get(hash)) return null;
    const bytes = await fs.readFile(filename);
    return validBlock(set, hash, bytes) ? bytes : null;
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

async function collect(stream, limit) {
  const chunks = [];
  let length = 0;
  for await (const chunk of stream) {
    length += chunk.length;
    if (length > limit) throw new Error('Protocol message exceeds its size limit');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, length);
}

const send = (res, code, bytes = '', mime = 'text/plain') => {
  res.writeHead(code, { 'Content-Type': mime, 'Content-Length': Buffer.byteLength(bytes) });
  res.end(bytes);
};

function authorize(request, set, token) {
  const actual = Buffer.from(request.headers.authorization ?? '');
  const expected = Buffer.from(`Bearer ${token}`);
  return actual.length === expected.length && timingSafeEqual(actual, expected) && request.headers['x-havvn-publication'] === set.id;
}

function locations(peers) {
  return [...new Set(peers.map(peer => {
    const url = new URL(peer);
    if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || !url.port || url.href !== `${url.origin}/`) {
      throw new Error('A peer must be an HTTP loopback address with a port');
    }
    return url.origin;
  }))];
}

async function serve(set, directory, token, quota) {
  if (!Number.isSafeInteger(quota) || quota < 0) throw new Error('Invalid byte quota');
  await fs.mkdir(directory, { recursive: true });
  const sizes = new Map();
  let used = 0;
  for (const hash of await fs.readdir(directory)) {
    if (!set.lengths.has(hash)) continue;
    const stat = await fs.lstat(path.join(directory, hash));
    if (stat.isFile()) { sizes.set(hash, stat.size); used += stat.size; }
  }
  let writes = Promise.resolve();
  const server = createServer((request, res) => {
    void (async () => {
      if (!authorize(request, set, token)) return send(res, 403);
      if (request.method === 'GET' && request.url === '/v1/availability') {
        const hashes = [];
        for (const hash of sizes.keys()) if (await readBlock(directory, set, hash)) hashes.push(hash);
        return send(res, 200, JSON.stringify({ hashes, remaining: Math.max(0, quota - used) }), 'application/json');
      }
      const match = /^\/v1\/blocks\/([a-f0-9]{64})$/.exec(request.url);
      const hash = match?.[1];
      if (!set.lengths.has(hash)) return send(res, 404);
      if (request.method === 'GET') {
        const block = await readBlock(directory, set, hash);
        return block ? send(res, 200, block, 'application/octet-stream') : send(res, 404);
      }
      if (request.method !== 'PUT') return send(res, 405);
      if (!quota) return send(res, 405);
      const expected = set.lengths.get(hash);
      if (Number(request.headers['content-length']) !== expected) return send(res, 400);
      const block = await collect(request, expected);
      if (!validBlock(set, hash, block)) return send(res, 422);
      const job = writes.then(async () => {
        if (await readBlock(directory, set, hash)) return send(res, 204);
        const delta = block.length - (sizes.get(hash) ?? 0);
        if (used + delta > quota) return send(res, 507);
        await storeBlock(directory, hash, block);
        sizes.set(hash, block.length);
        used += delta;
        return send(res, 201);
      });
      writes = job.catch(() => {});
      await job;
    })().catch(() => {
      if (!res.headersSent && !res.destroyed) send(res, 500);
      else res.destroy();
    });
  });
  server.requestTimeout = 10000;
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  return server;
}

async function exchange(set, token, peer, route, body) {
  const response = await fetch(peer + route, { method: body === undefined ? 'GET' : 'PUT', body, redirect: 'error',
    headers: { authorization: `Bearer ${token}`, 'x-havvn-publication': set.id }, signal: AbortSignal.timeout(8000) });
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error(`Peer returned HTTP ${response.status}`);
  }
  return response;
}

async function inventory(set, token, peers) {
  const inventories = await Promise.all(locations(peers).map(async peer => {
    try {
      const response = await exchange(set, token, peer, '/v1/availability');
      const { hashes, remaining } = JSON.parse((await collect(response.body, INV_LIMIT)).toString('utf8'));
      if (!Array.isArray(hashes) || hashes.some(hash => !set.lengths.has(hash)) ||
          !Number.isSafeInteger(remaining) || remaining < 0) throw new Error('Invalid availability message');
      return { peer, hashes: new Set(hashes), remaining };
    } catch { return null; }
  }));
  return inventories.filter(Boolean);
}

async function retrieve(set, token, hash, sources) {
  for (const source of sources) {
    if (!source.hashes.has(hash)) continue;
    try {
      const response = await exchange(set, token, source.peer, `/v1/blocks/${hash}`);
      const bytes = await collect(response.body, set.lengths.get(hash));
      if (validBlock(set, hash, bytes)) return { bytes, peer: source.peer };
    } catch { /* a different peer may have this block */ }
  }
  throw new Error(`No verified source for block ${hash}`);
}

function replicationGroup(sourcePeers, storagePeers, copies) {
  const storage = new Set(locations(storagePeers));
  if (!Number.isSafeInteger(copies) || copies < 1 || copies > storage.size) throw new Error('Invalid replica target');
  return { peers: locations([...sourcePeers, ...storage]), storage, copies };
}

function summarizeReplicas(set, group, records) {
  const stores = records.filter(record => group.storage.has(record.peer));
  const available = new Set(records.flatMap(record => [...record.hashes]));
  const copyCounts = new Map();
  for (const store of stores) {
    for (const hash of store.hashes) copyCounts.set(hash, (copyCounts.get(hash) ?? 0) + 1);
  }
  const missing = set.lengths.size - available.size;
  const underReplicated = [...set.lengths.keys()].filter(hash => (copyCounts.get(hash) ?? 0) < group.copies).length;
  const status = missing ? 'unavailable' : underReplicated ? 'available' : 'protected';
  return { status, missing, underReplicated, peers: stores.map(node => ({ peer: node.peer, blocks: node.hashes.size })) };
}

async function replicaStatus(set, token, group) {
  return summarizeReplicas(set, group, await inventory(set, token, group.peers));
}

async function replicate(set, token, group) {
  const sources = await inventory(set, token, group.peers);
  const nodes = sources.filter(peer => group.storage.has(peer.peer));
  let writes = 0;
  let attemptedWrite = false;
  for (const hash of set.lengths.keys()) {
    let remaining = group.copies - nodes.filter(node => node.hashes.has(hash)).length;
    if (remaining <= 0) continue;
    const candidates = nodes.filter(node => !node.hashes.has(hash))
      .sort((a, b) => a.hashes.size - b.hashes.size);
    if (!candidates.length) continue;
    const block = await retrieve(set, token, hash, sources).catch(() => null);
    if (!block) continue;
    attemptedWrite = true;
    for (const node of candidates) {
      try {
        const response = await exchange(set, token, node.peer, `/v1/blocks/${hash}`, block.bytes);
        node.hashes.add(hash);
        if (response.status === 201) writes++;
        if (--remaining === 0) break;
      } catch { /* try another storage node if it went offline or rejected the write */ }
    }
  }
  const confirmed = attemptedWrite ? await inventory(set, token, group.peers) : sources;
  return { writes, ...summarizeReplicas(set, group, confirmed) };
}

async function download(set, token, peers, destination) {
  const sources = await inventory(set, token, peers);
  return assemble(set, destination, block => retrieve(set, token, block, sources));
}

async function assemble(set, destination, getBlock, beforeCommit = () => {}) {
  const hash = createHash('sha256');
  const used = {};
  const staged = `${path.resolve(destination)}.${randomUUID()}.tmp`;
  async function* blocks() {
    for (const block of set.manifest.blocks) {
      const { bytes, peer } = await getBlock(block);
      if (!validBlock(set, block, bytes)) throw new Error('Block verification failed');
      hash.update(bytes);
      used[peer] = (used[peer] ?? 0) + 1;
      yield bytes;
    }
  }
  try {
    await pipeline(blocks(), createWriteStream(staged, { flags: 'wx' }));
    const fileHash = hash.digest('hex');
    if (fileHash !== set.manifest.fileHash || (await fs.stat(staged)).size !== set.manifest.size) throw new Error('File verification failed');
    await beforeCommit();
    await fs.link(staged, destination); // publishes atomically without overwriting an existing file
    return { fileHash, bytes: set.manifest.size, used };
  } finally { await fs.rm(staged, { force: true }); }
}

module.exports = { serve, inventory, replicationGroup, replicaStatus, replicate, download, assemble, collect, validBlock };
