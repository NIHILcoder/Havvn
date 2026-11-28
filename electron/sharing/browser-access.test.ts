import 'reflect-metadata';
import { randomBytes, webcrypto } from 'node:crypto';
import { once } from 'node:events';
import fs from 'node:fs/promises';
import https from 'node:https';
import type { Duplex } from 'node:stream';
import os from 'node:os';
import path from 'node:path';
import { SubjectAlternativeNameExtension, X509CertificateGenerator } from '@peculiar/x509';
import { expect, it, vi } from 'vitest';
import { connect, wire } from 'turn-server';
import { BrowserAccess, TRACKER_ADDRESS_LIMIT } from './browser-access';
import { startBrowserTurn } from './browser-turn';
import type { DirectIdentity } from './direct-certificate';
import { RoomGuestAccess } from './room-guest-access';

const ports = vi.hoisted(() => ({ https: 0 }));
vi.mock('./direct-listener', async original => {
  const mod = await original<typeof import('./direct-listener')>();
  return {
    ...mod,
    listenDirect: async (server: Parameters<typeof mod.listenDirect>[0], hostname: string, port: number, signal: AbortSignal) => {
      const close = await mod.listenDirect(server, port === 8443 ? '127.0.0.1' : hostname, 0, signal);
      const address = server.address();
      if (port === 8443 && address && typeof address !== 'string') ports.https = address.port;
      return close;
    },
  };
});

async function identity(): Promise<DirectIdentity> {
  const crypto = webcrypto as unknown as Crypto;
  const keys = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']) as CryptoKeyPair;
  const cert = (await X509CertificateGenerator.createSelfSigned({
    name: 'CN=Havvn test', serialNumber: '01', keys, signingAlgorithm: { name: 'ECDSA', hash: 'SHA-256' },
    notBefore: new Date(Date.now() - 60_000), notAfter: new Date(Date.now() + 3 * 3600_000),
    extensions: [new SubjectAlternativeNameExtension([{ type: 'ip', value: '127.0.0.1' }])],
  }, crypto)).toString('pem');
  const key = '-----BEGIN PRIVATE KEY-----\n' + Buffer.from(await crypto.subtle.exportKey('pkcs8', keys.privateKey)).toString('base64')
    + '\n-----END PRIVATE KEY-----\n';
  return { key, cert };
}

async function writeAssets(folder: string): Promise<void> {
  for (const filename of ['room.html', 'share.html', 'watch.html', 'guest.js', 'styles.css', 'webtorrent.js', 'sw.js', 'rendezvous.js', 'room-guest.html', 'guest-access.js', 'guest-access.css', 'guest-mark.svg', 'guest-wordmark.svg']) {
    await fs.writeFile(path.join(folder, filename), filename);
  }
}

it('serves all receiver pages over HTTPS and keeps unauthorized filesystem paths inaccessible', async () => {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'havvn-browser-assets-'));
  const tls = await identity();
  const guests = new RoomGuestAccess(async () => null, async () => { throw Error('Unavailable'); }, async () => {});
  const access = new BrowserAccess(async () => tls, folder, guests);
  try {
    await writeAssets(folder);
    const result = await access.configure({ mode: 'internet', address: '8.8.8.8', localPort: 8443, acceptTerms: true });
    expect(result.origin).toBe('https://8.8.8.8');
    expect(access.tracker).toMatch(/^wss:\/\/8\.8\.8\.8\/_announce\//);
    const socket = new WebSocket(access.announceTracker);
    await new Promise<void>((resolve, reject) => {
      socket.addEventListener('open', () => resolve(), { once: true });
      socket.addEventListener('error', () => reject(Error('Could not open loopback tracker')), { once: true });
    });
    socket.close();
    async function request(resource: string) {
      const req = https.get('https://127.0.0.1:' + ports.https + resource, { ca: tls.cert });
      const [res] = await once(req, 'response');
      const chunks = [];
      for await (const part of res) chunks.push(part);
      return { status: res.statusCode, body: Buffer.concat(chunks).toString(), headers: res.headers };
    }
    for (const page of ['room', 'share', 'watch', 'room-guest']) expect(await request('/' + page + '/')).toMatchObject({ status: 200, body: page + '.html' });
    expect(await request('/room-guest/')).toMatchObject({ headers: {
      'content-security-policy': expect.stringContaining("default-src 'none'; script-src 'self';"), 'cache-control': 'no-store',
    } });
    expect(await request('/room-guest/guest-mark.svg')).toMatchObject({ status: 200, headers: { 'content-type': 'image/svg+xml' } });
    expect((await request('/room-guest/api/snapshot')).status).toBe(404);
    expect(await request('/room/../../package.json')).toMatchObject({ status: 404, body: '' });
    expect(await request('/relay-check')).toMatchObject({ status: 404, body: '' });
    const publicTrackerPath = new URL(access.tracker).pathname;
    const opened: Duplex[] = [];
    const connectPublic = () => new Promise<number>((resolve, reject) => {
      const req = https.get('https://127.0.0.1:' + ports.https + publicTrackerPath, {
        ca: tls.cert, agent: false, headers: { Connection: 'Upgrade', Upgrade: 'websocket',
          'Sec-WebSocket-Version': '13', 'Sec-WebSocket-Key': randomBytes(16).toString('base64') },
      });
      req.once('error', reject);
      req.once('upgrade', (res, upgraded) => { opened.push(upgraded); resolve(res.statusCode ?? 0); });
      req.once('response', res => { res.resume(); resolve(res.statusCode ?? 0); });
    });
    try {
      for (let slot = 0; slot < TRACKER_ADDRESS_LIMIT; slot++) expect(await connectPublic()).toBe(101);
      expect(await connectPublic()).toBe(503);
      expect(await request('/room-guest/')).toMatchObject({ status: 200 });
      const closed = once(opened[0]!, 'close');
      opened[0]!.destroy();
      await closed;
      await expect.poll(connectPublic).toBe(101);
    } finally { for (const openedSocket of opened) openedSocket.destroy(); }
  } finally {
    access.stop();
    await fs.rm(folder, { recursive: true, force: true });
  }
});

it('stops dependent shares when the browser certificate expires', async () => {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'havvn-browser-expiry-'));
  const onStop = vi.fn();
  const issue = vi.fn(identity).mockRejectedValueOnce(Error('DIRECT_CERT'));
  const access = new BrowserAccess(issue, folder, undefined, onStop);
  const request = { mode: 'internet', address: '8.8.8.8', localPort: 8443, acceptTerms: true } as const;
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  try {
    await writeAssets(folder);
    await expect(access.configure(request)).rejects.toThrow('DIRECT_CERT');
    expect(onStop).not.toHaveBeenCalled();
    await access.configure(request);
    expect(access.status().hosting).toBe(true);
    expect(onStop).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(3 * 3600_000);
    expect(access.status()).toMatchObject({ hosting: false, origin: null });
    expect(onStop).toHaveBeenCalledOnce();
  } finally {
    if (access.status().hosting) access.stop();
    vi.useRealTimers();
    await fs.rm(folder, { recursive: true, force: true });
  }
});

it('authenticates a TURN allocation with a temporary Havvn credential', async () => {
  const controller = new AbortController();
  const relay = await startBrowserTurn('8.8.8.8', '127.0.0.1', await identity(), controller.signal);
  const credentials = relay.credentials(true);
  const client = connect(credentials.urls, { username: credentials.username, password: credentials.credential, autoRefresh: false });
  try {
    const relayAddress = await new Promise<{ ip: string; port: number }>((resolve, reject) => {
      client.on('error', reject);
      client.on('allocate:error', (_message, error) => reject(error ?? Error('TURN allocation rejected')));
      client.on('allocate:success', message => resolve(message.getAttribute(wire.ATTR.XOR_RELAYED_ADDRESS)));
      client.allocate();
    });
    expect(relayAddress.ip).toBe('8.8.8.8');
    expect(relayAddress.port).toBeGreaterThanOrEqual(49160);
    expect(relayAddress.port).toBeLessThanOrEqual(49223);
  } finally { client.close(); controller.abort(); }
});
