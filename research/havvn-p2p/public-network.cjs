const fs = require('node:fs/promises');
const path = require('node:path');
const { HEX_HASH, sha256, openManifest, publish } = require('./manifest.cjs');
const { collect, assemble, validBlock } = require('./swarm.cjs');

const MAX_MESSAGE = 1024 ** 2;
const MAX_PEERS = 12;
const COPIES = 2;

function origin(value) {
  const url = new URL(value);
  if (url.href !== url.origin + '/' ||
      (url.protocol !== 'https:' && !(url.protocol === 'http:' && url.hostname === '127.0.0.1'))) {
    throw new Error('Use an HTTPS origin or an HTTP loopback origin');
  }
  return url.origin;
}

function publicManifest(data, network) {
  if (data?.version !== 2 || typeof data.authorKey !== 'string' || data.authorKey.length !== 60) {
    throw new Error('Invalid public share manifest');
  }
  const set = openManifest(data, sha256(Buffer.from(data.authorKey, 'base64')));
  if (set.manifest.network !== network) {
    throw Object.assign(new Error('Manifest belongs to another Havvn network'), { code: 'HAVVN_PUBLIC_WRONG_NETWORK' });
  }
  return set;
}

function peerList(values, registry) {
  if (!Array.isArray(values) || values.length < COPIES || values.length > MAX_PEERS) throw new Error('Invalid storage roster');
  const locations = values.map(origin);
  if (new Set(locations).size !== values.length ||
      (registry.startsWith('https:') && locations.some(location => !location.startsWith('https:')))) {
    throw new Error('Use distinct storage origins on the same transport policy');
  }
  return locations;
}

async function exchange(base, route, options = {}, timeout = 10000) {
  const response = await fetch(base + route, { ...options, redirect: 'error', signal: AbortSignal.timeout(timeout) });
  if (response.ok) return response;
  await response.body?.cancel();
  throw Object.assign(new Error('Havvn network returned HTTP ' + response.status), { status: response.status });
}

async function readJson(response) {
  return JSON.parse((await collect(response.body, MAX_MESSAGE)).toString('utf8'));
}

function json(method, value, token) {
  const headers = { 'content-type': 'application/json' };
  if (token) headers.authorization = 'Bearer ' + token;
  return { method, headers, body: JSON.stringify(value) };
}

async function inventory(set, peers, send = exchange) {
  const request = json('POST', [...set.lengths.keys()]);
  const values = await Promise.all(peers.map(async peer => {
    try {
      const response = await send(peer, '/v2/availability', request, 10000);
      const { node, hashes } = await readJson(response);
      if (typeof node !== 'string' || !HEX_HASH.test(node) || !Array.isArray(hashes) ||
          hashes.length > set.lengths.size || hashes.some(hash => !set.lengths.has(hash))) {
        throw new Error('Invalid public storage inventory');
      }
      return { node, peer, hashes: new Set(hashes) };
    } catch { return null; }
  }));
  const distinct = new Map();
  for (const result of values) if (result && !distinct.has(result.node)) distinct.set(result.node, result);
  return [...distinct.values()];
}

function availability(set, peers, sources) {
  const counts = new Map();
  for (const source of sources) {
    for (const hash of source.hashes) counts.set(hash, (counts.get(hash) ?? 0) + 1);
  }
  let availableBytes = 0;
  let protectedBlocks = 0;
  for (const hash of set.manifest.blocks) {
    if (counts.has(hash)) availableBytes += set.lengths.get(hash);
    if ((counts.get(hash) ?? 0) >= COPIES) protectedBlocks++;
  }
  const full = availableBytes === set.manifest.size;
  const status = full ? (protectedBlocks === set.manifest.blocks.length && sources.length >= COPIES ? 'protected' : 'available')
    : sources.length ? 'partial' : 'unknown';
  return { status, availableBytes, responding: sources.length, total: peers.length };
}

async function fetchBlock(set, hash, sources, send = exchange) {
  for (const { peer, hashes } of sources) {
    if (!hashes.has(hash)) continue;
    try {
      const response = await send(peer, '/v2/blocks/' + hash);
      const bytes = await collect(response.body, set.lengths.get(hash));
      if (validBlock(set, hash, bytes)) return { bytes, peer };
    } catch { /* try another source */ }
  }
  throw new Error('No verified source for a required block');
}

async function place(set, peers, token, getBlock, send = exchange) {
  const sources = await inventory(set, peers, send);
  for (const hash of set.lengths.keys()) {
    let count = sources.filter(node => node.hashes.has(hash)).length;
    if (count >= COPIES || count === sources.length) continue;
    let bytes;
    try { ({ bytes } = await getBlock(hash, sources)); }
    catch { continue; }
    for (const node of sources) {
      if (node.hashes.has(hash)) continue;
      try {
        await send(node.peer, '/v2/blocks/' + hash, { method: 'PUT', body: bytes,
          headers: { authorization: 'Bearer ' + token, 'content-type': 'application/octet-stream' } });
        node.hashes.add(hash);
        if (++count === COPIES) break;
      } catch { /* try the next storage node */ }
    }
  }
  return availability(set, peers, await inventory(set, peers, send));
}

function createPublicClient(value, beforeRequest = () => {}) {
  const registry = origin(value);
  const network = sha256(registry);

  async function send(base, route, options, timeout) {
    await beforeRequest(base);
    return exchange(base, route, options, timeout);
  }

  async function roster(route) {
    return peerList(await readJson(await send(registry, route)), registry);
  }

  return {
    parse(data) { return publicManifest(data, network); },
    async check() { await roster('/v2/storage'); },
    async checkStorage() {
      const peers = await roster('/v2/storage');
      const responding = await inventory({ lengths: new Map() }, peers, send);
      return { peers, responding: responding.map(node => node.peer), ready: responding.length >= COPIES };
    },
    async status(set) {
      let peers;
      try { peers = await roster('/v2/publications/' + set.id); }
      catch (error) {
        return { status: error.status === 404 ? 'unlisted' : 'unknown', availableBytes: 0, responding: 0, total: 0 };
      }
      return availability(set, peers, await inventory(set, peers, send));
    },
    async download(set, target, beforeCommit) {
      const peers = await roster('/v2/publications/' + set.id);
      const sources = await inventory(set, peers, send);
      if (!['protected', 'available'].includes(availability(set, peers, sources).status)) {
        throw new Error('The publication cannot currently be assembled');
      }
      return assemble(set, target, hash => fetchBlock(set, hash, sources, send), beforeCommit);
    },
    async publish(source, staging, token) {
      if (!HEX_HASH.test(token ?? '')) throw new Error('Publishing is not configured');
      const peers = await roster('/v2/storage');
      const descriptor = path.join(staging, 'publication.hvsh');
      const blocks = path.join(staging, 'blocks');
      await publish(source, descriptor, blocks, network);
      const set = publicManifest(JSON.parse(await fs.readFile(descriptor, 'utf8')), network);
      const health = await place(set, peers, token, async hash => ({ bytes: await fs.readFile(path.join(blocks, hash)) }), send);
      if (health.status !== 'protected') throw new Error('Two storage copies could not be confirmed');
      await send(registry, '/v2/publications/' + set.id, json('PUT', set.manifest, token), 30000);
      return set;
    },
  };
}

module.exports = { MAX_MESSAGE, origin, publicManifest, peerList, json, inventory, availability, fetchBlock, place, createPublicClient };
