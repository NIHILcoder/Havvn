import http from 'node:http';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { pipeline } from 'node:stream/promises';
import { DIRECT_SHARE_TTL } from '../../shared/direct-share';
import type { BrowserAccess } from './browser-access';
import { listenDirect } from './direct-listener';

/** Transcode only the media explicitly chosen in Havvn. The relay carries the
 * fragmented MP4 through the same bounded stream protocol as file downloads. */
export async function watchThroughRelay(access: BrowserAccess, diskPath: string, ffmpeg: string, signal: AbortSignal) {
  const route = '/media/' + randomBytes(24).toString('base64url');
  let viewers = 0;
  const handler: http.RequestListener = (req, res) => {
    if (signal.aborted || req.url !== route) { res.writeHead(404).end(); return; }
    if (req.method !== 'HEAD' && req.method !== 'GET') { res.writeHead(405).end(); return; }
    const headers = { 'Content-Type': 'video/mp4', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };
    if (req.method === 'HEAD') { res.writeHead(200, headers).end(); return; }
    if (viewers >= 2) { res.writeHead(429).end(); return; }
    viewers++;
    const child = spawn(ffmpeg, [
      '-nostdin', '-loglevel', 'error', '-protocol_whitelist', 'file,pipe', '-i', diskPath,
      '-vf', 'scale=-2:720', '-c:v', 'libx264', '-preset', 'veryfast', '-profile:v', 'main',
      '-level', '4.0', '-crf', '23', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '160k', '-ac', '2',
      '-movflags', 'frag_keyframe+empty_moov+default_base_moof', '-f', 'mp4', 'pipe:1',
    ], { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'], signal });
    child.on('error', () => {
      if (!res.headersSent) res.writeHead(502).end();
      else res.destroy();
    });
    child.once('close', () => { viewers--; });
    res.once('close', () => { if (child.exitCode === null) child.kill(); });
    child.once('spawn', () => {
      res.writeHead(200, headers);
      void pipeline(child.stdout, res).catch(() => {});
    });
  };
  const localSource = async () => {
    const local = http.createServer(handler);
    await listenDirect(local, '127.0.0.1', 0, signal);
    const address = local.address();
    if (!address || typeof address === 'string') throw Error('DIRECT_RELAY');
    return 'http://127.0.0.1:' + address.port + route;
  };
  const link = await access.mountFile(route, handler, localSource, signal, true);
  const resource = new URL(link.url);
  const url = new URL('/watch/', resource.origin);
  url.searchParams.set('media', resource.pathname);
  return { url: url.toString(), expiresAt: link.expiresAt ?? Date.now() + DIRECT_SHARE_TTL };
}
