/**
 * TorrentManagerProxy — the main-process stand-in for the TorrentManager that now
 * lives in the torrent-host utilityProcess. `getTorrentManager()` returns this, so
 * the 12 files that call `torrentManager.*` keep working unchanged.
 *
 * - Async methods forward over the port and resolve with the host's result.
 * - The four methods main calls SYNCHRONOUSLY (getStats / getListeningPort /
 *   isAltSpeedEnabled / ffmpegBinary) are served from a small mirror the host
 *   pushes via `state`/`stats` events.
 * - onStats/onComplete subscribers are kept locally and fed by relayed events.
 * - Host db requests are answered here against main's electron-store (single owner).
 */

import path from 'path';
import { utilityProcess, UtilityProcess } from 'electron';
import * as db from '../../db/store';
import { prepareDownloadDefaults } from '../../services/download-defaults';
import { EffectiveSettingsController } from '../../services/effective-settings';
import { getResourceModeService } from '../../services/resource-mode';
import type { TransferBlock } from '../../../shared/effective-settings';
import { assertTransferCommandAllowed, setTransferBlocks } from '../transfer-policy';
import { logger } from '../../utils';
import { getHostEnv } from './env';
import { engineCapabilities, type EngineCapabilities } from '../../../shared/engine-capabilities';
import { FromHost, DbRequest, EventMsg } from './protocol';
import { TorrentError } from '../errors';
import type { TorrentManager } from '../manager';
import type { CastServer } from '../cast-server';
import type { DownloadStats, CreateTorrentRequest, CreateTorrentResult, CreateTorrentProgress, VpnBindStatus } from '../../../shared/types';

const log = logger.child('TorrentHostProxy');

type TM = TorrentManager;
type Cast = CastServer;
/** Forwarded method return: always a Promise of the (awaited) manager result. */
type Fwd<F extends (...a: never[]) => unknown> = Promise<Awaited<ReturnType<F>>>;

type StatsCb = (stats: DownloadStats[]) => void;
type CompleteCb = (info: { id: string; name: string }) => void;

/**
 * Rebuild a rejected RPC error on the main side. When the host carried a `code`,
 * reconstruct a real TorrentError so `instanceof TorrentError` (IPC wrapHandler)
 * and `err.code === 'DUPLICATE'` (watch-folder, RSS) work as intended.
 */
function reviveError(message?: string, code?: string, name?: string, downloadId?: string): Error {
  const msg = message || 'host error';
  if (code) return new TorrentError(msg, code, downloadId);
  const e = new Error(msg);
  if (name) e.name = name;
  return e;
}

class TorrentManagerProxy {
  private child: UtilityProcess | null = null;
  private readyPromise: Promise<void> | null = null;
  private resolveReady: (() => void) | null = null;
  private rejectReady: ((e: Error) => void) | null = null;
  private restarting: Promise<void> | null = null;
  private deferredStartup = false;
  private seq = 0;
  private pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
  private statsCbs = new Set<StatsCb>();
  private completeCbs = new Set<CompleteCb>();
  private listeningCbs = new Set<() => void>();
  private createProgressCbs = new Set<(p: CreateTorrentProgress) => void>();
  // Mirror of host state for the synchronous getters main relies on.
  private lastStats: DownloadStats[] = [];
  private listeningPort = 0;
  private deferredBlocklist: Parameters<TM['applyIpBlocklist']>[0] | undefined;
  private altSpeed = false;
  private ffmpeg: string | null = null;
  private vpnBind: VpnBindStatus | null = null;
  constructor() {
    getResourceModeService().subscribe(snapshot => {
      try { this.child?.postMessage({ kind: 'resource-policy', economy: snapshot.economy }); }
      catch (e) { log.warn('Host unavailable during resource update', { error: String(e) }); }
    });
  }
  private effective = new EffectiveSettingsController({
    readBase: () => db.getSettings(), readScheduler: () => db.getScheduler(),
    apply: async patch => {
      if (this.deferredStartup) {
        this.altSpeed = patch.altSpeedEnabled ?? this.altSpeed;
        return;
      }
      await this.rpc('updateSettings', [patch]);
    },
  });

  refreshEffectiveSettings(): Promise<void> { return this.effective.refresh(); }
  getEffectiveSettings(): ReturnType<EffectiveSettingsController['getSnapshot']> { return this.effective.getSnapshot(); }
  setNetworkProfile(profile: import('../../../shared/types').NetworkProfile | null): Promise<void> { return this.effective.setNetwork(profile); }
  setTransferBlock(reason: TransferBlock, blocked: boolean): void {
    this.effective.setBlock(reason, blocked);
    const blocks = this.effective.getBlocks();
    setTransferBlocks(blocks);
    try { this.child?.postMessage({ kind: 'transfer-policy', blocks }); }
    catch (e) { log.warn('Host unavailable during protection update', { error: String(e) }); }
  }

  // ── Lifecycle ────────────────────────────────────────────────────────────
  initialize(): Promise<void> { return this.ensureReady(); }

  async initializeForStartup(): Promise<boolean> {
    const [downloads, settings, privacy] = await Promise.all([db.getAllDownloads(), db.getSettings(), db.getPrivacyConfig()]);
    if (!this.readyPromise && !this.restarting && downloads.length === 0 && !privacy.vpnBindEngine && !privacy.vpnKillSwitch) {
      this.altSpeed = settings.altSpeedEnabled ?? false;
      this.deferredStartup = true;
      return false;
    }
    await this.initialize();
    return true;
  }

  private ensureReady(): Promise<void> {
    // A restart owns the lifecycle for its duration: callers arriving mid-restart
    // wait for the NEW host instead of racing a spawn against the teardown.
    if (this.restarting) return this.restarting;
    return this.ensureSpawned();
  }

  private ensureSpawned(): Promise<void> {
    if (!this.readyPromise) {
      this.deferredStartup = false;
      this.readyPromise = new Promise<void>((res, rej) => { this.resolveReady = res; this.rejectReady = rej; });
      this.spawn();
    }
    return this.readyPromise;
  }

  private spawn(): void {
    const modulePath = path.join(__dirname, 'torrent-host.js');
    const child = utilityProcess.fork(modulePath, [], { stdio: 'pipe' });
    this.child = child;
    child.on('spawn', () => {
      const ipBlocklist = this.deferredBlocklist;
      this.deferredBlocklist = undefined;
      try {
        child.postMessage({
          kind: 'init', env: getHostEnv(), blocks: this.effective.getBlocks(),
          economy: getResourceModeService().peek().economy, ipBlocklist,
        });
      } catch { /* ignore */ }
    });
    child.on('message', (m: FromHost) => { if (this.child === child) this.onMessage(m); });
    child.stdout?.on('data', (d) => log.info('host', { out: String(d).trim() }));
    child.stderr?.on('data', (d) => log.warn('host', { err: String(d).trim() }));
    child.on('exit', (code) => {
      // Identity guard: after destroy()/restartEngine() this exit belongs to a
      // child that is no longer current — resetting state here would clobber
      // the NEW host (reject its readiness, null its child) and end up with
      // two daemons racing on the same configDir.
      if (this.child !== child) return;
      log.warn('Torrent host exited', { code });
      this.effective.invalidate();
      this.failAll('torrent host stopped');
      // If the host died BEFORE signalling ready, its readiness promise is still
      // pending and its awaiter (e.g. initialize() on the startup critical path) is
      // not in `pending`, so failAll can't reach it. Reject it so the awaiter fails
      // fast (and a later call re-spawns) instead of hanging forever.
      this.rejectReady?.(new Error('torrent host exited before ready'));
      this.child = null;
      this.listeningPort = 0;
      this.readyPromise = null; // next call re-spawns (crash recovery)
      this.resolveReady = null;
      this.rejectReady = null;
    });
  }

  private failAll(message: string): void {
    for (const [, p] of this.pending) p.reject(new Error(message));
    this.pending.clear();
  }

  private onMessage(msg: FromHost): void {
    switch (msg.kind) {
      case 'ready':
        this.resolveReady?.(); this.resolveReady = null; this.rejectReady = null;
        // Catch any updates made while the host was setting up.
        void this.reapplyBlocklist();
        void this.refreshEffectiveSettings().catch(e => log.warn('Failed to re-apply effective settings', { error: String(e) }));
        break;
      case 'rpc-res': {
        const p = this.pending.get(msg.id);
        if (p) {
          this.pending.delete(msg.id);
          if (msg.ok) p.resolve(msg.result);
          else p.reject(reviveError(msg.error, msg.code, msg.name, msg.downloadId));
        }
        break;
      }
      case 'db': void this.handleDb(msg); break;
      case 'event': this.handleEvent(msg); break;
    }
  }

  private async reapplyBlocklist(): Promise<void> {
    try {
      // Lazy import: the blocklist service pulls db/store; keep the proxy's
      // module graph free of it until a host is actually up.
      const { getIPBlocklistService } = await import('../../services/ip-blocklist.js');
      const ranges = getIPBlocklistService().getRanges();
      if (ranges.length > 0) await this.applyIpBlocklist(ranges);
    } catch (e) {
      log.warn('Failed to re-apply IP blocklist after host spawn', { error: e instanceof Error ? e.message : String(e) });
    }
  }

  private async handleDb(msg: DbRequest): Promise<void> {
    try {
      const fn = (db as unknown as Record<string, (...a: unknown[]) => unknown>)[msg.fn];
      const result = msg.fn === 'getSettings'
        ? await this.effective.resolve().then(({ base, effective }) => ({ ...base, ...effective.engine }))
        : await fn(...msg.args);
      this.child?.postMessage({ kind: 'db-res', id: msg.id, ok: true, result });
    } catch (e) {
      const code = (e as { code?: unknown })?.code;
      this.child?.postMessage({ kind: 'db-res', id: msg.id, ok: false, error: e instanceof Error ? e.message : String(e), ...(typeof code === 'string' ? { code } : {}) });
    }
  }

  private handleEvent(msg: EventMsg): void {
    if (msg.event === 'stats') {
      this.lastStats = msg.payload as DownloadStats[];
      for (const cb of this.statsCbs) { try { cb(this.lastStats); } catch { /* ignore */ } }
    } else if (msg.event === 'complete') {
      for (const cb of this.completeCbs) { try { cb(msg.payload as { id: string; name: string }); } catch { /* ignore */ } }
    } else if (msg.event === 'state') {
      const s = msg.payload as { ffmpeg: string | null; listeningPort: number; altSpeedEnabled: boolean; vpnBind?: VpnBindStatus | null };
      const portChanged = this.listeningPort !== s.listeningPort;
      this.ffmpeg = s.ffmpeg; this.listeningPort = s.listeningPort; this.altSpeed = s.altSpeedEnabled;
      this.vpnBind = s.vpnBind ?? null;
      if (portChanged && this.listeningPort > 0) {
        for (const cb of this.listeningCbs) cb();
      }
    } else if (msg.event === 'create-progress') {
      for (const cb of this.createProgressCbs) { try { cb(msg.payload as CreateTorrentProgress); } catch { /* ignore */ } }
    }
  }

  private async rpc<T>(method: string, args: unknown[]): Promise<T> {
    await this.ensureReady();
    assertTransferCommandAllowed(method);
    if (!this.child) throw new Error('torrent host not running');
    const id = ++this.seq;
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject });
      this.child!.postMessage({ kind: 'rpc', id, method, args });
    });
  }

  async destroy(): Promise<void> {
    this.effective.invalidate();
    if (this.child) {
      try { await this.rpc('destroy', []); } catch { /* host may be down */ }
      try { this.child.kill(); } catch { /* ignore */ }
      this.child = null;
      // The exit handler skips non-current children, so reject in-flight RPCs
      // here — otherwise they would hang forever.
      this.failAll('torrent host stopped');
    }
    this.listeningPort = 0;
    this.readyPromise = null; this.resolveReady = null; this.rejectReady = null;
  }

  /**
   * Full engine restart: tear the host down and re-spawn it so the native
   * sidecar rebuilds settings.json (bind-address-* is read only at daemon
   * startup — there is no live rebind). Serialized via `restarting`, which
   * ensureReady() also honors, so concurrent callers wait for the NEW host
   * instead of spawning one mid-teardown. Waits for the old child to actually
   * exit so two daemons never overlap on the same configDir (capped — a hung
   * child is handled by the sidecar's stale-daemon reaper on next start).
   */
  restartEngine(): Promise<void> {
    if (this.restarting) return this.restarting;
    this.restarting = (async () => {
      try {
        const old = this.child;
        const exited = old
          ? new Promise<void>((resolve) => old.once('exit', () => resolve()))
          : Promise.resolve();
        await this.destroy();
        await Promise.race([exited, new Promise((r) => setTimeout(r, 15_000))]);
        await this.ensureSpawned();
      } finally {
        this.restarting = null;
      }
    })();
    return this.restarting;
  }

  /** Live VPN-bind state of the running engine (null: feature off / webtorrent). */
  getVpnBindStatus(): VpnBindStatus | null { return this.vpnBind; }

  // ── Event subscriptions (local) ──────────────────────────────────────────
  onStats(cb: StatsCb): () => void { this.statsCbs.add(cb); return () => this.statsCbs.delete(cb); }
  onComplete(cb: CompleteCb): () => void { this.completeCbs.add(cb); return () => this.completeCbs.delete(cb); }
  onListening(cb: () => void): void { this.listeningCbs.add(cb); }
  onCreateProgress(cb: (p: CreateTorrentProgress) => void): () => void { this.createProgressCbs.add(cb); return () => this.createProgressCbs.delete(cb); }

  /** Create a .torrent in the host (off the main thread); progress via onCreateProgress. */
  createTorrentFile(request: CreateTorrentRequest): Promise<CreateTorrentResult> {
    return this.rpc('createTorrentFile', [request]);
  }
  cancelTorrentCreation(requestId: string): Promise<boolean> {
    return this.rpc('cancelTorrentCreation', [requestId]);
  }

  // ── Synchronous getters (served from the mirror) ───────────────────────────
  getStats(): DownloadStats[] { return this.lastStats; }
  getListeningPort(): number { return this.listeningPort; }
  isAltSpeedEnabled(): boolean { return this.altSpeed; }
  get ffmpegBinary(): string | null { return this.ffmpeg; }

  // ── Forwarded manager methods (signatures track the real manager) ──────────
  async addDownload(...a: Parameters<TM['addDownload']>): Fwd<TM['addDownload']> {
    const [categories, settings] = await Promise.all([db.getCategories(), db.getSettings()]);
    const { getAutomationRules } = await import('../../services/automation-runtime.js');
    const prepared = await getAutomationRules().prepare(a[0]);
    const request = await prepareDownloadDefaults(prepared.request, categories, settings);
    request.automation = prepared.receipt ? { added: prepared.receipt } : undefined;
    return this.rpc('addDownload', [request]);
  }
  addSeed(...a: Parameters<TM['addSeed']>): Fwd<TM['addSeed']> { return this.rpc('addSeed', a); }
  addTracker(...a: Parameters<TM['addTracker']>): Fwd<TM['addTracker']> { return this.rpc('addTracker', a); }
  removeTracker(...a: Parameters<TM['removeTracker']>): Fwd<TM['removeTracker']> { return this.rpc('removeTracker', a); }
  async getDownloads(): Fwd<TM['getDownloads']> {
    if (!this.readyPromise && !this.restarting) {
      const downloads = await db.getAllDownloads();
      if (downloads.length === 0 && !this.readyPromise && !this.restarting) return downloads;
    }
    // Both engines read this same store through main. Wait for restore, then
    // avoid serializing the entire list to the host and straight back.
    await this.ensureReady();
    return db.getAllDownloads();
  }
  getExternalMedia(...a: Parameters<TM['getExternalMedia']>): Fwd<TM['getExternalMedia']> { return this.rpc('getExternalMedia', a); }
  readExternalMedia(...a: Parameters<TM['readExternalMedia']>): Fwd<TM['readExternalMedia']> { return this.rpc('readExternalMedia', a); }
  getHistoryFiles(...a: Parameters<TM['getHistoryFiles']>): Fwd<TM['getHistoryFiles']> { return this.rpc('getHistoryFiles', a); }
  getFiles(...a: Parameters<TM['getFiles']>): Fwd<TM['getFiles']> { return this.rpc('getFiles', a); }
  getPeers(...a: Parameters<TM['getPeers']>): Fwd<TM['getPeers']> { return this.rpc('getPeers', a); }
  getSwarmGeo(...a: Parameters<TM['getSwarmGeo']>): Fwd<TM['getSwarmGeo']> { return this.rpc('getSwarmGeo', a); }
  getTrackers(...a: Parameters<TM['getTrackers']>): Fwd<TM['getTrackers']> { return this.rpc('getTrackers', a); }
  getPieces(...a: Parameters<TM['getPieces']>): Fwd<TM['getPieces']> { return this.rpc('getPieces', a); }
  reannounceDownload(...a: Parameters<TM['reannounceDownload']>): Fwd<TM['reannounceDownload']> { return this.rpc('reannounceDownload', a); }
  setDownloadLocation(...a: Parameters<TM['setDownloadLocation']>): Fwd<TM['setDownloadLocation']> { return this.rpc('setDownloadLocation', a); }
  getCastFileInfo(...a: Parameters<TM['getCastFileInfo']>): Fwd<TM['getCastFileInfo']> { return this.rpc('getCastFileInfo', a); }
  getStreamUrl(...a: Parameters<TM['getStreamUrl']>): Fwd<TM['getStreamUrl']> { return this.rpc('getStreamUrl', a); }
  stopStream(...a: Parameters<TM['stopStream']>): Fwd<TM['stopStream']> { return this.rpc('stopStream', a); }
  getEpisodePrefetchSupport(...a: Parameters<TM['getEpisodePrefetchSupport']>): Fwd<TM['getEpisodePrefetchSupport']> { return this.rpc('getEpisodePrefetchSupport', a); }
  /** Boot environment includes native-binary fallback; inspection never starts the host. */
  getEngineCapabilities(): Promise<EngineCapabilities> { return Promise.resolve(engineCapabilities(getHostEnv().engine)); }
  prefetchEpisode(...a: Parameters<TM['prefetchEpisode']>): Fwd<TM['prefetchEpisode']> { return this.rpc('prefetchEpisode', a); }
  stopEpisodePrefetch(...a: Parameters<TM['stopEpisodePrefetch']>): Fwd<TM['stopEpisodePrefetch']> { return this.rpc('stopEpisodePrefetch', a); }
  getSubtitleTracks(...a: Parameters<TM['getSubtitleTracks']>): Fwd<TM['getSubtitleTracks']> { return this.rpc('getSubtitleTracks', a); }
  getAudioTracks(...a: Parameters<TM['getAudioTracks']>): Fwd<TM['getAudioTracks']> { return this.rpc('getAudioTracks', a); }
  getSubtitleVtt(...a: Parameters<TM['getSubtitleVtt']>): Fwd<TM['getSubtitleVtt']> { return this.rpc('getSubtitleVtt', a); }
  getTorrentInfo(...a: Parameters<TM['getTorrentInfo']>): Fwd<TM['getTorrentInfo']> { return this.rpc('getTorrentInfo', a); }
  pauseDownload(...a: Parameters<TM['pauseDownload']>): Fwd<TM['pauseDownload']> { return this.rpc('pauseDownload', a); }
  resumeDownload(...a: Parameters<TM['resumeDownload']>): Fwd<TM['resumeDownload']> { return this.rpc('resumeDownload', a); }
  removeDownload(...a: Parameters<TM['removeDownload']>): Fwd<TM['removeDownload']> { return this.rpc('removeDownload', a); }
  captureDownloadRemoval(...a: Parameters<TM['captureDownloadRemoval']>): Fwd<TM['captureDownloadRemoval']> { return this.rpc('captureDownloadRemoval', a); }
  restoreRemovedDownload(...a: Parameters<TM['restoreRemovedDownload']>): Fwd<TM['restoreRemovedDownload']> { return this.rpc('restoreRemovedDownload', a); }
  activateRestoredDownload(...a: Parameters<TM['activateRestoredDownload']>): Fwd<TM['activateRestoredDownload']> { return this.rpc('activateRestoredDownload', a); }
  recheckDownload(...a: Parameters<TM['recheckDownload']>): Fwd<TM['recheckDownload']> { return this.rpc('recheckDownload', a); }
  retryDownload(...a: Parameters<TM['retryDownload']>): Fwd<TM['retryDownload']> { return this.rpc('retryDownload', a); }
  stopSeeding(...a: Parameters<TM['stopSeeding']>): Fwd<TM['stopSeeding']> { return this.rpc('stopSeeding', a); }
  startSeedCall(id: string, request: string, until: number): Promise<boolean> {
    return this.rpc('startSeedCall', [id, request, until]);
  }
  endSeedCall(id: string, request: string): Promise<void> {
    return this.rpc('endSeedCall', [id, request]);
  }
  pauseAllActive(...a: Parameters<TM['pauseAllActive']>): Fwd<TM['pauseAllActive']> { return this.rpc('pauseAllActive', a); }
  resumeAllPaused(...a: Parameters<TM['resumeAllPaused']>): Fwd<TM['resumeAllPaused']> { return this.rpc('resumeAllPaused', a); }
  setFilePriority(...a: Parameters<TM['setFilePriority']>): Fwd<TM['setFilePriority']> { return this.rpc('setFilePriority', a); }
  setSeedRatioLimit(...a: Parameters<TM['setSeedRatioLimit']>): Fwd<TM['setSeedRatioLimit']> { return this.rpc('setSeedRatioLimit', a); }
  setSeedTimeLimit(...a: Parameters<TM['setSeedTimeLimit']>): Fwd<TM['setSeedTimeLimit']> { return this.rpc('setSeedTimeLimit', a); }
  setSequentialDownload(...a: Parameters<TM['setSequentialDownload']>): Fwd<TM['setSequentialDownload']> { return this.rpc('setSequentialDownload', a); }
  updateSettings(...a: Parameters<TM['updateSettings']>): Fwd<TM['updateSettings']> { return this.effective.refresh(a[0]); }
  getNetworkHealth(...a: Parameters<TM['getNetworkHealth']>): Fwd<TM['getNetworkHealth']> { return this.rpc('getNetworkHealth', a); }
  getRunningTransport(...a: Parameters<TM['getRunningTransport']>): Fwd<TM['getRunningTransport']> { return this.rpc('getRunningTransport', a); }
  applyIpBlocklist(...a: Parameters<TM['applyIpBlocklist']>): Promise<void> {
    if (this.deferredStartup) {
      this.deferredBlocklist = a[0];
      return Promise.resolve();
    }
    return this.rpc('applyIpBlocklist', a);
  }

  async setAltSpeed(...a: Parameters<TM['setAltSpeed']>): Fwd<TM['setAltSpeed']> {
    const result = await this.rpc<Awaited<ReturnType<TM['setAltSpeed']>>>('setAltSpeed', a);
    this.altSpeed = result.altSpeedEnabled;
    await this.refreshEffectiveSettings();
    return result;
  }

  // ── Cast server (runs in the host; its resolver is synchronous there) ──────
  castPublish(...a: Parameters<Cast['publish']>): Fwd<Cast['publish']> { return this.rpc('castPublish', a); }
  castUnpublish(...a: Parameters<Cast['unpublish']>): Promise<void> { return this.rpc('castUnpublish', a); }
  castTvMedia(...a: Parameters<Cast['tvMedia']>): Fwd<Cast['tvMedia']> { return this.rpc('castTvMedia', a); }
  castPublishDiskFile(...a: Parameters<Cast['publishDiskFile']>): Fwd<Cast['publishDiskFile']> { return this.rpc('castPublishDiskFile', a); }
  castPublishImage(...a: Parameters<Cast['publishImage']>): Fwd<Cast['publishImage']> { return this.rpc('castPublishImage', a); }
}

let proxy: TorrentManagerProxy | null = null;
export function getTorrentManager(): TorrentManagerProxy {
  if (!proxy) proxy = new TorrentManagerProxy();
  return proxy;
}
export type { TorrentManagerProxy };
