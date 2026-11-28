import fs from 'node:fs/promises';
import http, { type RequestListener } from 'node:http';
import https from 'node:https';
import { isIP, Socket } from 'node:net';
import path from 'node:path';
import { randomBytes, X509Certificate } from 'node:crypto';
import type { BrowserAccessRequest, BrowserAccessStatus } from '../../shared/direct-share';
import { DIRECT_CONNECTION_LIMIT, listenDirect } from './direct-listener';
import type { DirectIdentity } from './direct-certificate';
import { BrowserFileRelay, publishRelayedFile } from './browser-file-relay';
import { directInterfaces, publicShareAddress } from './share-address';
import { parseBrowserTurn } from '../../shared/room-guest-url';
import { startBrowserTurn, TURN_PORT } from './browser-turn';
import { ROOM_GUEST_PREFIX } from '../../shared/room-guest-access';
import type { RoomGuestAccess } from './room-guest-access';

export type IssueBrowserIdentity = (address: string, host: string, port: number, signal: AbortSignal) => Promise<DirectIdentity>;

const PUBLIC_TRACKER_LIMIT = DIRECT_CONNECTION_LIMIT / 2;
export const TRACKER_ADDRESS_LIMIT = 8;
const PUBLIC_TRACKER_IDLE_TIMEOUT = 120_000;

const receivers: Readonly<Record<string, [string, string]>> = {
  '/room/': ['room.html', 'text/html; charset=utf-8'],
  '/room/guest.js': ['guest.js', 'text/javascript; charset=utf-8'],
  '/room/styles.css': ['styles.css', 'text/css; charset=utf-8'],
  '/room/webtorrent.js': ['webtorrent.js', 'text/javascript; charset=utf-8'],
  '/room/sw.js': ['sw.js', 'text/javascript; charset=utf-8'],
  '/share/': ['share.html', 'text/html; charset=utf-8'],
  '/share/webtorrent.js': ['webtorrent.js', 'text/javascript; charset=utf-8'],
  '/share/sw.js': ['sw.js', 'text/javascript; charset=utf-8'],
  '/share/rendezvous.js': ['rendezvous.js', 'text/javascript; charset=utf-8'],
  '/watch/': ['watch.html', 'text/html; charset=utf-8'],
  '/watch/rendezvous.js': ['rendezvous.js', 'text/javascript; charset=utf-8'],
};
const guestReceiver: typeof receivers = {
  [ROOM_GUEST_PREFIX]: ['room-guest.html', 'text/html; charset=utf-8'],
  [ROOM_GUEST_PREFIX + 'guest-access.js']: ['guest-access.js', 'text/javascript; charset=utf-8'],
  [ROOM_GUEST_PREFIX + 'guest-access.css']: ['guest-access.css', 'text/css; charset=utf-8'],
  [ROOM_GUEST_PREFIX + 'guest-mark.svg']: ['guest-mark.svg', 'image/svg+xml'],
  [ROOM_GUEST_PREFIX + 'guest-wordmark.svg']: ['guest-wordmark.svg', 'image/svg+xml'],
};

export function parseRelayInvite(value: unknown): { origin: string; secret: string } {
  if (typeof value !== 'string' || value.length > 192) throw Error('DIRECT_RELAY');
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.pathname !== '/' || url.port || url.search || url.username || url.password
      || !publicShareAddress(url.hostname.replace(/^\[|\]$/g, '')) || !/^#[a-zA-Z0-9_-]{32}$/.test(url.hash)) throw Error();
    return { origin: url.origin, secret: url.hash.slice(1) };
  } catch { throw Error('DIRECT_RELAY'); }
}

export class BrowserAccess {
  private listener?: AbortController;
  private directOrigin?: string;
  private mode?: { origin: string; tracker: string; secret?: string };
  private directTracker?: string;
  private localTracker?: string;
  private turn?: Awaited<ReturnType<typeof startBrowserTurn>>;
  private turnStart?: Promise<void>;
  private tlsConfig?: { address: string; host: string; identity: DirectIdentity };
  private relayInvite: string | null = null;
  private relay = new BrowserFileRelay();
  private generation = 0;
  private readonly published = new Map<string, RequestListener>();
  private readonly assets = new Map<string, Buffer>();

  constructor(private readonly issue: IssueBrowserIdentity, private readonly assetRoot: string,
    private readonly roomGuests?: RoomGuestAccess, private readonly onStop?: () => void) {}

  status(): BrowserAccessStatus {
    return { origin: this.mode?.origin ?? null, relayInvite: this.relayInvite, hosting: !!this.directOrigin, voiceRelay: !!this.turn };
  }
  get origin(): string { if (!this.mode) throw Error('DIRECT_ACCESS'); return this.mode.origin; }
  get tracker(): string { if (!this.mode) throw Error('DIRECT_ACCESS'); return this.mode.tracker; }
  get announceTracker(): string { return this.mode?.secret ? this.tracker : this.localTracker ?? this.tracker; }
  get usingRelay(): boolean { return !!this.mode?.secret; }
  get guestOrigin(): string {
    if (!this.directOrigin) throw Error(this.usingRelay ? 'ROOM_GUEST_DIRECT' : 'DIRECT_ACCESS');
    return this.directOrigin;
  }

  async configure(input: BrowserAccessRequest, signal?: AbortSignal): Promise<BrowserAccessStatus> {
    signal?.throwIfAborted();
    if (!input || !['internet', 'relay'].includes(input.mode)) throw Error('DIRECT_ADDRESS');
    if (input.mode === 'relay') {
      const peer = parseRelayInvite(input.relayUrl);
      if (peer.origin === this.directOrigin) throw Error('DIRECT_RELAY');
      if (this.listener || (this.mode && this.mode.origin !== peer.origin)) throw Error('DIRECT_BUSY');
      const generation = this.generation;
      const res = await this.checkPeer(peer, signal);
      signal?.throwIfAborted();
      if (this.listener || this.generation !== generation) throw Error('DIRECT_ACCESS');
      const trackerPath = res.headers.get('x-havvn-tracker');
      if (res.status !== 204 || !trackerPath || !/^\/_announce\/[\w-]{32}$/.test(trackerPath)) throw Error('DIRECT_RELAY');
      this.mode = { ...peer, tracker: peer.origin.replace('https:', 'wss:') + trackerPath };
      return this.status();
    }
    if (input.acceptTerms !== true || !publicShareAddress(input.address) || ![443, 8443].includes(input.localPort)) throw Error('DIRECT_ADDRESS');
    const origin = 'https://' + (isIP(input.address) === 6 ? '[' + input.address + ']' : input.address);
    const normalizedOrigin = new URL(origin).origin;
    if (this.mode && this.mode.origin !== normalizedOrigin) throw Error('DIRECT_BUSY');
    if (this.directOrigin === normalizedOrigin && this.directTracker) {
      this.mode = { origin: normalizedOrigin, tracker: normalizedOrigin.replace('https:', 'wss:') + this.directTracker };
      return this.status();
    }
    if (this.listener) throw Error('DIRECT_BUSY');
    const controller = new AbortController();
    const stopOnAbort = () => controller.abort(signal?.reason);
    signal?.addEventListener('abort', stopOnAbort, { once: true });
    this.listener = controller;
    const deadline = setTimeout(() => controller.abort(Error('DIRECT_TIMEOUT')), 120_000);
    const active = controller.signal;
    const host = isIP(input.address) === 6 || directInterfaces().some(n => n.address === input.address) ? input.address : '0.0.0.0';
    try {
      for (const [filename] of Object.values(this.roomGuests ? { ...receivers, ...guestReceiver } : receivers)) {
        if (!this.assets.has(filename)) this.assets.set(filename, await fs.readFile(path.join(this.assetRoot, filename)));
      }
      active.throwIfAborted();
      const identity = await this.issue(input.address, host, input.localPort, active);
      active.throwIfAborted();
      const server = https.createServer({ ...identity, minVersion: 'TLSv1.2', handshakeTimeout: 5000 }, this.handle);
      server.headersTimeout = 15_000;
      server.requestTimeout = 0; // relayed uploads may take longer than the HTTP default
      server.setTimeout(60_000, socket => socket.destroy());
      const trackerPath = '/_announce/' + randomBytes(24).toString('base64url');
      const { default: TrackerServer } = await import('bittorrent-tracker/server');
      const tracker = new TrackerServer({
        http: false, udp: false, stats: false, ws: { noServer: true, maxPayload: 96 * 1024 },
        interval: 30_000, peersCacheLength: 64,
        filter: (hash, _params, done) => {
          if (Object.hasOwn(tracker.torrents, hash)) { done(); return; }
          for (const [id, swarm] of Object.entries(tracker.torrents)) {
            if (swarm.complete + swarm.incomplete === 0) delete tracker.torrents[id];
          }
          done(Object.keys(tracker.torrents).length < 128 ? undefined : new Error('Tracker capacity reached'));
        },
      });
      tracker.on('error', () => {});
      const trackerConnectionsByAddress = new Map<string, number>();
      let publicTrackerConnections = 0;
      const attachTracker = (listener: http.Server | https.Server, isPublic = false) => listener.on('upgrade', (req, socket, head) => {
        if (req.url !== trackerPath || active.aborted || !(socket instanceof Socket)) { socket.destroy(); return; }
        if (isPublic) {
          const address = socket.remoteAddress;
          if (!address) { socket.destroy(); return; }
          const count = trackerConnectionsByAddress.get(address) ?? 0;
          if (publicTrackerConnections >= PUBLIC_TRACKER_LIMIT || count >= TRACKER_ADDRESS_LIMIT) {
            socket.end('HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
            return;
          }
          publicTrackerConnections++;
          trackerConnectionsByAddress.set(address, count + 1);
          socket.once('close', () => {
            publicTrackerConnections--;
            const remaining = (trackerConnectionsByAddress.get(address) ?? 1) - 1;
            if (remaining) trackerConnectionsByAddress.set(address, remaining);
            else trackerConnectionsByAddress.delete(address);
          });
        }
        socket.setTimeout(isPublic ? PUBLIC_TRACKER_IDLE_TIMEOUT : 0);
        tracker.ws.handleUpgrade(req, socket, head, ws => tracker.ws.emit('connection', ws, req));
      });
      attachTracker(server, true);
      const local = http.createServer((_req, res) => res.writeHead(404).end());
      attachTracker(local);
      active.addEventListener('abort', () => tracker.close(), { once: true });
      await listenDirect(local, '127.0.0.1', 0, active);
      const localAddress = local.address();
      if (!localAddress || typeof localAddress === 'string') throw Error('DIRECT_PORT');
      await listenDirect(server, host, input.localPort, active);
      active.throwIfAborted();
      this.directOrigin = normalizedOrigin;
      this.tlsConfig = { address: input.address, host, identity };
      this.directTracker = trackerPath;
      this.localTracker = 'ws://127.0.0.1:' + localAddress.port + trackerPath;
      this.mode = { origin: normalizedOrigin, tracker: normalizedOrigin.replace('https:', 'wss:') + trackerPath };
      const validUntil = Date.parse(new X509Certificate(identity.cert).validTo);
      const expiry = setTimeout(() => this.stop(), Math.max(0, validUntil - Date.now() - 60_000));
      const sweep = setInterval(() => this.relay.sweep(), 30_000);
      active.addEventListener('abort', () => { clearTimeout(expiry); clearInterval(sweep); }, { once: true });
      return this.status();
    } catch (error) {
      if (this.listener === controller) this.reset();
      throw error;
    } finally {
      clearTimeout(deadline);
      signal?.removeEventListener('abort', stopOnAbort);
    }
  }

  enableRelay(): string {
    if (!this.directOrigin) throw Error('DIRECT_ACCESS');
    this.relayInvite = this.directOrigin + '/#' + this.relay.enable();
    return this.relayInvite;
  }

  disableRelay(): void { this.relayInvite = null; this.relay.disable(); }

  async setVoiceRelay(enabled: boolean): Promise<BrowserAccessStatus> {
    if (!enabled) {
      await this.turnStart?.catch(() => {});
      this.turn?.close();
      this.turn = undefined;
      return this.status();
    }
    if (!this.turn) {
      const { listener, tlsConfig } = this;
      if (!listener || !tlsConfig) throw Error('DIRECT_ACCESS');
      const { address, host, identity } = tlsConfig;
      this.turnStart ??= startBrowserTurn(address, host, identity, listener.signal).then(turn => {
        if (listener.signal.aborted) { turn.close(); return; }
        this.turn = turn;
      }).finally(() => { this.turnStart = undefined; });
      await this.turnStart;
    }
    return this.status();
  }

  private async checkPeer(peer: { origin: string; secret: string }, signal?: AbortSignal) {
    const deadline = AbortSignal.timeout(10_000);
    return fetch(peer.origin + '/relay-check', { headers: { Authorization: 'Bearer ' + peer.secret }, redirect: 'error',
      signal: signal ? AbortSignal.any([signal, deadline]) : deadline }).catch(() => { throw Error('DIRECT_RELAY'); });
  }

  async roomTurn() {
    const mode = this.mode;
    if (!mode) throw Error('DIRECT_ACCESS');
    if (!mode.secret) return { desktop: this.turn?.credentials(true), guest: this.turn?.credentials() };
    const response = await this.checkPeer({ origin: mode.origin, secret: mode.secret });
    if (response.status !== 204 || this.mode !== mode) throw Error('DIRECT_RELAY');
    const turn = parseBrowserTurn(response.headers.get('x-havvn-turn'));
    const desktop = parseBrowserTurn(response.headers.get('x-havvn-turn-owner'));
    const expected = mode.origin.replace('https:', 'turns:') + ':' + TURN_PORT + '?transport=tcp';
    if (turn?.urls !== expected || desktop?.urls !== expected) return {};
    return { desktop, guest: turn };
  }

  async mountFile(route: string, handler: RequestListener, localSource: () => Promise<string>, signal: AbortSignal, media = false): Promise<{ url: string; expiresAt?: number }> {
    signal.throwIfAborted();
    const mode = this.mode;
    if (!mode) throw Error('DIRECT_ACCESS');
    if (mode.secret) return publishRelayedFile(mode.origin, mode.secret, await localSource(), signal, media);
    this.published.set(route, handler);
    signal.addEventListener('abort', () => this.published.delete(route), { once: true });
    return { url: mode.origin + route };
  }

  stop(): void {
    this.reset();
    this.onStop?.();
  }

  private reset(): void {
    this.generation++;
    this.roomGuests?.stop();
    this.listener?.abort();
    this.listener = undefined;
    this.disableRelay();
    this.published.clear();
    this.directOrigin = this.mode = undefined;
    this.directTracker = undefined;
    this.localTracker = undefined;
    this.tlsConfig = undefined;
    this.turn = undefined;
  }

  readonly handle: RequestListener = (req, res) => {
    if (req.url === '/relay-check') {
      const secret = this.relayInvite?.split('#')[1];
      if (req.method === 'GET' && secret && this.directTracker && req.headers.authorization === 'Bearer ' + secret) {
        const turn = this.turn?.credentials();
        const owner = this.turn?.credentials();
        res.writeHead(204, { 'x-havvn-tracker': this.directTracker, 'cache-control': 'no-store',
          ...(turn && owner ? { 'x-havvn-turn': encodeURIComponent(JSON.stringify(turn)),
            'x-havvn-turn-owner': encodeURIComponent(JSON.stringify(owner)) } : {}) }).end();
      }
      else res.writeHead(404).end();
      return;
    }
    if (this.relay.handle(req, res)) return;
    if (this.roomGuests?.handle(req, res)) return;
    const file = req.url && this.published.get(req.url);
    if (file) { file(req, res); return; }
    const pathname = req.url?.split('?')[0] ?? '';
    const guestPage = Object.hasOwn(guestReceiver, pathname);
    const asset = guestPage ? guestReceiver[pathname] : Object.hasOwn(receivers, pathname) ? receivers[pathname] : undefined;
    const body = asset && this.assets.get(asset[0]);
    if (!asset || !body || (req.method !== 'GET' && req.method !== 'HEAD')) { res.writeHead(404).end(); return; }
    res.writeHead(200, {
      'content-type': asset[1], 'content-length': body.length,
      'cache-control': guestPage ? 'no-store' : 'no-cache', 'referrer-policy': 'no-referrer',
      'x-content-type-options': 'nosniff', 'x-frame-options': 'DENY',
      'content-security-policy': guestPage
        ? "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; font-src data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"
        : "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; connect-src 'self' wss: https:; img-src 'self' blob: data:; media-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'",
    });
    res.end(req.method === 'HEAD' ? undefined : body);
  };
}
