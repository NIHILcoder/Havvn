import { randomBytes } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, open, stat, type FileHandle } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { roomFileStatStamp } from './room-file-storage';

// Only regular files are accepted. Keep the descriptor for the whole share so
// a rename or a replaced directory entry cannot substitute a different file.
export async function openDirectFile(filename: string, expectedStamp?: string) {
  const before = await (expectedStamp ? lstat : stat)(filename, { bigint: true });
  if (!before.isFile() || (expectedStamp && roomFileStatStamp(before) !== expectedStamp)) throw Error('DIRECT_FILE');
  const file = await open(filename, constants.O_RDONLY | (expectedStamp ? constants.O_NOFOLLOW ?? 0 : 0));
  try {
    const info = await file.stat();
    if (!info.isFile() || !Number.isSafeInteger(info.size)) throw Error('DIRECT_FILE');
    if (expectedStamp && roomFileStatStamp(await file.stat({ bigint: true })) !== expectedStamp) throw Error('DIRECT_FILE');
    return new DirectFile(file, path.basename(filename), info.size, info.mtimeMs, expectedStamp);
  } catch (error) {
    await file.close();
    throw error;
  }
}

function byteRange(header: string, size: number): [number, number] | null {
  const m = /^bytes=(\d*)-(\d*)$/i.exec(header);
  if (!m || !size || (!m[1] && !m[2])) return null;
  const first = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]));
  const last = m[1] && m[2] ? Math.min(size - 1, Number(m[2])) : size - 1;
  return Number.isSafeInteger(first) && first <= last ? [first, last] : null;
}

export class DirectFile {
  readonly route = '/f/' + randomBytes(32).toString('base64url');
  private readonly requests = new Set<AbortController>();
  private revoked = false;

  get serving(): boolean { return this.requests.size > 0; }

  constructor(private readonly handle: FileHandle, readonly name: string,
    private readonly size: number, private readonly mtimeMs: number, private readonly expectedStamp?: string) {}

  async serve(req: IncomingMessage, res: ServerResponse, expiresAt: number, route = this.route): Promise<void> {
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    if (this.revoked || Date.now() >= expiresAt || req.url !== route) {
      res.writeHead(404).end(); return;
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { Allow: 'GET, HEAD' }).end(); return;
    }
    if (this.requests.size >= 8) { res.writeHead(429).end(); return; }
    const request = new AbortController();
    this.requests.add(request);
    const abort = () => request.abort();
    res.once('close', abort);
    try {
      const unchanged = this.expectedStamp
        ? roomFileStatStamp(await this.handle.stat({ bigint: true })) === this.expectedStamp
        : await this.handle.stat().then(info => info.size === this.size && info.mtimeMs === this.mtimeMs);
      if (this.revoked || request.signal.aborted || Date.now() >= expiresAt) { res.destroy(); return; }
      if (!unchanged) {
        res.writeHead(410).end(); return;
      }
      const etag = '"' + this.route.slice(3) + '"';
      const range = !req.headers['if-range'] || req.headers['if-range'] === etag ? req.headers.range : undefined;
      const bounds = range === undefined ? undefined : byteRange(range, this.size);
      if (bounds === null) { res.writeHead(416, { 'Content-Range': 'bytes */' + this.size }).end(); return; }
      const [start, end] = bounds ?? [0, this.size - 1];
      const encoded = encodeURIComponent(this.name).replace(/['()*]/g, c => '%' + c.charCodeAt(0).toString(16));
      res.setHeader('Content-Disposition', "attachment; filename=\"download\"; filename*=UTF-8''" + encoded);
      res.setHeader('Content-Type', 'application/octet-stream');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Accept-Ranges', 'bytes');
      res.setHeader('ETag', etag);
      res.setHeader('Content-Length', end - start + 1);
      if (bounds) res.setHeader('Content-Range', 'bytes ' + start + '-' + end + '/' + this.size);
      res.statusCode = bounds ? 206 : 200;
      if (req.method === 'HEAD' || !this.size) { res.end(); return; }
      // An independent positional reader lets simultaneous downloads and
      // interrupted Range requests share the descriptor without closing it.
      const handle = this.handle;
      const chunks = async function* () {
        let offset = start;
        while (offset <= end && !request.signal.aborted) {
          const buffer = Buffer.allocUnsafe(Math.min(64 * 1024, end - offset + 1));
          const { bytesRead } = await handle.read(buffer, 0, buffer.length, offset);
          if (!bytesRead) throw Error('File changed during transfer');
          offset += bytesRead;
          yield buffer.subarray(0, bytesRead);
        }
      };
      await pipeline(chunks(), res, { signal: request.signal });
    } catch {
      if (!res.headersSent && !res.destroyed) res.writeHead(410).end();
      else res.destroy();
    } finally {
      res.off('close', abort);
      this.requests.delete(request);
    }
  }

  async close(): Promise<void> {
    this.revoked = true;
    for (const request of this.requests) request.abort();
    await this.handle.close();
  }
}
