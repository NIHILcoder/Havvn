const { randomBytes, randomUUID, timingSafeEqual } = require('node:crypto');
const http = require('node:http');
const https = require('node:https');
const fs = require('node:fs/promises');
const path = require('node:path');
const { BLOCK_SIZE, HEX_HASH, sha256, storeBlock } = require('./manifest.cjs');
const { collect } = require('./swarm.cjs');
const { MAX_MESSAGE, origin, publicManifest, peerList, inventory, availability, fetchBlock, place } = require('./public-network.cjs');

const MAX_PUBLICATIONS = 200;

function send(res, status, value) {
  if (value === undefined) { res.writeHead(status).end(); return; }
  const bytes = Buffer.isBuffer(value) ? value : Buffer.from(JSON.stringify(value));
  res.writeHead(status, { 'Content-Type': Buffer.isBuffer(value) ? 'application/octet-stream' : 'application/json',
    'Content-Length': bytes.length }).end(bytes);
}

function authorize(req, token) {
  const actual = Buffer.from(req.headers.authorization ?? '');
  const expected = Buffer.from('Bearer ' + token);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

async function parse(req, limit = MAX_MESSAGE) {
  const length = Number(req.headers['content-length']);
  if (!Number.isSafeInteger(length) || length < 1 || length > limit) throw new Error('Invalid request length');
  return collect(req, length);
}

async function start(handler, { host = '127.0.0.1', port = 0, tls }) {
  const listener = (req, res) => {
    void handler(req, res).catch(() => {
      if (!res.headersSent && !res.destroyed) send(res, 500);
      else res.destroy();
    });
  };
  const server = tls ? https.createServer({ ...tls, minVersion: 'TLSv1.2' }, listener) : http.createServer(listener);
  server.requestTimeout = 20000;
  server.headersTimeout = 10000;
  server.maxConnections = 64;
  await new Promise((resolve, reject) => server.once('error', reject).listen(port, host, resolve));
  return server;
}

async function readWriteToken(env = process.env) {
  const token = env.HAVVN_PUBLIC_WRITE_TOKEN_FILE
    ? (await fs.readFile(env.HAVVN_PUBLIC_WRITE_TOKEN_FILE, 'utf8')).trim()
    : env.HAVVN_PUBLIC_WRITE_TOKEN;
  if (!HEX_HASH.test(token ?? '')) {
    throw new Error('Set HAVVN_PUBLIC_WRITE_TOKEN_FILE or HAVVN_PUBLIC_WRITE_TOKEN to a 32-byte lowercase hex token');
  }
  return token;
}

async function readTls(env) {
  const certFile = env.HAVVN_PUBLIC_TLS_CERT;
  const keyFile = env.HAVVN_PUBLIC_TLS_KEY;
  if (!certFile && !keyFile) return undefined;
  if (!certFile || !keyFile) throw new Error('Configure both HAVVN_PUBLIC_TLS_CERT and HAVVN_PUBLIC_TLS_KEY');
  const [cert, key] = await Promise.all([fs.readFile(certFile), fs.readFile(keyFile)]);
  return { cert, key };
}

async function startStorage({ directory, token, quota, ...binding }) {
  if (!HEX_HASH.test(token ?? '') || !Number.isSafeInteger(quota) || quota < BLOCK_SIZE) throw new Error('Storage requires a write token and a byte quota');
  const blocks = path.join(directory, 'blocks');
  await fs.mkdir(blocks, { recursive: true });
  const identity = path.join(directory, 'node-id');
  await fs.writeFile(identity, randomBytes(32).toString('hex'), { flag: 'wx' }).catch(error => {
    if (error.code !== 'EEXIST') throw error;
  });
  const node = await fs.readFile(identity, 'utf8');
  if (!HEX_HASH.test(node)) throw new Error('Invalid storage identity');

  const sizes = new Map();
  const verified = new Map();
  let used = 0;
  let writes = Promise.resolve();
  for (const hash of await fs.readdir(blocks)) {
    if (!HEX_HASH.test(hash)) continue;
    const stat = await fs.lstat(path.join(blocks, hash));
    if (stat.isFile()) { sizes.set(hash, stat.size); used += stat.size; }
  }

  async function block(hash, inventoryOnly = false) {
    if (!sizes.has(hash)) return null;
    const filename = path.join(blocks, hash);
    try {
      const stat = await fs.lstat(filename, { bigint: true });
      if (!stat.isFile() || stat.size < 1n || stat.size > BigInt(BLOCK_SIZE)) return null;
      const stamp = [stat.size, stat.ino, stat.mtimeNs, stat.ctimeNs].join('/');
      if (inventoryOnly && verified.get(hash) === stamp) return true;
      const bytes = await fs.readFile(filename);
      if (bytes.length > BLOCK_SIZE || sha256(bytes) !== hash) { verified.delete(hash); return null; }
      verified.set(hash, stamp);
      return bytes;
    } catch (error) {
      if (error.code === 'ENOENT') return null;
      throw error;
    }
  }

  return start(async (req, res) => {
    if (req.method === 'POST' && req.url === '/v2/availability') {
      let requested;
      try { requested = JSON.parse((await parse(req)).toString('utf8')); }
      catch { return send(res, 400); }
      if (!Array.isArray(requested) || requested.length > 8192 ||
          requested.some(hash => typeof hash !== 'string' || !HEX_HASH.test(hash))) return send(res, 400);
      const hashes = [];
      for (const hash of new Set(requested)) if (await block(hash, true)) hashes.push(hash);
      return send(res, 200, { node, hashes });
    }
    const hash = /^\/v2\/blocks\/([a-f0-9]{64})$/.exec(req.url ?? '')?.[1];
    if (!hash) return send(res, 404);
    if (req.method === 'GET') {
      const bytes = await block(hash);
      return bytes ? send(res, 200, bytes) : send(res, 404);
    }
    if (req.method !== 'PUT') return send(res, 405);
    if (!authorize(req, token)) return send(res, 403);
    let bytes;
    try { bytes = await parse(req, BLOCK_SIZE); }
    catch { return send(res, 400); }
    if (sha256(bytes) !== hash) return send(res, 422);
    const job = writes.then(async () => {
      if (await block(hash, true)) return send(res, 204);
      const delta = bytes.length - (sizes.get(hash) ?? 0);
      if (used + delta > quota) return send(res, 507);
      await storeBlock(blocks, hash, bytes);
      verified.delete(hash);
      sizes.set(hash, bytes.length);
      used += delta;
      return send(res, 201);
    });
    writes = job.catch(() => {});
    await job;
  }, binding);
}

async function startRegistry({ directory, publicOrigin, storage, token, repairInterval = 15000, ...binding }) {
  if (!HEX_HASH.test(token ?? '')) throw new Error('A publication write token is required');
  const registry = origin(publicOrigin);
  const network = sha256(registry);
  const peers = peerList(storage, registry);
  const adding = new Set();
  await fs.mkdir(directory, { recursive: true });

  const filename = id => path.join(directory, id + '.hvsh');
  const catalog = async () => (await fs.readdir(directory)).filter(name => /^[a-f0-9]{64}\.hvsh$/.test(name));
  const read = async id => {
    try {
      const set = publicManifest(JSON.parse(await fs.readFile(filename(id), 'utf8')), network);
      return set.id === id ? set : null;
    } catch (error) { if (error.code === 'ENOENT') return null; throw error; }
  };

  const server = await start(async (req, res) => {
    if (req.method === 'GET' && req.url === '/v2/storage') return send(res, 200, peers);
    const id = /^\/v2\/publications\/([a-f0-9]{64})$/.exec(req.url ?? '')?.[1];
    if (!id) return send(res, 404);
    if (req.method === 'GET') return (await read(id)) ? send(res, 200, peers) : send(res, 404);
    if (req.method !== 'PUT') return send(res, 405);
    if (!authorize(req, token)) return send(res, 403);
    if (adding.has(id)) return send(res, 409);
    adding.add(id);
    try {
      let set;
      try { set = publicManifest(JSON.parse((await parse(req)).toString('utf8')), network); }
      catch { return send(res, 422); }
      if (set.id !== id) return send(res, 422);
      if (await read(id)) return send(res, 204);
      const health = availability(set, peers, await inventory(set, peers));
      if (health.status !== 'protected') return send(res, 409);
      if ((await catalog()).length + adding.size > MAX_PUBLICATIONS) return send(res, 507);
      const staged = filename(id) + '.' + randomUUID() + '.tmp';
      try {
        await fs.writeFile(staged, JSON.stringify(set.manifest) + '\n', { flag: 'wx' });
        await fs.link(staged, filename(id));
      } finally { await fs.rm(staged, { force: true }); }
      return send(res, 201);
    } finally { adding.delete(id); }
  }, binding);

  let timer;
  let stopped = false;
  async function repair() {
    try {
      for (const name of await catalog()) {
        if (stopped) break;
        try {
          const set = await read(name.slice(0, -5));
          if (set) await place(set, peers, token, (hash, sources) => fetchBlock(set, hash, sources));
        } catch (error) { console.error('Havvn repair:', name, error.message); }
      }
    } catch (error) { console.error('Havvn repair catalog:', error.message); }
    finally { if (!stopped) timer = setTimeout(repair, repairInterval).unref(); }
  }
  timer = setTimeout(repair, repairInterval).unref();
  server.once('close', () => { stopped = true; clearTimeout(timer); });
  return server;
}

if (require.main === module) {
  const mode = process.argv[2];
  const env = process.env;
  const port = Number(env.HAVVN_PUBLIC_SERVICE_PORT || (mode === 'registry' ? 7865 : 7866));
  void (async () => {
    if (mode !== 'registry' && mode !== 'storage') throw new Error('Use registry or storage');
    if (!env.HAVVN_PUBLIC_DATA || !Number.isInteger(port) || port < 1 || port > 65535) {
      throw new Error('Configure HAVVN_PUBLIC_DATA and a valid port');
    }
    const [token, tls] = await Promise.all([readWriteToken(env), readTls(env)]);
    const common = { directory: env.HAVVN_PUBLIC_DATA, token, tls, host: env.HAVVN_PUBLIC_BIND || '127.0.0.1', port };
    if (tls && mode === 'registry' && !origin(env.HAVVN_PUBLIC_ORIGIN).startsWith('https:')) {
      throw new Error('Set HAVVN_PUBLIC_ORIGIN to the external HTTPS origin');
    }
    const server = mode === 'storage' ? await startStorage({ ...common, quota: Number(env.HAVVN_PUBLIC_QUOTA) })
      : await startRegistry({ ...common, publicOrigin: env.HAVVN_PUBLIC_ORIGIN,
        storage: (env.HAVVN_PUBLIC_STORAGE ?? '').split(',').map(value => value.trim()).filter(Boolean) });
    const stop = () => server.close();
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
    console.log(JSON.stringify({ mode, address: server.address(), transport: tls ? 'https' : 'http' }));
  })().catch(error => { console.error(error.message); process.exitCode = 1; });
}

module.exports = { startRegistry, startStorage, readWriteToken };
