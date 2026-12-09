const { randomBytes, randomUUID, timingSafeEqual } = require('node:crypto');
const { createReadStream, createWriteStream } = require('node:fs');
const fs = require('node:fs/promises');
const { createServer } = require('node:http');
const path = require('node:path');
const { Transform } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const { HEX_HASH, sha256, openManifest, loadManifest, publish } = require('./manifest.cjs');
const { serve, replicate, replicationGroup, download } = require('./swarm.cjs');

const MAX_FILE = 2 * 1024 ** 3;
const MAX_RESOLVE = 2 * 1024 ** 2;
const MAX_PUBLICATIONS = 20;
const COPIES = 2;

function send(res, status, value) {
  if (value === undefined) { res.writeHead(status).end(); return; }
  res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(value));
}

function close(server) {
  server.closeAllConnections();
  return new Promise(resolve => server.close(resolve));
}

async function createRoomService(directory, token) {
  if (!HEX_HASH.test(token ?? '')) throw new Error('Set HAVVN_ROOM_P2P_TOKEN to 32 bytes encoded as lowercase hex');
  await fs.mkdir(directory, { recursive: true });
  const expected = Buffer.from(`Bearer ${token}`);
  const workers = new Map();
  const publishing = new Set();

  function startStores(folder, set, seed) {
    let task = workers.get(folder);
    if (task) return task;
    task = (async () => {
      const key = randomBytes(32).toString('hex');
      const stores = [];
      try {
        for (let index = 0; index < 3; index++) {
          stores.push(await serve(set, path.join(folder, `store-${index + 1}`), key, Math.max(1, set.manifest.size)));
        }
        const address = node => `http://127.0.0.1:${node.address().port}`;
        const peers = stores.map(address);
        const group = replicationGroup([], peers, COPIES);
        const initial = seed ? replicationGroup([address(await seed(key))], peers, COPIES) : group;
        const worker = { key, peers, stores, health: await replicate(set, key, initial) };
        if (seed && worker.health.status !== 'protected') throw new Error('The publication could not be replicated');
        const maintain = async () => {
          if (worker.stopping) return;
          worker.running = replicate(set, key, group);
          try { worker.health = await worker.running; }
          catch { worker.health = { status: 'unavailable' }; }
          if (!worker.stopping) worker.timer = setTimeout(maintain, 5000);
        };
        worker.timer = setTimeout(maintain, 5000);
        return worker;
      } catch (error) {
        await Promise.all(stores.map(close));
        throw error;
      }
    })();
    workers.set(folder, task);
    void task.catch(() => workers.delete(folder));
    return task;
  }

  async function stopStores(folder) {
    const worker = await workers.get(folder)?.catch(() => null);
    if (!worker) return;
    worker.stopping = true;
    clearTimeout(worker.timer);
    await Promise.all(worker.stores.map(close));
    await worker.running?.catch(() => {});
    workers.delete(folder);
  }

  async function openPublication(folder) {
    const author = await fs.readFile(path.join(folder, 'author'), 'utf8');
    const set = await loadManifest(path.join(folder, 'publication.havvn'), author);
    if (set.id !== path.basename(folder)) throw new Error('Mismatched publication ID');
    return { set, worker: await startStores(folder, set) };
  }

  function publicationView(set, worker) {
    return { id: set.id, name: set.manifest.name, size: set.manifest.size, sha256: set.manifest.fileHash, status: worker.health.status };
  }

  async function resolvePublication(req, res) {
    const length = Number(req.headers['content-length']);
    if (!Number.isSafeInteger(length) || length < 1 || length > MAX_RESOLVE) return send(res, 422);
    let scopes, candidate;
    try {
      const chunks = [];
      let received = 0;
      for await (const chunk of req) {
        received += chunk.length;
        if (received > length) return send(res, 422);
        chunks.push(chunk);
      }
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      if (!Array.isArray(body.scopes) || body.scopes.some(scope => typeof scope !== 'string' || !HEX_HASH.test(scope)) ||
          body.manifest?.version !== 1 || typeof body.manifest.authorKey !== 'string' || body.manifest.authorKey.length !== 60) return send(res, 422);
      scopes = new Set(body.scopes);
      // Check the signature before catalog lookup. Trust comes from the matching room record below.
      candidate = openManifest(body.manifest, sha256(Buffer.from(body.manifest.authorKey, 'base64')));
    } catch { return send(res, 422); }
    for (const scope of scopes) {
      try {
        const { set, worker } = await openPublication(path.join(directory, scope, candidate.id));
        if (set.fingerprint === candidate.fingerprint) return send(res, 200, { scope, publication: publicationView(set, worker) });
      } catch (error) { if (error.code !== 'ENOENT') throw error; }
    }
    return send(res, 404);
  }

  async function list(room) {
    const entries = await fs.readdir(room).catch(error => { if (error.code === 'ENOENT') return []; throw error; });
    const result = [];
    for (const id of entries.filter(entry => HEX_HASH.test(entry))) {
      const folder = path.join(room, id);
      try {
        const { set, worker } = await openPublication(folder);
        result.push(publicationView(set, worker));
      } catch (error) { if (error.code !== 'ENOENT') throw error; }
    }
    return result.sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  }

  async function add(room, req, res) {
    const length = Number(req.headers['content-length']);
    let name;
    try { name = decodeURIComponent(req.headers['x-havvn-filename']); }
    catch { return send(res, 400); }
    if (!req.headers['x-havvn-filename'] || !name || name === '.' || name === '..' || name.length > 255 ||
        /[\\/:*?"<>|\x00-\x1f]/.test(name) || !Number.isSafeInteger(length) || length < 0 || length > MAX_FILE) {
      return send(res, 400);
    }
    if (publishing.has(room)) return send(res, 409);
    publishing.add(room);
    let stage, folder, source;
    let committed = false;
    try {
      await fs.mkdir(room, { recursive: true });
      const entries = await fs.readdir(room);
      if (entries.filter(entry => HEX_HASH.test(entry)).length >= MAX_PUBLICATIONS) return send(res, 507);
      stage = await fs.mkdtemp(path.join(room, '.incoming-'));
      const inputDir = path.join(stage, 'input');
      await fs.mkdir(inputDir);
      const file = path.join(inputDir, name);
      let received = 0;
      await pipeline(req, new Transform({ transform(chunk, _encoding, done) {
        received += chunk.length;
        done(received > length ? new Error('Upload exceeds declared length') : null, chunk);
      } }), createWriteStream(file, { flags: 'wx' }));
      if (received !== length) return send(res, 400);
      const descriptor = path.join(stage, 'publication.havvn');
      const seedDir = path.join(stage, 'seed');
      const created = await publish(file, descriptor, seedDir);
      const set = await loadManifest(descriptor, created.author);
      const target = path.join(room, set.id);
      await fs.mkdir(target);
      folder = target;
      await fs.copyFile(descriptor, path.join(folder, 'publication.havvn'));
      // The initial source shares this publication's private swarm token only during placement.
      const seed = async key => { source = await serve(set, seedDir, key, 0); return source; };
      await startStores(folder, set, seed);
      await fs.writeFile(path.join(stage, 'author'), created.author);
      await fs.link(path.join(stage, 'author'), path.join(folder, 'author'));
      committed = true;
      send(res, 201, { id: created.id });
    } finally {
      if (source) await close(source);
      if (!committed && folder) {
        await stopStores(folder);
        await fs.rm(folder, { recursive: true, force: true });
      }
      if (stage) await fs.rm(stage, { recursive: true, force: true });
      publishing.delete(room);
    }
  }

  const server = createServer((req, res) => {
    void (async () => {
      const bearer = Buffer.from(req.headers.authorization ?? '');
      if (bearer.length !== expected.length || !timingSafeEqual(bearer, expected)) return send(res, 403);
      if (req.method === 'POST' && req.url === '/v1/publications/resolve') return resolvePublication(req, res);
      const route = /^\/v1\/rooms\/([a-f0-9]{64})\/publications(?:\/([a-f0-9]{64})\/(file|manifest))?$/.exec(req.url ?? '');
      if (!route) return send(res, 404);
      const [, scope, id, leaf] = route;
      const room = path.join(directory, scope);
      if (req.method === 'POST' && !id) return add(room, req, res);
      if (req.method !== 'GET') return send(res, 405);
      if (!id) return send(res, 200, await list(room));
      const folder = path.join(room, id);
      const { set, worker } = await openPublication(folder);
      if (leaf === 'manifest') return send(res, 200, set.manifest);
      const staged = path.join(folder, `received-${randomUUID()}.tmp`);
      try {
        await download(set, worker.key, worker.peers, staged);
        res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': set.manifest.size,
          'X-Havvn-Sha256': set.manifest.fileHash });
        await pipeline(createReadStream(staged), res);
      } finally { await fs.rm(staged, { force: true }); }
    })().catch(error => {
      if (!res.headersSent && !res.destroyed) {
        if (error.code === 'ENOENT') send(res, 404);
        else if (/No verified source for block/.test(error.message)) send(res, 409);
        else { console.error('Havvn room publication failed:', error.message); send(res, 500); }
      } else res.destroy();
    });
  });
  return { server, async stop() { await close(server); await Promise.all([...workers.keys()].map(stopStores)); } };
}

async function main() {
  const [directory, port] = process.argv.slice(2);
  if (!directory || !/^\d+$/.test(port ?? '') || Number(port) > 65535) throw new Error('Usage: room-service.cjs <storage-directory> <port>');
  const service = await createRoomService(directory, process.env.HAVVN_ROOM_P2P_TOKEN);
  await new Promise((resolve, reject) => service.server.once('error', reject).listen(Number(port), '127.0.0.1', resolve));
  console.log(JSON.stringify({ port: service.server.address().port }));
  const stop = () => { void service.stop().catch(error => { console.error(error.message); process.exitCode = 1; }); };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
}

if (require.main === module) main().catch(error => { console.error(error.message); process.exitCode = 1; });
module.exports = { createRoomService };
