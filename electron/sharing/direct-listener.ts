import type { Server, Socket } from 'node:net';

export const DIRECT_CONNECTION_LIMIT = 32;

/** Abort also closes sockets that have not finished their TLS handshake. */
export async function listenDirect(server: Server, host: string, port: number, signal: AbortSignal) {
  signal.throwIfAborted();
  const sockets = new Set<Socket>();
  server.maxConnections = DIRECT_CONNECTION_LIMIT;
  server.on('connection', socket => {
    sockets.add(socket);
    socket.once('close', () => sockets.delete(socket));
  });
  const close = () => {
    server.close();
    for (const socket of sockets) socket.destroy();
    signal.removeEventListener('abort', close);
  };
  try {
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen({ host, port, ipv6Only: host.includes(':') }, () => {
        server.off('error', reject);
        resolve();
      });
    });
    signal.throwIfAborted();
    signal.addEventListener('abort', close, { once: true });
    return close;
  } catch (error) {
    close();
    throw error;
  }
}
