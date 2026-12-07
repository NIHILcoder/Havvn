/**
 * WebTorrent playback for a guest. Non-E2E, browser-native containers only.
 * Together-sync is applied by the UI against GuestRoom.sendSync / onSync.
 */

import { PUBLIC_STUN_SERVERS } from '../shared/room-guest-url';

export interface WatchHandle {
  fileId: string;
  destroy(): void;
}

export interface WtFile {
  name: string;
  length?: number;
  renderTo?(el: HTMLMediaElement, opts?: { autoplay?: boolean; controls?: boolean }): void;
  streamTo?(el: HTMLMediaElement): void;
  blob?(): Promise<Blob>;
  getBlob?(cb: (err: Error | null, blob: Blob) => void): void;
  getBlobURL?(cb: (err: Error | null, url: string) => void): void;
}

export interface WtTorrent {
  files?: WtFile[];
  done?: boolean;
  infoHash?: string;
  progress?: number;
  on(event: 'error' | 'download' | 'metadata' | 'done', listener: (error?: Error) => void): void;
}

interface WtClient {
  add(magnet: string, opts: unknown, cb: (t: WtTorrent) => void): WtTorrent;
  on(event: 'error', listener: (error?: Error) => void): void;
  remove(t: WtTorrent): void;
  destroy(): void;
  createServer?(opts: { controller: ServiceWorkerRegistration }): void;
}

declare const WebTorrent: { new (opts?: unknown): WtClient; WEBRTC_SUPPORT?: boolean } | undefined;

export function webtorrentOk(): boolean {
  return typeof WebTorrent !== 'undefined' && WebTorrent.WEBRTC_SUPPORT !== false;
}

export function createGuestFileClient(iceServers: RTCIceServer[]) {
  if (!webtorrentOk() || typeof WebTorrent === 'undefined') throw new Error('no-wt');
  return new WebTorrent({ dht: false, lsd: false, webSeeds: false, tracker: { rtcConfig: { iceServers } } });
}

export function playMagnet(
  magnetURI: string,
  fileId: string,
  fileName: string,
  media: HTMLMediaElement,
  trackers: string[],
  iceServers: RTCIceServer[] = [...PUBLIC_STUN_SERVERS],
  onError: () => void = () => {},
): WatchHandle {
  const client = createGuestFileClient(iceServers);
  let torrent: WtTorrent | null = null;
  let destroyed = false;
  let blobUrl: string | undefined;
  const failed = () => { if (!destroyed) onError(); };
  client.on?.('error', failed);
  client.add(magnetURI, { announce: trackers }, (t) => {
    if (destroyed) return;
    torrent = t;
    const files = t.files || [];
    const file = files.find((f) => f.name === fileName) || files[0];
    if (!file) { failed(); return; }
    if (typeof file.renderTo === 'function') {
      file.renderTo(media, { autoplay: false, controls: true });
    } else {
      const applyBlob = (err: Error | null, url: string) => {
        if (err || !url) { failed(); return; }
        if (destroyed) { URL.revokeObjectURL(url); return; }
        blobUrl = url;
        media.src = url;
      };
      void (async () => {
        if (file.streamTo && client.createServer && 'serviceWorker' in navigator) {
          try {
            const controller = await navigator.serviceWorker.register('./sw.js');
            const ready = await navigator.serviceWorker.ready;
            if (destroyed) return;
            if (controller.scope !== ready.scope) throw Error('Unexpected player scope');
            client.createServer({ controller: ready });
            file.streamTo(media);
            return;
          } catch { /* use a downloaded blob if workers are unavailable */ }
        }
        if (destroyed) return;
        if (file.blob) {
          try { applyBlob(null, URL.createObjectURL(await file.blob())); } catch { failed(); }
        } else if (file.getBlobURL) file.getBlobURL(applyBlob);
        else failed();
      })();
    }
  })?.on?.('error', failed);
  return {
    fileId,
    destroy() {
      if (destroyed) return;
      destroyed = true;
      try { if (torrent) client.remove(torrent); } catch { /* ignore */ }
      try { client.destroy(); } catch { /* ignore */ }
      if (blobUrl) URL.revokeObjectURL(blobUrl);
    },
  };
}
