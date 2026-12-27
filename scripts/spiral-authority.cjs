const { createHash, createPrivateKey, createPublicKey, randomBytes, sign, verify } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { createServer } = require('node:http');
const { DatabaseSync } = require('node:sqlite');
const {
  SPIRAL_ROLL_PATH, SPIRAL_ROLL_COUNT, SPIRAL_ROLL_INTERVAL_MS, SPIRAL_REQUEST_TTL_MS,
  spiralReceiptMessage, spiralRequestMessage,
} = require('../dist/electron/shared/spiral-roll.js');

const BODY_LIMIT = 4096;
const RETENTION_MS = 24 * 60 * 60 * 1000;
const PRUNE_INTERVAL_MS = 60 * 60 * 1000;

function hash(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let remaining = BODY_LIMIT;
    const chunks = [];
    req.on('data', chunk => {
      remaining -= chunk.length;
      if (remaining < 0) {
        reject(Error('Body exceeds limit'));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function json(res, code, body) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}

function createSpiralAuthority({ privateKey, dbPath, now = Date.now }) {
  const key = createPrivateKey(privateKey);
  if (key.asymmetricKeyType !== 'ed25519') throw Error('SPIRAL authority requires an Ed25519 key');
  const publicKey = createPublicKey(key).export({ type: 'spki', format: 'pem' });
  const db = new DatabaseSync(dbPath);
  db.exec(`
    PRAGMA busy_timeout = 5000;
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS spiral_rolls (
      profile_key TEXT PRIMARY KEY,
      member_id TEXT NOT NULL,
      request_at INTEGER NOT NULL,
      rolled_at INTEGER NOT NULL,
      seeds TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS spiral_rolls_by_time ON spiral_rolls(rolled_at);
  `);
  const previousRoll = db.prepare('SELECT * FROM spiral_rolls WHERE profile_key = ?');
  const saveRoll = db.prepare('INSERT OR REPLACE INTO spiral_rolls VALUES (?, ?, ?, ?, ?)');
  const prune = db.prepare('DELETE FROM spiral_rolls WHERE rolled_at < ?');
  let nextPruneAt = 0;

  function getIdentity(request, time) {
    if (!request || typeof request.pub !== 'string' || request.pub.length > 200 ||
      !Number.isSafeInteger(request.at) || Math.abs(time - request.at) > SPIRAL_REQUEST_TTL_MS ||
      typeof request.nonce !== 'string' || !/^[a-f0-9]{32}$/.test(request.nonce) ||
      typeof request.signature !== 'string' || !/^[A-Za-z0-9_-]{86}$/.test(request.signature)) return null;
    try {
      const ownerKey = createPublicKey(request.pub);
      if (ownerKey.asymmetricKeyType !== 'ed25519') return null;
      const bytes = Buffer.from(spiralRequestMessage(publicKey, request.pub, request.at, request.nonce), 'utf8');
      if (!verify(null, bytes, ownerKey, Buffer.from(request.signature, 'base64url'))) return null;
      return {
        memberId: hash(request.pub).slice(0, 32),
        profileKey: hash(ownerKey.export({ type: 'spki', format: 'der' })),
      };
    } catch { return null; }
  }

  function roll(identity, requestAt, time) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const prev = previousRoll.get(identity.profileKey);
      const retryAfterMs = prev ? Math.max(0, prev.rolled_at + SPIRAL_ROLL_INTERVAL_MS - time) : 0;
      if (prev && (retryAfterMs || requestAt <= prev.request_at)) {
        db.exec('COMMIT');
        return {
          status: 'cooldown', retryAfterMs,
          seeds: prev.member_id === identity.memberId ? JSON.parse(prev.seeds) : [],
        };
      }
      const seeds = Array.from({ length: SPIRAL_ROLL_COUNT }, () => {
        const base = randomBytes(12).toString('hex');
        const signature = sign(null, Buffer.from(spiralReceiptMessage(identity.memberId, base), 'utf8'), key);
        return `spiral-roll:${base}.${signature.toString('base64url')}`;
      });
      const shouldPrune = time >= nextPruneAt;
      if (shouldPrune) prune.run(time - RETENTION_MS);
      saveRoll.run(identity.profileKey, identity.memberId, requestAt, time, JSON.stringify(seeds));
      db.exec('COMMIT');
      if (shouldPrune) nextPruneAt = time + PRUNE_INTERVAL_MS;
      return { status: 'ok', seeds, retryAfterMs: SPIRAL_ROLL_INTERVAL_MS };
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  const server = createServer({ headersTimeout: 5000, requestTimeout: 10000 }, async (req, res) => {
    if (req.url !== SPIRAL_ROLL_PATH) return json(res, 404, { error: 'not-found' });
    if (req.method !== 'POST') return json(res, 405, { error: 'method-not-allowed' });
    let request;
    try { request = JSON.parse(await readBody(req)); }
    catch { return json(res, 400, { error: 'invalid-request' }); }
    const time = now();
    const identity = getIdentity(request, time);
    if (!identity) return json(res, 401, { error: 'invalid-identity-proof' });
    try { json(res, 200, roll(identity, request.at, time)); }
    catch { json(res, 503, { error: 'unavailable' }); }
  });
  server.once('close', () => db.close());
  return { server, publicKey };
}

if (require.main === module) {
  const keyPath = process.env.HAVVN_SPIRAL_KEY_FILE;
  const dbPath = process.env.HAVVN_SPIRAL_DB;
  if (!keyPath || !dbPath || dbPath === ':memory:') {
    throw Error('Set HAVVN_SPIRAL_KEY_FILE and HAVVN_SPIRAL_DB to a key file and a persistent SQLite path');
  }
  const { server, publicKey } = createSpiralAuthority({ privateKey: readFileSync(keyPath), dbPath });
  // A local reverse proxy terminates HTTPS in production.
  server.listen(Number(process.env.HAVVN_SPIRAL_PORT || 4317), '127.0.0.1', () => {
    console.log(`SPIRAL authority on 127.0.0.1:${server.address().port}`);
    console.log(publicKey.trim());
  });
}

module.exports = { createSpiralAuthority };
