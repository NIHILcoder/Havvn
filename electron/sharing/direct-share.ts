import http from 'node:http';
import { BlockList } from 'node:net';
import { DIRECT_SHARE_TTL, type DirectShareLink, type DirectShareRequest } from '../../shared/direct-share';
import { openDirectFile, type DirectFile } from './direct-file';
import { listenDirect } from './direct-listener';
import { BrowserAccess, parseRelayInvite, type IssueBrowserIdentity } from './browser-access';
import { lanShareInterfaces, publicShareAddress } from './share-address';
export { directInterfaces, lanShareInterfaces, publicShareAddress } from './share-address';

/** One explicitly selected file at a time. Closing the dialog keeps the link
 * available. Revocation, timeout and app exit all abort the same session. */
export class DirectShare {
  private session?: AbortController;
  link: DirectShareLink | null = null;
  get preparing() { return !!this.session && !this.link; }
  constructor(issue: IssueBrowserIdentity, private readonly localInterfaces = lanShareInterfaces,
    private readonly browser = new BrowserAccess(issue, '')) {}

  async start(input: DirectShareRequest, choose: () => Promise<string | undefined>): Promise<DirectShareLink | null> {
    if (this.session) throw Error('DIRECT_BUSY');
    if (!input || !['internet', 'lan', 'relay', 'browser'].includes(input.mode)) throw Error('DIRECT_ADDRESS');
    let host = '127.0.0.1';
    let subnet: BlockList | undefined;
    if (input.mode === 'internet') {
      if (input.acceptTerms !== true || !publicShareAddress(input.address) || ![443, 8443].includes(input.localPort)) throw Error('DIRECT_ADDRESS');
    } else if (input.mode === 'relay') {
      parseRelayInvite(input.relayUrl);
    } else if (input.mode === 'lan') {
      const nic = this.localInterfaces().find(item => item.address === input.address);
      if (!nic?.cidr) throw Error('DIRECT_LAN');
      host = nic.address;
      subnet = new BlockList();
      subnet.addSubnet(host, Number(nic.cidr.split('/')[1]), 'ipv4');
    } else if (!this.browser.status().origin) {
      throw Error('DIRECT_ACCESS');
    }
    const controller = new AbortController();
    const signal = controller.signal;
    this.session = controller;
    let file: DirectFile | undefined;
    let timer: NodeJS.Timeout | undefined;
    signal.addEventListener('abort', () => {
      clearTimeout(timer);
      if (file) void file.close().catch(() => {});
      if (this.session === controller) { this.session = undefined; this.link = null; }
    }, { once: true });
    try {
      const selected = await choose();
      if (!selected || signal.aborted) { controller.abort(); return null; }
      try { file = await openDirectFile(selected); } catch { throw Error('DIRECT_FILE'); }
      if (signal.aborted) { await file.close(); return null; }
      const selectedFile = file;
      timer = setTimeout(() => controller.abort(Error('DIRECT_TIMEOUT')), 120_000);
      if (input.mode === 'internet' || input.mode === 'relay') await this.browser.configure(input, signal);
      signal.throwIfAborted();
      let expiresAt = Date.now() + DIRECT_SHARE_TTL;
      const handler: http.RequestListener = (req, res) => {
        if (subnet && (!req.socket.remoteAddress || !subnet.check(req.socket.remoteAddress, 'ipv4'))) { res.writeHead(403).end(); return; }
        void selectedFile.serve(req, res, expiresAt);
      };
      const localSource = async () => {
        const server = http.createServer(handler);
        server.headersTimeout = 15_000;
        server.requestTimeout = 30_000;
        server.setTimeout(60_000, socket => socket.destroy());
        await listenDirect(server, host, 0, signal);
        const endpoint = server.address();
        if (!endpoint || typeof endpoint === 'string') throw Error('DIRECT_PORT');
        return 'http://' + host + ':' + endpoint.port + selectedFile.route;
      };
      let url: string;
      if (input.mode === 'lan') url = await localSource();
      else {
        const mounted = await this.browser.mountFile(selectedFile.route, handler, localSource, signal);
        url = mounted.url;
        if (mounted.expiresAt) expiresAt = Math.min(expiresAt, mounted.expiresAt);
      }
      signal.throwIfAborted();
      clearTimeout(timer);
      timer = setTimeout(() => controller.abort(), Math.max(0, expiresAt - Date.now()));
      this.link = { name: file.name, url, mode: input.mode, expiresAt };
      return this.link;
    } catch (error) {
      const reason = signal.reason;
      controller.abort();
      if (reason?.name === 'AbortError') return null;
      throw reason ?? error;
    }
  }

  stop(): void { this.session?.abort(); }
}
