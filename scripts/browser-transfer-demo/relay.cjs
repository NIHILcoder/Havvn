const fs = require('node:fs');
const path = require('node:path');
const https = require('node:https');
const { BrowserFileRelay } = require('../../dist/electron/electron/sharing/browser-file-relay.js');
const { listenDirect } = require('../../dist/electron/electron/sharing/direct-listener.js');

const token = /^[A-Za-z0-9_-]{32}$/;
const MAX_SDP_BYTES = 16_384;
const SIGNAL_TTL = 60_000;

function send(res, status, value) {
  if (value === undefined) { res.writeHead(status).end(); return; }
  res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(value));
}

async function description(req) {
  let bytes = 0;
  const chunks = [];
  for await (const chunk of req) {
    bytes += chunk.length;
    if (bytes > MAX_SDP_BYTES) throw new Error('SDP too large');
    chunks.push(chunk);
  }
  const sdp = Buffer.concat(chunks).toString('utf8');
  if (!sdp.startsWith('v=0\r\n')) throw new Error('Invalid SDP');
  return sdp;
}

function createSignaling(publisherToken) {
  const shares = new Map();
  return async function signal(req, res, pathname) {
    const [, , id, attempt, stage, extra] = pathname.split('/');
    if (!token.test(id ?? '') || extra !== undefined) return send(res, 404);
    const owner = req.headers.authorization === `Bearer ${publisherToken}`;
    const now = Date.now();
    for (const [shareId, share] of shares) {
      for (const [attemptId, item] of share.attempts) {
        if (item.expiresAt <= now) share.attempts.delete(attemptId);
      }
      if (share.expiresAt <= now) shares.delete(shareId);
    }
    if (!attempt && owner && req.method === 'PUT') {
      if (shares.has(id) || shares.size >= 12) return send(res, 409);
      shares.set(id, { expiresAt: now + 60 * SIGNAL_TTL, attempts: new Map() });
      return send(res, 204);
    }
    const share = shares.get(id);
    if (!share) return send(res, 404);
    if (!attempt && owner) {
      if (req.method === 'DELETE') { shares.delete(id); return send(res, 204); }
      if (req.method === 'GET') {
        const pending = Array.from(share.attempts, ([id, item]) => ({ id, ...item }))
          .filter(item => item.answer === undefined).map(({ id, offer }) => ({ id, offer }));
        return send(res, 200, pending);
      }
    }
    if (!token.test(attempt ?? '')) return send(res, 404);
    const item = share.attempts.get(attempt);
    if (req.method === 'POST' && stage === 'offer') {
      if (item || share.attempts.size >= 4) return send(res, 409);
      const offer = await description(req);
      if (share.attempts.has(attempt) || share.attempts.size >= 4) return send(res, 409);
      share.attempts.set(attempt, { offer, expiresAt: now + SIGNAL_TTL });
      return send(res, 204);
    }
    if (!item || stage !== 'answer') return send(res, 404);
    if (req.method === 'POST' && owner && item.answer === undefined) {
      item.answer = await description(req);
      return send(res, 204);
    }
    if (req.method === 'GET') return item.answer === undefined ? send(res, 204) : send(res, 200, item.answer);
    send(res, 404);
  };
}

function createDemoHandler(abort, ownerToken) {
  if (ownerToken !== undefined && !token.test(ownerToken)) throw Error('Expected a 32-character publisher token');
  const relay = new BrowserFileRelay();
  const internalToken = relay.enable();
  const publisherToken = ownerToken ?? internalToken;
  const signal = createSignaling(publisherToken);
  const html = fs.readFileSync(path.join(__dirname, 'transfer.html'));
  const js = fs.readFileSync(path.join(__dirname, 'transfer.js'));
  abort.addEventListener('abort', () => relay.disable(), { once: true });
  const handle = (req, res) => {
    const url = req.url ?? '';
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'self'; connect-src 'self'; form-action 'none'; frame-ancestors 'none'");
    if (url.startsWith('/_signal/')) {
      void signal(req, res, url).catch(() => { if (!res.headersSent) send(res, 400); else res.destroy(); });
      return;
    }
    if (ownerToken && url === '/_havvn/publish' && req.method === 'POST') {
      if (req.headers.authorization !== `Bearer ${ownerToken}`) return send(res, 403);
      req.headers.authorization = `Bearer ${internalToken}`;
    }
    if (relay.handle(req, res)) return;
    if (req.method !== 'GET') return send(res, 405);
    if (url === '/healthz') {
      send(res, 200, { ok: true });
    } else if (url === '/send' || /^\/receive\/[\w-]{32}$/.test(url)) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(html);
    } else if (url === '/transfer.js') {
      res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8' }).end(js);
    } else send(res, 404);
  };
  return { handle, publisherToken };
}

async function startDemoRelay(identity, abort) {
  const { handle, publisherToken } = createDemoHandler(abort);
  const server = https.createServer({ ...identity, minVersion: 'TLSv1.2' }, handle);
  server.headersTimeout = 5_000;
  server.requestTimeout = 35_000;
  await listenDirect(server, '127.0.0.1', 0, abort);
  return { origin: `https://127.0.0.1:${server.address().port}`, publisherToken };
}

module.exports = { createDemoHandler, startDemoRelay };
