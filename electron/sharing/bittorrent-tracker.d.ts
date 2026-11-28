/** Untyped CJS package (module.exports = Client). Declared so it can be a real
 *  ESM import — which lets vitest mock it — instead of a bare require(). */
declare module 'bittorrent-tracker' {
  const Client: any;
  export default Client;
}

declare module 'bittorrent-tracker/server' {
  import type { EventEmitter } from 'node:events';
  import type { IncomingMessage } from 'node:http';
  import type { Duplex } from 'node:stream';
  export default class TrackerServer extends EventEmitter {
    constructor(options: {
      http: false; udp: false; stats: false;
      ws: { noServer: true; maxPayload: number };
      interval: number; peersCacheLength: number;
      filter(hash: string, params: unknown, done: (error?: Error) => void): void;
    });
    torrents: Record<string, { complete: number; incomplete: number }>;
    ws: EventEmitter & { handleUpgrade(req: IncomingMessage, socket: Duplex, head: Buffer, done: (ws: EventEmitter) => void): void };
    close(): void;
  }
}
