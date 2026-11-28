import { randomBytes } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { pipeline } from 'node:stream/promises';
import { DIRECT_SHARE_TTL } from '../../shared/direct-share';

const prefix = '/_havvn/';
const token = () => randomBytes(24).toString('base64url');
const safePath = /^[a-zA-Z0-9_-]{32}$/;
type TransferRequest = { id: string; method: 'GET' | 'HEAD'; range?: string; ifRange?: string };
type Pending = { request: TransferRequest; response: ServerResponse; dispatched: boolean };
type Publication = { key: string; expiresAt: number; lastSeen: number; media: boolean; poll?: ServerResponse; pending: Map<string, Pending> };
const forwarded = ['content-length', 'content-range', 'accept-ranges', 'content-disposition', 'etag'] as const;

function sendJson(res: ServerResponse, value: unknown) {
  res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }).end(JSON.stringify(value));
}

/** Only an invited publisher can register a file. No address, path or arbitrary
 * outbound request is accepted from the public download URL. */
export class BrowserFileRelay {
  private readonly jobs = new Map<string, Publication>();
  private invite = '';
  enable(): string { return this.invite ||= token(); }
  disable(): void {
    this.invite = '';
    for (const id of this.jobs.keys()) this.remove(id);
  }
  private remove(id: string): void {
    const job = this.jobs.get(id);
    if (!job) return;
    this.jobs.delete(id);
    job.poll?.writeHead(410).end();
    for (const { response } of job.pending.values()) {
      if (response.headersSent) response.destroy();
      else response.writeHead(410).end();
    }
  }
  sweep(): void {
    const now = Date.now();
    for (const [id, job] of this.jobs) if (now >= job.expiresAt || now - job.lastSeen > 65_000) this.remove(id);
  }
  private dispatch(job: Publication, pending: Pending) {
    if (!job.poll) return;
    pending.dispatched = true;
    const poll = job.poll;
    job.poll = undefined;
    sendJson(poll, pending.request);
  }

  handle(req: IncomingMessage, res: ServerResponse): boolean {
    if (!req.url?.startsWith(prefix)) return false;
    const [route, id, transferId, extra] = req.url.slice(prefix.length).split('/');
    const authorization = req.headers.authorization;
    this.sweep();
    if (route === 'publish' && !id && req.method === 'POST' && this.invite && authorization === 'Bearer ' + this.invite) {
      if (this.jobs.size >= 12) { res.writeHead(429).end(); return true; }
      const id = token(), key = token(), expiresAt = Date.now() + DIRECT_SHARE_TTL;
      this.jobs.set(id, { key, expiresAt, lastSeen: Date.now(), media: req.headers['x-havvn-kind'] === 'video', pending: new Map() });
      sendJson(res, { id, key, expiresAt }); return true;
    }
    const job = id && safePath.test(id) ? this.jobs.get(id) : undefined;
    if (!job || extra !== undefined) { res.writeHead(404).end(); return true; }
    if (route === 'file' && transferId === undefined && (req.method === 'GET' || req.method === 'HEAD')) {
      if (job.pending.size >= 8) { res.writeHead(429).end(); return true; }
      const tx = token();
      const ifRange = req.headers['if-range'];
      const request: TransferRequest = { id: tx, method: req.method, range: req.headers.range,
        ifRange: typeof ifRange === 'string' ? ifRange : undefined };
      const pending = { request, response: res, dispatched: false };
      job.pending.set(tx, pending);
      const timeout = setTimeout(() => {
        if (!res.headersSent) res.writeHead(504).end();
      }, 25_000);
      res.once('close', () => { clearTimeout(timeout); job.pending.delete(tx); });
      this.dispatch(job, pending);
      return true;
    }
    if (authorization !== 'Bearer ' + job.key) { res.writeHead(404).end(); return true; }
    job.lastSeen = Date.now();
    if (route === 'next' && transferId === undefined && req.method === 'GET') {
      if (job.poll) { res.writeHead(409).end(); return true; }
      job.poll = res;
      const timeout = setTimeout(() => res.writeHead(204).end(), 15_000);
      res.once('close', () => { clearTimeout(timeout); if (job.poll === res) job.poll = undefined; });
      const pending = [...job.pending.values()].find(item => !item.dispatched);
      if (pending) this.dispatch(job, pending);
    } else if (route === 'deliver' && transferId && req.method === 'POST') {
      const pending = job.pending.get(transferId);
      if (!pending?.dispatched || pending.response.headersSent) { res.writeHead(404).end(); return true; }
      const dest = pending.response;
      const headers: Record<string, string> = {
        'content-type': 'application/octet-stream',
        'content-disposition': 'attachment',
        'x-content-type-options': 'nosniff',
        'referrer-policy': 'no-referrer',
        'cache-control': 'private, no-store',
      };
      if (job.media) {
        headers['content-type'] = 'video/mp4';
        delete headers['content-disposition'];
      }
      for (const name of forwarded) {
        const value = req.headers['x-havvn-' + name];
        if (typeof value !== 'string') continue;
        if (name === 'content-disposition' && !value.startsWith('attachment;')) continue;
        if (name === 'content-length' && !/^\d{1,16}$/.test(value)) continue;
        headers[name] = value;
      }
      const status = Number(req.headers['x-havvn-status']);
      dest.writeHead([200, 206, 404, 405, 410, 416, 429].includes(status) ? status : 502, headers);
      if (pending.request.method === 'HEAD') { dest.end(); req.resume(); res.writeHead(204).end(); }
      else void pipeline(req, dest).then(() => res.writeHead(204).end(), () => res.destroy());
    } else if (route === 'publish' && transferId === undefined && req.method === 'DELETE') {
      this.remove(id); res.writeHead(204).end();
    } else res.writeHead(404).end();
    return true;
  }
}

export async function publishRelayedFile(origin: string, invite: string, source: string, signal: AbortSignal, media = false) {
  const response = await fetch(origin + prefix + 'publish', { method: 'POST', headers: { Authorization: 'Bearer ' + invite, 'x-havvn-kind': media ? 'video' : 'file' },
    redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]) });
  if (!response.ok) throw Error('DIRECT_RELAY');
  const { id, key, expiresAt } = await response.json() as { id: string; key: string; expiresAt: number };
  if (typeof id !== 'string' || !safePath.test(id) || typeof key !== 'string' || !safePath.test(key)
    || !Number.isFinite(expiresAt) || expiresAt <= Date.now() || expiresAt > Date.now() + DIRECT_SHARE_TTL + 60_000) throw Error('DIRECT_RELAY');
  const authorization = { Authorization: 'Bearer ' + key };
  signal.addEventListener('abort', () => {
    void fetch(origin + prefix + 'publish/' + id, { method: 'DELETE', headers: authorization, redirect: 'error',
      signal: AbortSignal.timeout(5000) }).then(res => res.body?.cancel(), () => {});
  }, { once: true });
  async function deliver(request: TransferRequest): Promise<void> {
    if (!safePath.test(request.id) || (request.method !== 'GET' && request.method !== 'HEAD')) return;
    const localHeaders: Record<string, string> = {};
    if (request.range) localHeaders.Range = request.range;
    if (request.ifRange) localHeaders['If-Range'] = request.ifRange;
    const sourceResponse = await fetch(source, { method: request.method, headers: localHeaders, signal, redirect: 'error' });
    const headers: Record<string, string> = { ...authorization, 'x-havvn-status': String(sourceResponse.status) };
    for (const name of forwarded) {
      const value = sourceResponse.headers.get(name);
      if (value) headers['x-havvn-' + name] = value;
    }
    const body = sourceResponse.body;
    try {
      const receipt = await fetch(origin + prefix + 'deliver/' + id + '/' + request.id, {
        method: 'POST', headers, body, duplex: 'half', signal, redirect: 'error',
      } as RequestInit);
      await receipt.body?.cancel();
    } finally { if (body && !body.locked) await body.cancel().catch(() => {}); }
  }
  void (async () => {
    while (!signal.aborted && Date.now() < expiresAt) {
      try {
        const next = await fetch(origin + prefix + 'next/' + id, { headers: authorization, redirect: 'error',
          signal: AbortSignal.any([signal, AbortSignal.timeout(20_000)]) });
        if (next.status === 404 || next.status === 410) return;
        if (next.status === 204) continue;
        if (!next.ok) throw Error('Relay temporarily unavailable');
        void deliver(await next.json() as TransferRequest).catch(() => {});
      } catch {
        if (signal.aborted) return;
        await new Promise<void>(resolve => setTimeout(resolve, 1500));
      }
    }
  })();
  return { url: origin + prefix + 'file/' + id, expiresAt };
}
