/**
 * RemoteCastManager — main-process proxy for "Watch anywhere" (remote streaming
 * over WebRTC). Owns a hidden BrowserWindow whose preload (remote-cast-engine)
 * runs the WebRTC rendezvous + ffmpeg transcode, and hands back a public link
 * (Havvn receiver + a random session id) that plays the stream in any
 * browser, on any network.
 */

import path from 'path';
import { HiddenEngine } from './hidden-engine';
import crypto from 'crypto';
import { logger } from '../utils';
import * as db from '../db/store';
import { getTorrentManager } from '../torrent';

const log = logger.child('RemoteCast');

import { buildReceiverUrl } from '../../shared/room-guest-url';
import { customTurnToIce } from './ice-servers';
import type { BrowserAccess } from './browser-access';
import { watchThroughRelay } from './browser-watch-relay';

export class RemoteCastManager {
  // Re-publishing the same file reuses its live session.
  private active = new Map<string, string>();
  private starts = new Map<string, Promise<{ url: string; sessionId: string }>>();
  private relaySessions = new Map<string, AbortController>();
  private generation = 0;
  private engine = new HiddenEngine('rcast', path.join(__dirname, 'remote-cast-engine.js'),
    () => this.active.clear(), message => log.info('Engine', { msg: message }));

  /** Publish a file for remote viewing; returns the shareable watch link. */
  start(downloadId: string, fileIndex: number, access: BrowserAccess): Promise<{ url: string; sessionId: string }> {
    const key = `${downloadId}/${fileIndex}/${access.origin}`, existing = this.starts.get(key);
    if (existing) return existing;
    const promise = this.startOnce(downloadId, fileIndex, access).finally(() => {
      if (this.starts.get(key) === promise) this.starts.delete(key);
    });
    this.starts.set(key, promise); return promise;
  }
  private async startOnce(downloadId: string, fileIndex: number, access: BrowserAccess): Promise<{ url: string; sessionId: string }> {
    const { origin, announceTracker: tracker, tracker: receiverTracker, usingRelay } = access;
    const generation = this.generation;
    const info = await getTorrentManager().getCastFileInfo(downloadId, fileIndex);
    if (!info) throw new Error('File not available');
    if (info.kind === 'other') throw new Error('This file is not a playable media file');
    const ffmpeg = getTorrentManager().ffmpegBinary;
    if (!ffmpeg) throw new Error('Remote streaming needs the bundled ffmpeg, which is unavailable');

    if (usingRelay) {
      if (generation !== this.generation || access.origin !== origin) throw Error('Remote streaming was canceled');
      if (this.relaySessions.size >= 4) throw Error('Remote streaming limit reached');
      const sessionId = crypto.randomBytes(16).toString('hex');
      const controller = new AbortController();
      this.relaySessions.set(sessionId, controller);
      let expiry: NodeJS.Timeout | undefined;
      controller.signal.addEventListener('abort', () => {
        clearTimeout(expiry);
        this.relaySessions.delete(sessionId);
      }, { once: true });
      try {
        const link = await watchThroughRelay(access, info.diskPath, ffmpeg, controller.signal);
        controller.signal.throwIfAborted();
        expiry = setTimeout(() => controller.abort(), Math.max(0, link.expiresAt - Date.now()));
        return { url: link.url, sessionId };
      } catch (error) { controller.abort(); throw error; }
    }

    const key = `${downloadId}/${fileIndex}/${receiverTracker}`;
    let useTurn = true;
    let turnServers: ReturnType<typeof customTurnToIce> = [];
    const trackers = [tracker];
    try {
      const s = await db.getSettings();
      useTurn = s.shareUseTurn !== false;
      turnServers = customTurnToIce(s.customTurnUrl, s.customTurnUsername, s.customTurnCredential);
    } catch { /* default on, no custom TURN */ }
    const { desktop, guest } = useTurn ? await access.roomTurn() : {};
    if (desktop) turnServers.unshift(desktop);

    // Choose the session after asynchronous settings lookup: an idle engine
    // may have been retired while those settings were loading.
    if (generation !== this.generation) throw new Error('Remote streaming was canceled');
    const previousSession = this.active.get(key);
    const sessionId = previousSession ?? crypto.randomBytes(16).toString('hex');
    this.active.set(key, sessionId);
    try {
      await this.engine.call('start', { payload: { id: sessionId, contentPath: info.diskPath, ffmpeg, useTurn, turnServers, trackers } }, 15000);
      if (!this.engine.hasWindow) throw new Error('Remote streaming engine closed');
    } catch (error) {
      if (this.active.get(key) === sessionId) this.active.delete(key);
      if (!previousSession && this.engine.hasWindow) {
        try { await this.engine.call('stop', { id: sessionId }); } catch { /* engine already closed */ }
      }
      throw error;
    }
    const url = buildReceiverUrl(origin, 'watch', sessionId + (useTurn ? '' : '|nt'), [receiverTracker], guest);
    return { url, sessionId };
  }

  async stop(sessionId: string): Promise<{ ok: boolean }> {
    const relay = this.relaySessions.get(sessionId);
    if (relay) { relay.abort(); return { ok: true }; }
    for (const [k, v] of this.active) if (v === sessionId) this.active.delete(k);
    if (this.engine.hasWindow) try { await this.engine.call('stop', { id: sessionId }); } catch { /* engine may be down */ }
    return { ok: true };
  }

  destroy(): void {
    this.generation++;
    for (const relay of this.relaySessions.values()) relay.abort();
    this.engine.destroy(); this.active.clear(); this.starts.clear(); log.info('RemoteCastManager destroyed');
  }
}

let remoteCastManager: RemoteCastManager | null = null;
export function getRemoteCastManager(): RemoteCastManager {
  if (!remoteCastManager) remoteCastManager = new RemoteCastManager();
  return remoteCastManager;
}
