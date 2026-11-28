import { createHmac, randomBytes } from 'node:crypto';
import type { Server } from 'turn-server';
import type { BrowserTurn } from '../../shared/room-guest-url';
import type { DirectIdentity } from './direct-certificate';
import { publicShareAddress } from './share-address';

export const TURN_PORT = 5349;
const LOCAL_TURN_PORT = 5350;
const PORT_RANGE: [number, number] = [49160, 49223];

export async function startBrowserTurn(address: string, host: string, identity: DirectIdentity, signal: AbortSignal) {
  const { createServer } = await import('turn-server');
  signal.throwIfAborted();
  const secret = randomBytes(32).toString('hex');
  const options = {
    auth: { mechanism: 'long-term' as const, realm: 'Havvn', secret },
    relay: { ip: host, externalIp: address, portRange: PORT_RANGE },
    maxConnections: 48, totalQuota: 48, userQuota: 16, ipQuota: 20,
    maxPermissionsPerAllocation: 16, maxChannelsPerAllocation: 16,
    allowLoopback: false, allowPrivatePeers: false, allowMulticast: false, allowTcpRelay: false,
    idleTimeout: 90_000,
  };
  const server = createServer(options);
  server.on('beforePermission', (info, done) => done(publicShareAddress(info.peer.ip)));
  server.on('beforeChannelBind', (info, done) => done(publicShareAddress(info.peer.ip)));
  server.on('error', () => { /* Startup separately waits for the listener or rejects. */ });
  // Bound aggregate relay bandwidth, including the traffic of valid invitations.
  let budget = 8 * 1024 * 1024, last = Date.now();
  function allow(size: number): boolean {
    const now = Date.now();
    budget = Math.min(8 * 1024 * 1024, budget + (now - last) * 4096);
    last = now;
    if (size > budget) return false;
    budget -= size;
    return true;
  }
  server.on('beforeRelay', (info, done) => done(allow(info.size)));
  server.on('beforeData', (info, done) => done(allow(info.size)));
  const close = () => { signal.removeEventListener('abort', close); server.stop(); };
  signal.addEventListener('abort', close, { once: true });
  try { await listen(server, host, identity, signal); }
  catch (error) { close(); throw error; }

  const advertised = new URL('https://' + (address.includes(':') ? '[' + address + ']' : address)).hostname;
  return {
    close,
    credentials(local = false): BrowserTurn {
      const expiry = Math.floor(Date.now() / 1000) + 7200;
      const username = expiry + ':havvn-' + randomBytes(12).toString('hex');
      return { urls: local ? 'turn:127.0.0.1:' + LOCAL_TURN_PORT + '?transport=tcp' : 'turns:' + advertised + ':' + TURN_PORT + '?transport=tcp',
        username, credential: createHmac('sha1', secret).update(username).digest('base64') };
    },
  };
}

function listen(server: Server, host: string, identity: DirectIdentity, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const deadline = setTimeout(() => finish(Error('DIRECT_TURN')), 8000);
    const aborted = () => finish(Error('DIRECT_TURN'));
    const failed = (error: Error) => finish(error);
    let ready = 0;
    const listening = () => { if (++ready === 2) finish(); };
    function finish(error?: Error) {
      clearTimeout(deadline);
      signal.removeEventListener('abort', aborted);
      server.off('error', failed);
      server.off('listening', listening);
      if (error) reject(error); else resolve();
    }
    signal.addEventListener('abort', aborted, { once: true });
    server.on('error', failed);
    server.on('listening', listening);
    try {
      server.listen([
        { port: TURN_PORT, address: host, transport: 'tls', ...identity, minVersion: 'TLSv1.2' },
        { port: LOCAL_TURN_PORT, address: '127.0.0.1', transport: 'tcp' },
      ]);
    } catch (error) { finish(error as Error); }
  });
}
