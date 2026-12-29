import { sealRoomBackup, openRoomBackup, writeRoomBackup, validateBackupPassword, ROOM_BACKUP_MAX_BYTES } from '../db/room-backup';
import { ipcMain, dialog, BrowserWindow, shell, app } from 'electron';
import { showOsNotification, setNotificationWindow } from '../utils/os-notify';
import { validateEpisodePrefetch, type EpisodePrefetchRequest } from '../../shared/episode-prefetch';
import { getTorrentManager, TorrentError, getDefaultTrackers } from '../torrent';
import * as db from '../db/store';
import { SeedCalls } from '../services/seed-calls';
import type { SeedCallAction } from '../../shared/seed-calls';
import { registerDownloadRemovalIpc } from './download-removal';
import { readSeedingLibrary, writeSeedingLibrary } from '../db/seeding-library-store';
import { downloadRestoreWarnings } from '../services/download-restore-policy';
import { TorrentCreationService } from '../services/torrent-creation';
import { registerNotificationRulesIpc } from './notification-rules';
import { AddDownloadRequest, DownloadStats, CreateTorrentRequest, FilePriority, RoomState } from '../../shared/types';
import { safeBaseName } from '../../shared/path-safety';
import { peerHostToIPv4 } from '../../shared/ip-range';
import { buildOPML, parseOPML } from '../../shared/opml';
import { InvalidStateTransitionError } from '../../shared/state-machine';
import fs from 'fs/promises';
import Store from 'electron-store';
import { HistoryPlayback } from '../services/history-playback';
import { MediaRelocations, type MediaRelocationRecord } from '../services/media-relocations';
import { inspectDownloadHelp } from '../services/download-help';
import { validServerPreparationInput, type ServerPreparationInput } from '../../shared/server-readiness';
import type { MediaRelocationTarget } from '../../shared/media-relocation';
import { registerDeviceUi } from './devices';
import { ExternalPlayer } from '../services/external-player';
import { ExternalWatchQueue } from '../services/external-watch-queue';
import type { ExternalWatchUpdate, WatchSession } from '../../shared/watch-history';
import type { ExternalPlayerPreferences } from '../../shared/external-player';
import type { TorrentFile } from '../../shared/types';
import fsSync from 'fs';
import path from 'path';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { logger, detectVPN } from '../utils';
import { getRSSService } from '../services/rss-service';
import { getShareManager, downloadContentPath } from '../sharing/share-manager';
import { customTurnToIce } from '../sharing/ice-servers';
import { getRoomManager } from '../sharing/room-manager';
import { collectRoomSharePaths } from '../sharing/room-share-paths';
import { ROOM_FILE_LIMIT } from '../../shared/room-manifest-sync';
import { previewScreenSource } from '../sharing/screen-sources';
import { registerRoomFileSyncIpc } from './room-file-sync';
import { registerStorageOverviewIpc } from './storage-overview';
import { decryptSecretStrict, encryptSecret } from '../db/secrets';
import { registerRoomDocumentsIpc } from './room-documents';
import { registerRoomPublicationsIpc } from './room-publications';
import { registerSettingsTransferIpc, notifyCategoriesChanged } from './settings-transfer';
import { registerAppEventsIpc } from './app-events';
import { registerAutomationIpc } from './automation-rules';
import { getBrowserAccess, registerDirectShare } from './direct-share';
import { getAppEvents } from '../services/app-events';
import { AppEventSources } from '../services/app-event-sources';
import { serverManager } from '../gameserver/server-manager';
import type { MinecraftPlayerEntry } from '../../shared/gameserver-types';
import { openProviderLogin } from '../services/provider-login';
import { providerNetwork } from '../services/provider-network';
import { getSearchNetworkSettings, saveSearchNetworkProfile, setProviderAccess } from '../services/provider-network-store';
import { getSearchService } from '../services/search-service';
import { searchDownloadHistory } from '../services/search-download-history';
import { getPythonStatus } from '../services/python-detector';
import { getIPBlocklistService } from '../services/ip-blocklist';
import { getWatchFolderService } from '../torrent/watch-folder';
import { t } from '../i18n';
import { setAutoLaunch } from '../utils/auto-launch';
import { sanitizeProfileColor, sanitizeProfileStatus, sanitizeProfileImg } from '../../shared/profile';
import { isSpiralProfileSeed } from '../../shared/spiral-roll';
import { verifySpiralProfileSeed } from '../services/spiral-roll';

// Security: Import validation and rate limiting utilities
import {
  validateDownloadPath,
  validateTrackerUrl,
  validateTrackerRemoval,
  validateSeedLimit,
  validateMagnetUri,
  validateRoomId,
  validateFileId,
  validateDownloadId,
  validateChatMessage,
  validatePort,
  validateFileName,
  safeCompare,
  generateSecureToken,
} from '../utils/security';
import { globalRateLimiter, RATE_LIMITS, createWebContentsKey } from '../utils/rate-limiter';
import { assertAppUiSender } from '../utils/app-ui-security';

const log = logger.child('IPC');
let eventSources: AppEventSources | undefined;
const publicSearchProvider = (provider: import('../../shared/types').SearchProvider) => {
  const { password: _password, apiKey: _apiKey, ...publicFields } = provider;
  return publicFields;
};

// ── Game-server console tail ─────────────────────────────────────────────────
// One subscription per renderer, to one instance. Lines are batched on a short
// timer instead of sent individually: a modded server's startup emits thousands
// of lines, and one IPC message per line is how you make the UI thread the
// bottleneck. Batching also keeps ordering trivially correct.

const CONSOLE_FLUSH_MS = 120;
const CONSOLE_BATCH_MAX = 400;

interface ConsoleWatch {
  instanceId: string;
  unsubscribe: () => void;
  pending: import('../../shared/gameserver-types.js').ConsoleLine[];
  timer: NodeJS.Timeout | null;
}

const consoleWatches = new WeakMap<Electron.WebContents, ConsoleWatch>();

function watchConsole(sender: Electron.WebContents, instanceId: string | null): void {
  const existing = consoleWatches.get(sender);
  if (existing) {
    if (existing.instanceId === instanceId) return;
    if (existing.timer) clearTimeout(existing.timer);
    existing.unsubscribe();
    consoleWatches.delete(sender);
  }
  if (!instanceId) return;

  const watch: ConsoleWatch = { instanceId, unsubscribe: () => { /* replaced below */ }, pending: [], timer: null };

  const flush = (): void => {
    watch.timer = null;
    if (watch.pending.length === 0) return;
    const lines = watch.pending;
    watch.pending = [];
    if (sender.isDestroyed()) return;
    sender.send('rooms:srvConsoleLines', { instanceId, lines });
  };

  try {
    watch.unsubscribe = serverManager.subscribeConsole(instanceId, (line) => {
      watch.pending.push(line);
      // A hard cap alongside the timer: a burst must not grow this unbounded
      // while the timer waits.
      if (watch.pending.length >= CONSOLE_BATCH_MAX) {
        if (watch.timer) clearTimeout(watch.timer);
        flush();
        return;
      }
      if (!watch.timer) watch.timer = setTimeout(flush, CONSOLE_FLUSH_MS);
    });
  } catch (err) {
    log.warn('could not watch server console', { instanceId, err: String(err) });
    return;
  }

  consoleWatches.set(sender, watch);
  // A closed window must not keep a subscription (or a timer) alive.
  sender.once('destroyed', () => {
    const w = consoleWatches.get(sender);
    if (!w) return;
    if (w.timer) clearTimeout(w.timer);
    w.unsubscribe();
    consoleWatches.delete(sender);
  });
}


// eslint-disable-next-line @typescript-eslint/no-explicit-any
type IpcHandler = (event: Electron.IpcMainInvokeEvent, ...args: any[]) => Promise<any>;

/**
 * Wraps an IPC handler with error handling and logging
 */
function wrapHandler(name: string, handler: IpcHandler): IpcHandler {
  return async (event, ...args) => {
    assertAppUiSender(event, mainWindow);
    log.debug(`IPC call: ${name}`, { args: ['rooms:exportIdentity', 'rooms:importIdentity'].includes(name) ? '[redacted]' : args });
    try {
      const result = await handler(event, ...args);
      return result;
    } catch (error: unknown) {
      const errorMessage = error instanceof Error ? error.message : String(error);
      const errorCode = error instanceof TorrentError ? error.code : undefined;

      log.error(`IPC error: ${name}`, {
        error: errorMessage,
        code: errorCode,
      });

      // Re-throw with a clean message for the renderer
      if (errorCode === 'TRANSFER_BLOCKED') throw new Error(t('transfer.blocked'));
      if (error instanceof TorrentError) {
        throw new Error(`${error.message} (${error.code})`);
      }
      if (error instanceof InvalidStateTransitionError) {
        throw new Error(error.message);
      }
      throw error;
    }
  };
}

// ipcMain.handle() throws on double registration, and stats subscriptions
// would stack — so handlers are registered exactly once. The window reference
// is module-level and refreshed on every call (a window can be recreated,
// e.g. macOS dock 'activate').
let handlersRegistered = false;
let mainWindow: BrowserWindow;

export function setupIpcHandlers(window: BrowserWindow): void {
  mainWindow = window;
  setNotificationWindow(() => mainWindow);

  const roomManager = getRoomManager();
  roomManager.setMainWindow(window);

  // Game servers. The vIP is injected rather than imported: the LAN session
  // lives in the room engine, and the server manager has no business reaching
  // into it. Absent vIP simply means "no tunnel" — the server still runs, it
  // just cannot be advertised, and the panel says so.
  serverManager.init({
    getRoomVip: (roomId) => roomManager.cachedLanVip(roomId),
    isRoomAvailable: (roomId) => roomManager.isRoomAvailable(roomId),
    getKnownRoomIds: () => db.getPersistedRooms().map(room => room.roomId),
    getSelfId: () => db.getRoomProfile().memberId,
    getRoomContentFiles: (roomId) => roomManager.listRoomContentFiles(roomId),
    getServerMirrors: (roomId) => roomManager.getServerMirrors(roomId),
    publishServerMirror: (roomId, payload) => roomManager.broadcastServerMirror(roomId, payload),
    publishRemoteCommand: (roomId, request) => roomManager.publishRemoteCommand(roomId, request),
    onServerAlert: (roomId, alert) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('rooms:srvAlert', { roomId, ...alert });
      }
    },
    onRoomUpdate: (roomId) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('rooms:srvUpdate', { roomId, state: serverManager.stateForRoom(roomId) });
      }
    },
    allowFirewallApp: async (roomId, exePath) => {
      const res = await roomManager.lanAllowApp(roomId, exePath);
      return { ok: res.ok === true, ...(res.error ? { message: res.error } : {}) };
    },
  });

  /**
   * Whether two room manifests list the same files with the same content.
   *
   * This runs on EVERY room state push — the hottest path the room has, several
   * times a second across every open room. Building two joined strings over the
   * whole manifest there was allocating a pair of multi-kilobyte strings per
   * push in a room with a few thousand files, to answer a question that almost
   * always comes back "no change". Comparing in place bails on the first
   * difference and allocates nothing.
   */
  const sameFileSet = (a: RoomState['files'] | undefined, b: RoomState['files'] | undefined): boolean => {
    if (a === b) return true;
    const left = a ?? [];
    const right = b ?? [];
    if (left.length !== right.length) return false;
    for (let i = 0; i < left.length; i++) {
      if (left[i].fileId !== right[i].fileId || left[i].infoHash !== right[i].infoHash) return false;
    }
    return true;
  };

  if (!handlersRegistered) {
    roomManager.onRoomUnavailable((roomId, reason) => serverManager.onRoomUnavailable(roomId, reason));
    roomManager.onRoomUnavailable((roomId, reason) => {
      if (['removed', 'left', 'left-local'].includes(reason)) eventSources?.removed('room', roomId);
    });
    roomManager.onRoomUpdate((state, prev) => {
      eventSources?.room(state);
      const prevVip = prev?.lan?.active && prev.lan.selfVip;
      const newVip = state.lan?.active && state.lan.selfVip;
      if (prevVip !== newVip || prev?.lan?.active !== state.lan?.active) {
        if (prevVip && !newVip) {
          void serverManager.onRoomUnavailable(state.roomId, 'lan-stopped').catch(error => logger.warn('Servers', 'LAN server stop failed', { error: String(error) }));
        }
        serverManager.onRoomVipChanged(state.roomId);
      }
      if (!sameFileSet(prev?.files, state.files)) {
        serverManager.onRoomContentChanged(state.roomId);
      }
      // One stamp per hosting member, so a second host publishing does not look
      // like "no change" just because the first host's `at` is unmoved. Bounded
      // by the engine's per-room host cap, hence cheap to join.
      const mirrorStamp = (s: RoomState | undefined): string =>
        (s?.srvMirrors ?? []).map((m) => `${m.hostId}:${m.at}`).sort().join(',');
      if (mirrorStamp(prev) !== mirrorStamp(state)) {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('rooms:srvUpdate', {
            roomId: state.roomId,
            state: serverManager.stateForRoom(state.roomId),
          });
        }
      }
    });
  }

  if (!handlersRegistered) {
    ipcMain.handle('srv-remote-cmd', (event, payload: { roomId: string; request: import('../../shared/server-command').ServerCommandRequest }) => {
      roomManager.assertEngineServerCommand(event, payload?.roomId);
      const request = payload?.request;
      if (!request) return { ok: false, reason: 'command-expired' };
      return serverManager.handleRemoteCommand(request.by, payload.roomId, request.instanceId, request.command, request);
    });
  }

  if (handlersRegistered) {
    log.info('IPC handlers already registered — updated window reference only');
    return;
  }
  handlersRegistered = true;

  const torrentManager = getTorrentManager();
  const seedCalls = new SeedCalls({
    downloads: db.getAllDownloads,
    download: db.getDownloadById,
    update: db.updateDownloadFields,
    rooms: () => db.getPersistedRooms().filter(r => r.e2e && r.secret && !r.storageError).map(r => ({
      id: r.roomId, name: r.name, available: roomManager.isRoomAvailable(r.roomId), bans: r.bans,
    })),
    chat: db.getRoomChats,
    self: () => db.getRoomProfile().memberId,
    send: (roomId, body, id) => roomManager.sendChat(roomId, body, undefined, id),
    native: async () => (await torrentManager.getEngineCapabilities()).engine === 'native',
    start: (id, request, until) => torrentManager.startSeedCall(id, request, until),
    stop: (id, request) => torrentManager.endSeedCall(id, request),
    onError: error => log.warn('Seed call failed', { error: String(error) }),
  });
  const seedCallTimer = setInterval(() => {
    void seedCalls.tick().catch(error => log.warn('Seed call refresh failed', { error: String(error) }));
  }, 5000);
  seedCallTimer.unref();
  app.once('before-quit', () => clearInterval(seedCallTimer));
  ipcMain.handle('seed-calls:state', wrapHandler('seed-calls:state', async (_event, id: string) => {
    validateDownloadId(id);
    return seedCalls.state(id);
  }));
  ipcMain.handle('seed-calls:act', wrapHandler('seed-calls:act', async (event, id: string, roomId: string, action: SeedCallAction) => {
    validateDownloadId(id);
    if (action !== 'disable') validateRoomId(roomId);
    if (!['request', 'cancel', 'enable', 'disable'].includes(action)) throw new Error('Invalid seed call action');
    const key = createWebContentsKey('seed-calls:act', event.sender.id);
    globalRateLimiter.checkOrThrow(key, RATE_LIMITS.PAUSE_RESUME.maxRequests, RATE_LIMITS.PAUSE_RESUME.windowMs);
    return seedCalls.act(id, roomId, action);
  }));
  registerNotificationRulesIpc(() => mainWindow, (id, rule, mode) => roomManager.setNotificationRule(id, rule, mode));
  const downloadRemovals = registerDownloadRemovalIpc(() => mainWindow, torrentManager, async snapshot => downloadRestoreWarnings(snapshot.download, {
    settings: db.getSettings, privacy: db.getPrivacyConfig, bind: () => torrentManager.getVpnBindStatus(),
    free: async target => (await import('../utils/index.js')).checkDiskSpace(target),
    vpnSafe: async bind => {
      const route = await (await import('../utils/vpn-network.js')).getRoutedVpnIPv4();
      return !!route && (!bind?.enabled || (!bind.fallback && bind.boundIp === route.address));
    },
  }), {
    storage: { read: readSeedingLibrary, write: writeSeedingLibrary, protect: encryptSecret, unprotect: decryptSecretStrict },
    downloads: db.getAllDownloads,
    chooseDirectory: async original => {
      const result = await dialog.showOpenDialog(mainWindow, { defaultPath: original, properties: ['openDirectory'] });
      return result.canceled ? null : result.filePaths[0] ?? null;
    },
  });
  eventSources = new AppEventSources(getAppEvents());
  registerAutomationIpc(() => mainWindow);
  registerDirectShare(() => mainWindow);
  registerAppEventsIpc(() => mainWindow, {
    getDownload: db.getDownloadById,
    getRoomIds: async () => db.getPersistedRooms().map(room => room.roomId),
    retry: id => torrentManager.retryDownload(id),
  });
  const observedStatuses = new Map<string, string>();
  const captureDownload = (download: { id: string; status: import('../../shared/types').DownloadStatus; lastError?: string | null }, notify = true) => {
    if (observedStatuses.get(download.id) === download.status) return;
    observedStatuses.set(download.id, download.status);
    if (download.status === 'error' && download.lastError === undefined) {
      void db.getDownloadById(download.id).then(live => {
        if (live && live.status === 'error' && observedStatuses.get(live.id) === 'error') eventSources?.download(live);
      }).catch(() => {});
    } else eventSources?.download({ ...download, lastError: download.lastError ?? null });
    if (notify && download.status === 'error') void db.getDownloadById(download.id).then(live => {
      if (live?.status === 'error' && observedStatuses.get(live.id) === 'error') showOsNotification(t('notify.downloadError.title'), t('notify.downloadError.body', { name: live.name }),
        { context: { kind: 'download-error', downloadId: live.id } });
    }).catch(() => {});
  };
  void db.getAllDownloads().then(downloads => {
    for (const download of downloads) if (!observedStatuses.has(download.id)) captureDownload(download, false);
    getAppEvents().reconcileObjects('download', new Set(downloads.map(d => d.id)));
    getAppEvents().reconcileObjects('room', new Set(db.getPersistedRooms().map(room => room.roomId)));
  }).catch(() => {});

  log.info('Setting up IPC handlers');

  // Friend swarms: re-join any persisted rooms shortly after startup so
  // swarms reconnect on their own.
  setTimeout(() => { roomManager.restoreAll().catch((e) => log.warn('Room restore failed', { error: String(e) })); }, 4000);

  // Downloads
  ipcMain.handle('downloads:add', wrapHandler('downloads:add',
    async (event, request: AddDownloadRequest) => {
      // Rate limiting
      const key = createWebContentsKey('downloads:add', event.sender.id);
      globalRateLimiter.checkOrThrow(key, RATE_LIMITS.ADD_DOWNLOAD.maxRequests, RATE_LIMITS.ADD_DOWNLOAD.windowMs);

      // Validate inputs
      if (!request || typeof request !== 'object' || Array.isArray(request)) {
        throw new Error('Invalid download request');
      }
      if (!['magnet', 'torrent_file', 'catalog'].includes(request.sourceType) ||
          typeof request.sourceUri !== 'string' || !request.sourceUri.trim()) {
        throw new Error('Invalid download source');
      }
      if (request.sourceType === 'magnet') {
        validateMagnetUri(request.sourceUri);
      }
      if (request.savePath) {
        request.savePath = validateDownloadPath(request.savePath);
      }
      if (request.categoryId !== undefined && typeof request.categoryId !== 'string') {
        throw new Error('Invalid category: must be a string');
      }

      const sourceKeys = request.searchSourceRefs !== undefined
        ? getSearchService().historyKeysForSources(request.searchSourceRefs) : [];
      const { searchSourceRefs: _searchSourceRefs, ...engineRequest } = request;
      const added = await torrentManager.addDownload(engineRequest);
      if (sourceKeys.length) searchDownloadHistory.remember(added, sourceKeys);
      return added;
    }
  ));

  ipcMain.handle('downloads:pause', wrapHandler('downloads:pause',
    async (event, id: string) => {
      // Rate limiting
      const key = createWebContentsKey('downloads:pause', event.sender.id);
      globalRateLimiter.checkOrThrow(key, RATE_LIMITS.PAUSE_RESUME.maxRequests, RATE_LIMITS.PAUSE_RESUME.windowMs);

      // Validate
      validateDownloadId(id);
      return await torrentManager.pauseDownload(id);
    }
  ));

  ipcMain.handle('downloads:resume', wrapHandler('downloads:resume',
    async (event, id: string) => {
      // Rate limiting
      const key = createWebContentsKey('downloads:resume', event.sender.id);
      globalRateLimiter.checkOrThrow(key, RATE_LIMITS.PAUSE_RESUME.maxRequests, RATE_LIMITS.PAUSE_RESUME.windowMs);

      // Validate
      validateDownloadId(id);
      return await torrentManager.resumeDownload(id);
    }
  ));

  ipcMain.handle('downloads:remove', wrapHandler('downloads:remove',
    async (event, id: string, deleteFiles: boolean, previewToken?: string) => {
      // Rate limiting
      const key = createWebContentsKey('downloads:remove', event.sender.id);
      globalRateLimiter.checkOrThrow(key, RATE_LIMITS.REMOVE_DOWNLOAD.maxRequests, RATE_LIMITS.REMOVE_DOWNLOAD.windowMs);

      // Validate arguments
      validateDownloadId(id);
      if (typeof deleteFiles !== 'boolean') {
        throw new Error(`Invalid deleteFiles parameter: expected boolean, got ${typeof deleteFiles}`);
      }
      downloadRemovals.trusted(event);
      if (previewToken !== undefined && (typeof previewToken !== 'string' || !/^[a-f0-9-]{36}$/i.test(previewToken))) throw new Error('Invalid deletion preview token');
      const plan = deleteFiles && previewToken ? await downloadRemovals.previews.consume(id, previewToken) : undefined;
      const result = await downloadRemovals.journal.remove(id, deleteFiles, plan);
      eventSources?.removed('download', id); observedStatuses.delete(id);
      return result;
    }
  ));

  ipcMain.handle('downloads:stopSeeding', wrapHandler('downloads:stopSeeding',
    async (event, id: string) => {
      // Rate limiting
      const key = createWebContentsKey('downloads:stopSeeding', event.sender.id);
      globalRateLimiter.checkOrThrow(key, RATE_LIMITS.PAUSE_RESUME.maxRequests, RATE_LIMITS.PAUSE_RESUME.windowMs);

      // Validate
      validateDownloadId(id);
      return await torrentManager.stopSeeding(id);
    }
  ));

  ipcMain.handle('downloads:pauseAll', wrapHandler('downloads:pauseAll',
    async () => {
      const paused = await torrentManager.pauseAllActive();
      return { paused };
    }
  ));

  ipcMain.handle('downloads:resumeAll', wrapHandler('downloads:resumeAll',
    async () => {
      const resumed = await torrentManager.resumeAllPaused();
      return { resumed };
    }
  ));

  // Alternative ("turbo"/turtle) speed-limit quick toggle
  ipcMain.handle('speed:setAlt', wrapHandler('speed:setAlt',
    async (_event, enabled: boolean) => {
      return torrentManager.setAltSpeed(!!enabled);
    }
  ));

  ipcMain.handle('speed:getAlt', wrapHandler('speed:getAlt',
    async () => ({ altSpeedEnabled: torrentManager.isAltSpeedEnabled() })
  ));

  // ── Mobile web remote ────────────────────────────────────────────────────
  const webRemoteInfo = async () => {
    const settings = await db.getSettings();
    const { getWebRemoteServer } = await import('../torrent/web-remote.js');
    const info = getWebRemoteServer().getInfo();
    return { enabled: settings.webRemoteEnabled === true, ...info };
  };

  const applyWebRemote = async () => {
    const settings = await db.getSettings();
    const { getWebRemoteServer } = await import('../torrent/web-remote.js');
    const srv = getWebRemoteServer();
    if (settings.webRemoteEnabled) {
      const token = await db.getOrCreateWebRemoteToken();
      await srv.start(settings.webRemotePort || 8788, token);
    } else {
      await srv.stop();
    }
  };

  ipcMain.handle('webRemote:getInfo', wrapHandler('webRemote:getInfo',
    async () => webRemoteInfo()
  ));

  ipcMain.handle('webRemote:setEnabled', wrapHandler('webRemote:setEnabled',
    async (_event, enabled: boolean) => {
      await db.updateSettings({ webRemoteEnabled: !!enabled } as any);
      await applyWebRemote();
      return webRemoteInfo();
    }
  ));

  ipcMain.handle('webRemote:regenToken', wrapHandler('webRemote:regenToken',
    async () => {
      await db.regenerateWebRemoteToken();
      await applyWebRemote(); // restart with the new token (revokes old links)
      return webRemoteInfo();
    }
  ));

  ipcMain.handle('downloads:retry', wrapHandler('downloads:retry',
    async (event, id: string) => {
      // Rate limiting
      const key = createWebContentsKey('downloads:retry', event.sender.id);
      globalRateLimiter.checkOrThrow(key, RATE_LIMITS.GENERIC.maxRequests, RATE_LIMITS.GENERIC.windowMs);

      // Validate
      validateDownloadId(id);
      return await torrentManager.retryDownload(id);
    }
  ));

  ipcMain.handle('downloads:recheck', wrapHandler('downloads:recheck',
    async (event, id: string) => {
      // Rate limiting
      const key = createWebContentsKey('downloads:recheck', event.sender.id);
      globalRateLimiter.checkOrThrow(key, RATE_LIMITS.GENERIC.maxRequests, RATE_LIMITS.GENERIC.windowMs);

      // Validate
      validateDownloadId(id);
      return await torrentManager.recheckDownload(id);
    }
  ));

  ipcMain.handle('downloads:getAll', wrapHandler('downloads:getAll',
    async () => {
      return torrentManager.getDownloads();
    }
  ));

  const playbackCache = new Store<{ files: Record<string, TorrentFile[]> }>({ name: 'playback-files', clearInvalidConfig: true, defaults: { files: {} } });
  const relocationStore = new Store<{ records: MediaRelocationRecord[] }>({ name: 'media-relocations', clearInvalidConfig: true, defaults: { records: [] } });
  const relocations = new MediaRelocations(() => relocationStore.get('records'), records => relocationStore.set('records', records));
  const historyPlayback = new HistoryPlayback({
    relocations,
    download: db.getDownloadById, files: id => torrentManager.getHistoryFiles(id),
    stream: (id, index, opts) => torrentManager.getStreamUrl(id, index, opts), ffmpeg: () => torrentManager.ffmpegBinary,
    cached: key => playbackCache.get('files')[key] || [],
    cache: (key, files) => { const cached = playbackCache.get('files'); if (JSON.stringify(cached[key]) === JSON.stringify(files)) return; delete cached[key]; cached[key] = files; playbackCache.set('files', Object.fromEntries(Object.entries(cached).slice(-200))); },
  });
  app.once('before-quit', () => historyPlayback.close());
  const externalStore = new Store<{ preferences: ExternalPlayerPreferences; watchUpdates: ExternalWatchUpdate[] }>({ name: 'external-player', clearInvalidConfig: true, defaults: { preferences: { kind: 'default', executable: null }, watchUpdates: [] } });
  const externalWatch = new ExternalWatchQueue(() => externalStore.get('watchUpdates'), updates => externalStore.set('watchUpdates', updates));
  const externalPlayer = new ExternalPlayer({ read: () => externalStore.get('preferences'), write: prefs => externalStore.set('preferences', prefs),
    resolve: (id, relativePath) => historyPlayback.localFile(id, relativePath),
    watchTarget: (id, rel) => historyPlayback.watchTarget(id, rel), saveWatch: (launch, entry, session) => externalWatch.push(launch, entry, session),
    snapshot: (id, rel) => torrentManager.getExternalMedia(id, rel), readMedia: (id, rel, key, start, max) => torrentManager.readExternalMedia(id, rel, key, start, max), openPath: file => shell.openPath(file) });
  // Popouts use the main renderer's bridge; provider login pages have no access.
  const externalSender = (event: Electron.IpcMainInvokeEvent) => {
    if (event.sender !== mainWindow.webContents || event.senderFrame !== event.sender.mainFrame) throw new Error('Untrusted player request');
  };
  ipcMain.handle('externalPlayer:getConfig', wrapHandler('externalPlayer:getConfig', async event => { externalSender(event); return externalPlayer.getConfig(); }));
  ipcMain.handle('externalPlayer:useDefault', wrapHandler('externalPlayer:useDefault', async event => { externalSender(event); return externalPlayer.useDefault(); }));
  ipcMain.handle('externalPlayer:choose', wrapHandler('externalPlayer:choose', async event => {
    externalSender(event);
    const choice = await dialog.showOpenDialog(BrowserWindow.getFocusedWindow() ?? mainWindow, { properties: ['openFile'],
      ...(process.platform === 'win32' ? { filters: [{ name: 'VLC / mpv', extensions: ['exe'] }] } : {}) });
    return choice.canceled || !choice.filePaths[0] ? { ok: true, config: null } : externalPlayer.select(choice.filePaths[0]);
  }));
  ipcMain.handle('externalPlayer:open', wrapHandler('externalPlayer:open', async (event, id: string, relativePath: string, startTime?: number, watch?: WatchSession) => {
    externalSender(event); validateDownloadId(id); return externalPlayer.open(id, relativePath, startTime, watch);
  }));
  ipcMain.handle('externalPlayer:watchTarget', wrapHandler('externalPlayer:watchTarget', async (event, id: string, rel: string) => { externalSender(event); validateDownloadId(id); return historyPlayback.watchTarget(id, rel); }));
  ipcMain.handle('externalPlayer:watchUpdates', wrapHandler('externalPlayer:watchUpdates', async event => { externalSender(event); return externalWatch.list(); }));
  ipcMain.handle('externalPlayer:acknowledgeWatch', wrapHandler('externalPlayer:acknowledgeWatch', async (event, ids: string[]) => { externalSender(event); externalWatch.acknowledge(ids); }));
  app.once('before-quit', () => externalPlayer.close());
  registerDeviceUi(mainWindow, historyPlayback, externalPlayer);
  ipcMain.handle('externalPlayer:inspect', wrapHandler('externalPlayer:inspect', async (event, id: string, rel: string) => { externalSender(event); validateDownloadId(id); return externalPlayer.inspect(id, rel); }));
  ipcMain.handle('externalPlayer:sessions', wrapHandler('externalPlayer:sessions', async event => { externalSender(event); return externalPlayer.sessions(); }));
  ipcMain.handle('externalPlayer:stop', wrapHandler('externalPlayer:stop', async (event, id: string) => { externalSender(event); if (typeof id !== 'string' || id.length > 80) throw new Error('Invalid stream'); externalPlayer.stop(id); }));
  const historyMethods = ['files', 'libraryFiles', 'stream', 'audio', 'subtitles', 'vtt', 'duration', 'stop'] as const;
  ipcMain.handle('historyPlayback:relocations', wrapHandler('historyPlayback:relocations', async event => { externalSender(event); return relocations.list(); }));
  ipcMain.handle('historyPlayback:chooseRelocation', wrapHandler('historyPlayback:chooseRelocation', async (event, target: MediaRelocationTarget, folder = false) => {
    externalSender(event); validateDownloadId(target?.downloadId);
    const current = await db.getDownloadById(target.downloadId);
    if (current && (current.infoHash || current.id) !== target.identity) throw new Error('Media relocation source changed');
    const result = await dialog.showOpenDialog(BrowserWindow.getFocusedWindow() ?? mainWindow, { properties: [folder ? 'openDirectory' : 'openFile'] });
    if (result.canceled || !result.filePaths[0]) return null;
    let candidate = result.filePaths[0];
    if (folder) {
      // Inspect two explicit locations only; never crawl a user directory.
      if (!target.path || target.path.includes('..') || target.path.includes(':') || path.isAbsolute(target.path)) throw new Error('Invalid media path');
      const candidates = [...new Set([path.join(candidate, target.path), path.join(candidate, path.basename(target.path.replace(/\\/g, '/')))])].filter(file => { try { return fsSync.statSync(file).isFile(); } catch { return false; } });
      if (candidates.length !== 1) throw new Error('Media relocation folder ambiguous');
      candidate = candidates[0];
    }
    return relocations.preview(target, candidate);
  }));
  ipcMain.handle('historyPlayback:confirmRelocation', wrapHandler('historyPlayback:confirmRelocation', async (event, token: string) => { externalSender(event); return relocations.confirm(token); }));
  ipcMain.handle('historyPlayback:cancelRelocation', wrapHandler('historyPlayback:cancelRelocation', async (event, token: string) => { externalSender(event); relocations.cancel(token); }));
  for (const method of historyMethods) ipcMain.handle('historyPlayback:' + method, wrapHandler('historyPlayback:' + method, async (_event, id: string, ...args: unknown[]) => {
    validateDownloadId(id);
    const invoke = historyPlayback[method].bind(historyPlayback) as (id: string, ...args: unknown[]) => unknown;
    return invoke(id, ...args);
  }));

  ipcMain.handle('downloads:inspectHelp', wrapHandler('downloads:inspectHelp', async (event, id: string) => {
    externalSender(event); validateDownloadId(id);
    return inspectDownloadHelp(id, { download: db.getDownloadById, stats: () => torrentManager.getStats(), settings: () => torrentManager.getEffectiveSettings(), files: value => torrentManager.getHistoryFiles(value) });
  }));

  ipcMain.handle('downloads:getFiles', wrapHandler('downloads:getFiles',
    async (_event, id: string) => {
      return torrentManager.getFiles(id);
    }
  ));

  ipcMain.handle('downloads:getStreamUrl', wrapHandler('downloads:getStreamUrl',
    async (_event, id: string, fileIndex: number, opts?: { transcode?: boolean; audioTrack?: number; startTime?: number }) => {
      return torrentManager.getStreamUrl(id, fileIndex, opts);
    }
  ));

  ipcMain.handle('downloads:stopStream', wrapHandler('downloads:stopStream',
    async (_event, id: string, fileIndex?: number) => {
      return torrentManager.stopStream(id, fileIndex);
    }
  ));
  ipcMain.handle('downloads:prefetchSupport', wrapHandler('downloads:prefetchSupport', async () => torrentManager.getEpisodePrefetchSupport()));
  ipcMain.handle('downloads:engineCapabilities', wrapHandler('downloads:engineCapabilities', async () => torrentManager.getEngineCapabilities()));
  ipcMain.handle('downloads:prefetchEpisode', wrapHandler('downloads:prefetchEpisode', async (_event, id: string, request: EpisodePrefetchRequest) => {
    validateDownloadId(id);
    validateEpisodePrefetch(request);
    return torrentManager.prefetchEpisode(id, request);
  }));
  ipcMain.handle('downloads:stopEpisodePrefetch', wrapHandler('downloads:stopEpisodePrefetch', async (_event, id: string, lease: string) => {
    validateDownloadId(id);
    if (typeof lease !== 'string' || !/^[a-z0-9-]{8,80}$/i.test(lease)) throw new Error('Invalid prefetch lease');
    return torrentManager.stopEpisodePrefetch(id, lease);
  }));

  // ── Share links (torrent → browser via WebRTC) ──────────────────────────
  ipcMain.handle('share:start', wrapHandler('share:start',
    async (_event, downloadId: string) => {
      const access = getBrowserAccess();
      const origin = access.origin;
      const download = await db.getDownloadById(downloadId);
      if (!download) throw new TorrentError('Download not found', 'NOT_FOUND', downloadId);
      const isComplete = download.progress >= 1 || download.status === 'completed' || download.status === 'seeding';
      if (!isComplete) {
        throw new TorrentError('Download must be complete to share', 'NOT_COMPLETE', downloadId);
      }
      // For "start seeding" entries the content lives at the original source
      // path (the on-disk name may differ from the custom torrent name).
      const contentPath = (download.seedPaths && download.seedPaths.length === 1)
        ? download.seedPaths[0]
        : downloadContentPath(download.savePath, download.name);
      const settings = await db.getSettings();
      const useTurn = settings.shareUseTurn !== false; // default on
      const turnServers = customTurnToIce(settings.customTurnUrl, settings.customTurnUsername, settings.customTurnCredential);
      const { desktop, guest } = useTurn ? await access.roomTurn() : {};
      if (desktop) turnServers.unshift(desktop);
      return getShareManager().share(downloadId, contentPath, download.name, useTurn, turnServers, [access.announceTracker], origin, access.tracker, guest);
    }
  ));

  ipcMain.handle('share:stop', wrapHandler('share:stop',
    async (_event, downloadId: string) => {
      return getShareManager().stop(downloadId);
    }
  ));

  ipcMain.handle('share:get', wrapHandler('share:get',
    async (_event, downloadId: string) => {
      return getShareManager().get(downloadId);
    }
  ));

  ipcMain.handle('share:list', wrapHandler('share:list',
    async () => getShareManager().list()
  ));

  // ── Cast to device on the LAN (HLS / direct, with seeking) ───────────────
  ipcMain.handle('cast:start', wrapHandler('cast:start',
    async (_event, id: string, fileIndex: number) => {
      // Cast server runs in the torrent host; forward via the manager proxy.
      return torrentManager.castPublish(id, fileIndex);
    }
  ));

  ipcMain.handle('cast:stop', wrapHandler('cast:stop',
    async (_event, id: string, fileIndex: number) => {
      await torrentManager.castUnpublish(id, fileIndex);
      return { ok: true };
    }
  ));

  // Remote streaming over WebRTC (watch outside the local network)
  ipcMain.handle('cast:remoteStart', wrapHandler('cast:remoteStart',
    async (_event, id: string, fileIndex: number) => {
      const { getRemoteCastManager } = await import('../sharing/remote-cast-manager.js');
      return getRemoteCastManager().start(id, fileIndex, getBrowserAccess());
    }
  ));

  ipcMain.handle('cast:remoteStop', wrapHandler('cast:remoteStop',
    async (_event, sessionId: string) => {
      const { getRemoteCastManager } = await import('../sharing/remote-cast-manager.js');
      return getRemoteCastManager().stop(sessionId);
    }
  ));

  // Cast to TV (Chromecast / Android TV)
  ipcMain.handle('cast:tvList', wrapHandler('cast:tvList',
    async () => {
      const { getChromecastManager } = await import('../torrent/chromecast.js');
      return getChromecastManager().list();
    }
  ));

  ipcMain.handle('cast:tvRefresh', wrapHandler('cast:tvRefresh',
    async () => {
      const { getChromecastManager } = await import('../torrent/chromecast.js');
      const mgr = getChromecastManager();
      mgr.refresh();
      return mgr.list();
    }
  ));

  ipcMain.handle('cast:tvPlay', wrapHandler('cast:tvPlay',
    async (_event, id: string, fileIndex: number, host: string) => {
      const { getChromecastManager } = await import('../torrent/chromecast.js');
      const media = await torrentManager.castTvMedia(id, fileIndex);
      await getChromecastManager().play(host, media);
      return { ok: true };
    }
  ));

  ipcMain.handle('cast:tvControl', wrapHandler('cast:tvControl',
    async (_event, host: string, action: 'pause' | 'resume' | 'stop') => {
      const { getChromecastManager } = await import('../torrent/chromecast.js');
      const mgr = getChromecastManager();
      if (action === 'pause') await mgr.pause(host);
      else if (action === 'resume') await mgr.resume(host);
      else await mgr.stop(host);
      return { ok: true };
    }
  ));

  // Subtitles (embedded text tracks + sidecar files → WebVTT)
  ipcMain.handle('subtitles:list', wrapHandler('subtitles:list',
    async (_event, id: string, fileIndex: number) => torrentManager.getSubtitleTracks(id, fileIndex)
  ));

  ipcMain.handle('subtitles:get', wrapHandler('subtitles:get',
    async (_event, id: string, fileIndex: number, key: string) => torrentManager.getSubtitleVtt(id, fileIndex, key)
  ));

  // Audio tracks (multi-audio MKV — the player restarts the transcode with -map)
  ipcMain.handle('audioTracks:list', wrapHandler('audioTracks:list',
    async (_event, id: string, fileIndex: number) => torrentManager.getAudioTracks(id, fileIndex)
  ));

  // ── Friend swarms / private rooms (Phase 3) ─────────────────────────────
  registerRoomFileSyncIpc(mainWindow, roomManager);
  registerStorageOverviewIpc(mainWindow, { userData: app.getPath('userData'), sessionData: app.getPath('sessionData'),
    downloads: db.getAllDownloads, rooms: db.getStorageRoomRecords, manifest: db.getRoomManifest, decrypt: decryptSecretStrict });
  registerRoomDocumentsIpc(mainWindow, roomManager);
  registerRoomPublicationsIpc(mainWindow, roomManager);
  ipcMain.handle('rooms:getProfile', wrapHandler('rooms:getProfile',
    async () => roomManager.getProfile()
  ));
  ipcMain.handle('rooms:rollSpiralAvatars', wrapHandler('rooms:rollSpiralAvatars',
    async () => roomManager.rollSpiralAvatars()
  ));

  ipcMain.handle('rooms:setProfile', wrapHandler('rooms:setProfile',
    async (_event, updates: { name?: string; avatarSeed?: string; color?: string; status?: string; avatarImg?: string }) => {
      // Trust boundary: the custom-profile fields ride P2P gossip, so bad values
      // are rejected here (not silently coerced) — the renderer pre-validates.
      const u = updates || {};
      const clean: { name?: string; avatarSeed?: string; color?: string; status?: string; avatarImg?: string } = {};
      if (typeof u.name === 'string') clean.name = u.name;
      if (typeof u.avatarSeed === 'string') {
        const current = roomManager.getProfile();
        if (u.avatarSeed !== current.avatarSeed && isSpiralProfileSeed(u.avatarSeed) &&
          !verifySpiralProfileSeed(u.avatarSeed, current.memberId)) {
          throw new Error('SPIRAL avatar requires a verified roll for this profile');
        }
        clean.avatarSeed = u.avatarSeed;
      }
      if (u.color !== undefined) {
        const c = sanitizeProfileColor(u.color);
        if (c !== null) clean.color = c;
      }
      if (u.status !== undefined) clean.status = sanitizeProfileStatus(u.status);
      if (u.avatarImg !== undefined) {
        const img = sanitizeProfileImg(u.avatarImg);
        if (img !== null) clean.avatarImg = img;
      }
      return roomManager.setProfile(clean);
    }
  ));

  ipcMain.handle('rooms:create', wrapHandler('rooms:create',
    async (event, name: string, e2e?: boolean, autoFetch?: boolean) => {
      // Rate limiting
      const key = createWebContentsKey('rooms:create', event.sender.id);
      globalRateLimiter.checkOrThrow(key, RATE_LIMITS.CREATE_ROOM.maxRequests, RATE_LIMITS.CREATE_ROOM.windowMs);

      // Validate
      if (typeof name !== 'string' || !name.trim()) {
        throw new Error('Room name is required');
      }
      if (name.length > 100) {
        throw new Error('Room name is too long (max 100 characters)');
      }

      if (autoFetch !== undefined && typeof autoFetch !== 'boolean') throw new Error('Invalid auto-download choice');
      return roomManager.createRoom(name.trim(), !!e2e, autoFetch === true);
    }
  ));

  ipcMain.handle('rooms:join', wrapHandler('rooms:join',
    async (event, code: string, autoFetch?: boolean) => {
      // Rate limiting
      const key = createWebContentsKey('rooms:join', event.sender.id);
      globalRateLimiter.checkOrThrow(key, RATE_LIMITS.JOIN_ROOM.maxRequests, RATE_LIMITS.JOIN_ROOM.windowMs);

      // Validate
      if (typeof code !== 'string' || !code.trim()) {
        throw new Error('Room code is required');
      }

      if (autoFetch !== undefined && typeof autoFetch !== 'boolean') throw new Error('Invalid auto-download choice');
      return roomManager.joinRoom(code, autoFetch === true);
    }
  ));

  ipcMain.handle('rooms:setResources', wrapHandler('rooms:setResources',
    async (_event, policy: unknown) => roomManager.setResources(policy)
  ));

  ipcMain.handle('rooms:leave', wrapHandler('rooms:leave',
    async (event, roomId: string, deleteFiles?: boolean, serverMode?: 'stop' | 'local') => {
      // Validate
      validateRoomId(roomId);

      if (serverMode !== undefined && serverMode !== 'stop' && serverMode !== 'local') throw new Error('Invalid server leave mode');
      return roomManager.leaveRoom(roomId, deleteFiles, serverMode);
    }
  ));

  ipcMain.handle('rooms:list', wrapHandler('rooms:list',
    async () => roomManager.list()
  ));

  ipcMain.handle('rooms:diagnose', wrapHandler('rooms:diagnose', async (_event, roomId: string) => {
    validateRoomId(roomId); return roomManager.diagnoseRoom(roomId);
  }));
  ipcMain.handle('rooms:preflight', wrapHandler('rooms:preflight', async (_event, roomId: string, action: import('../../shared/room-preflight').RoomAction, targetId?: string) => {
    validateRoomId(roomId);
    if (!['watch', 'watch-host', 'lan', 'file-sync', 'documents'].includes(action) || targetId !== undefined && (typeof targetId !== 'string' || !/^[a-f0-9]{32}$/.test(targetId))) throw new Error('Invalid room action');
    return roomManager.preflight(roomId, action, { targetId });
  }));
  ipcMain.handle('rooms:retryConnection', wrapHandler('rooms:retryConnection', async (_event, roomId: string) => {
    validateRoomId(roomId); return roomManager.retryConnection(roomId);
  }));
  ipcMain.handle('rooms:probeConnection', wrapHandler('rooms:probeConnection', async (_event, roomId: string) => {
    validateRoomId(roomId); return roomManager.probeConnection(roomId);
  }));
  ipcMain.handle('rooms:exportDiagnostics', wrapHandler('rooms:exportDiagnostics', async (_event, roomId: string) => {
    validateRoomId(roomId);
    const report = roomManager.diagnoseRoom(roomId);
    const result = await dialog.showSaveDialog(mainWindow, {
      title: t('dialog.exportRoomDiagnostics'), defaultPath: 'havvn-room-diagnostics.json',
      filters: [{ name: t('dialog.filter.json'), extensions: ['json'] }],
    });
    if (result.canceled || !result.filePath) return { success: false };
    await fs.writeFile(result.filePath, JSON.stringify(report, null, 2), 'utf-8');
    return { success: true };
  }));

  ipcMain.handle('rooms:engineStatus', wrapHandler('rooms:engineStatus',
    async () => getRoomManager().getEngineStatus()));
  ipcMain.handle('rooms:get', wrapHandler('rooms:get',
    async (_event, roomId: string) => roomManager.getRoom(roomId)
  ));
  ipcMain.handle('rooms:resyncState', wrapHandler('rooms:resyncState', async (_event, roomId: string) => {
    validateRoomId(roomId); roomManager.resyncRendererState(roomId);
  }));

  const addRoomPaths = async (roomId: string, files: string[], opts?: { folderId?: string; folderName?: string }) => {
    if (!files.length) throw new Error('No files to share');
    if (files.length > ROOM_FILE_LIMIT) throw new Error(`Selected files exceed the room capacity (${ROOM_FILE_LIMIT})`);
    return roomManager.addFiles(roomId, files, opts);
  };

  ipcMain.handle('rooms:addFiles', wrapHandler('rooms:addFiles',
    async (event, roomId: string, paths: string[], folderId?: string) => {
      // Rate limiting
      const key = createWebContentsKey('rooms:addFiles', event.sender.id);
      globalRateLimiter.checkOrThrow(key, RATE_LIMITS.GENERIC.maxRequests, RATE_LIMITS.GENERIC.windowMs);

      // Validate
      validateRoomId(roomId);
      if (!Array.isArray(paths) || paths.length === 0) {
        throw new Error('paths must be a non-empty array');
      }

      // Validate each path
      const validatedPaths = paths.map(p => validateDownloadPath(p));

      if (folderId) {
        validateFileId(folderId);
      }

      // Dropping a folder adds the files inside it (the engine seeds files only).
      return addRoomPaths(roomId, await collectRoomSharePaths(validatedPaths), folderId ? { folderId } : undefined);
    }
  ));

  ipcMain.handle('rooms:pickAndAddFiles', wrapHandler('rooms:pickAndAddFiles',
    async (_event, roomId: string, folderId?: string) => {
      // Windows can't offer file + directory selection in one dialog, so the
      // picker stays file-only; folders come in via drag-drop (expanded above).
      const result = await dialog.showOpenDialog(mainWindow, {
        title: t('dialog.addFilesToRoom'),
        properties: ['openFile', 'multiSelections'],
      });
      if (result.canceled || !result.filePaths.length) return null;
      return addRoomPaths(roomId, await collectRoomSharePaths(result.filePaths), folderId ? { folderId } : undefined);
    }
  ));

  ipcMain.handle('rooms:pickFileUpdate', wrapHandler('rooms:pickFileUpdate',
    async (_event, roomId: string, fileId: string) => {
      validateRoomId(roomId); validateFileId(fileId);
      const result = await dialog.showOpenDialog(mainWindow, { title: t('rooms.fileUpdate.publish'), properties: ['openFile'] });
      if (result.canceled || !result.filePaths.length) return null;
      const updatedPath = validateDownloadPath(result.filePaths[0]);
      return roomManager.addFiles(roomId, [updatedPath], { updateOf: fileId });
    }
  ));

  // Share a finished download into a room ("Share to room" / "Bring a file
  // from Transfers"). Resolves the download's content on disk and feeds the
  // FILES to the room engine (it seeds single files only — directories are
  // walked by collectRoomSharePaths; E2E rooms encrypt each file individually).

  /** The download's shareable files on disk (capped walk), or throws. */
  const collectShareableFiles = async (downloadId: string): Promise<string[]> => {
    const download = await db.getDownloadById(String(downloadId || ''));
    // Removed downloads are tombstoned (status 'removed') until next boot.
    if (!download || download.status === 'removed') throw new Error('Download not found');
    const complete = download.progress >= 1 || ['completed', 'seeding'].includes(download.status);
    if (!complete) throw new Error('This download is not complete yet');

    // Created "start seeding" records are authoritative about their source
    // paths (same order as share:start) — the record's name may be a custom
    // torrent name that doesn't exist under savePath.
    let files = await collectRoomSharePaths(download.seedPaths ?? []);
    if (!files.length) {
      // Peer-supplied torrent names are not trusted as path fragments.
      const safeName = safeBaseName(download.name) || download.name;
      files = await collectRoomSharePaths([downloadContentPath(download.savePath, safeName)]);
    }
    if (!files.length) throw new Error('Files not found on disk');
    return files;
  };

  // The share dialogs' file-pick stage: what CAN go to a room from this download.
  ipcMain.handle('rooms:listShareableFiles', wrapHandler('rooms:listShareableFiles',
    async (_event, downloadId: string) => {
      const all = await collectShareableFiles(downloadId);
      const truncated = all.length > ROOM_FILE_LIMIT;
      const files = [];
      for (const p of all.slice(0, ROOM_FILE_LIMIT)) {
        let size = 0;
        try { size = (await fs.stat(p)).size; } catch { /* shown as 0 */ }
        files.push({ path: p, name: path.basename(p), size });
      }
      return { files, truncated };
    }
  ));

  ipcMain.handle('rooms:shareDownload', wrapHandler('rooms:shareDownload',
    async (_event, roomId: string, downloadId: string, selectedPaths?: string[], folderName?: string) => {
      let files = await collectShareableFiles(downloadId);
      if (Array.isArray(selectedPaths)) {
        // The renderer picks FROM the collected list — raw paths are not trusted.
        const allowed = new Set(files);
        files = [...new Set(selectedPaths.filter((p) => allowed.has(p)))];
        if (!files.length) throw new Error('Selected files not found on disk');
      }
      // A multi-file share auto-folders under the download's name (engine assigns
      // exactly the files it adds — no racy renderer diff).
      const opts = files.length > 1 && folderName ? { folderName: String(folderName).slice(0, 200) } : undefined;
      return addRoomPaths(roomId, files, opts);
    }
  ));

  ipcMain.handle('rooms:openFolder', wrapHandler('rooms:openFolder',
    async (_event, roomId: string) => {
      const folder = roomManager.folderOf(roomId);
      if (folder) await shell.openPath(folder);
    }
  ));

  ipcMain.handle('rooms:openFile', wrapHandler('rooms:openFile',
    async (_event, roomId: string, fileId: string) => roomManager.openFile(roomId, fileId)
  ));

  ipcMain.handle('rooms:revealFile', wrapHandler('rooms:revealFile',
    async (_event, roomId: string, fileId: string) => roomManager.revealFile(roomId, fileId)
  ));

  ipcMain.handle('rooms:watchFile', wrapHandler('rooms:watchFile',
    async (_event, roomId: string, fileId: string) => roomManager.watchFile(roomId, fileId)
  ));

  ipcMain.handle('rooms:imageUrl', wrapHandler('rooms:imageUrl',
    async (_event, roomId: string, fileId: string) => roomManager.imageUrl(roomId, fileId)
  ));

  ipcMain.handle('rooms:subtitleList', wrapHandler('rooms:subtitleList',
    async (_event, roomId: string, fileId: string) => roomManager.subtitleList(roomId, fileId)
  ));

  ipcMain.handle('rooms:subtitleGet', wrapHandler('rooms:subtitleGet',
    async (_event, roomId: string, fileId: string, key: string) => roomManager.subtitleGet(roomId, fileId, String(key))
  ));

  ipcMain.handle('rooms:releaseFile', wrapHandler('rooms:releaseFile',
    async (_event, roomId: string, fileId: string) => roomManager.releaseFile(roomId, fileId)
  ));

  ipcMain.handle('rooms:reseedFile', wrapHandler('rooms:reseedFile',
    async (_event, roomId: string, fileId: string) => roomManager.reseedFile(roomId, fileId)
  ));

  ipcMain.handle('rooms:setWatchHost', wrapHandler('rooms:setWatchHost',
    async (_event, roomId: string, hostId: string) => roomManager.setWatchHost(roomId, hostId)
  ));

  ipcMain.handle('rooms:broadcastSync', wrapHandler('rooms:broadcastSync',
    async (_event, roomId: string, payload: import('../../shared/room-watch-sync').WatchInput) => {
      const result = await roomManager.broadcastSync(roomId, payload);
      return result ?? { ok: payload.action !== 'request' };
    }
  ));

  ipcMain.handle('rooms:removeFile', wrapHandler('rooms:removeFile',
    async (event, roomId: string, fileId: string) => {
      // Rate limiting
      const key = createWebContentsKey('rooms:removeFile', event.sender.id);
      globalRateLimiter.checkOrThrow(key, RATE_LIMITS.GENERIC.maxRequests, RATE_LIMITS.GENERIC.windowMs);

      // Validate
      validateRoomId(roomId);
      validateFileId(fileId);

      return roomManager.removeFile(roomId, fileId);
    }
  ));

  ipcMain.handle('rooms:removeFiles', wrapHandler('rooms:removeFiles',
    async (event, roomId: string, fileIds: string[]) => {
      // Rate limiting
      const key = createWebContentsKey('rooms:removeFiles', event.sender.id);
      globalRateLimiter.checkOrThrow(key, RATE_LIMITS.GENERIC.maxRequests, RATE_LIMITS.GENERIC.windowMs);

      // Validate
      validateRoomId(roomId);
      if (!Array.isArray(fileIds)) {
        throw new Error('fileIds must be an array');
      }
      fileIds.forEach(id => validateFileId(id));

      return roomManager.removeFiles(roomId, fileIds);
    }
  ));

  ipcMain.handle('rooms:rename', wrapHandler('rooms:rename',
    async (_event, roomId: string, name: string) => roomManager.renameRoom(roomId, String(name || '').trim())
  ));

  ipcMain.handle('rooms:setTopic', wrapHandler('rooms:setTopic',
    async (_event, roomId: string, text: string) => roomManager.setTopic(roomId, String(text ?? '').trim())
  ));

  ipcMain.handle('rooms:requestFile', wrapHandler('rooms:requestFile',
    async (_event, roomId: string, text: string) => roomManager.requestFile(roomId, String(text || ''))
  ));

  ipcMain.handle('rooms:markRead', wrapHandler('rooms:markRead',
    async (_event, roomId: string, messageId?: string) => { validateRoomId(roomId); return roomManager.markRead(roomId, messageId); }
  ));
  ipcMain.handle('rooms:pinChat', wrapHandler('rooms:pinChat', async (_event, roomId: string, messageId: string, on: boolean) => {
    validateRoomId(roomId);
    if (typeof messageId !== 'string' || !/^[\w-]{1,128}$/.test(messageId) || typeof on !== 'boolean') throw new Error('Invalid chat pin');
    return roomManager.pinChat(roomId, messageId, on);
  }));
  ipcMain.handle('rooms:searchChat', wrapHandler('rooms:searchChat', async (_event, roomId: string, filter: import('../../shared/room-chat-tools').RoomChatFilter, before?: string) => {
    validateRoomId(roomId); return roomManager.searchChat(roomId, filter, before);
  }));

  // ── Voice ─────────────────────────────────────────────────────────────────
  ipcMain.handle('rooms:voiceJoin', wrapHandler('rooms:voiceJoin',
    async (_event, roomId: string) => roomManager.voiceJoin(roomId)
  ));
  ipcMain.handle('rooms:voiceReconnect', wrapHandler('rooms:voiceReconnect',
    async (_event, roomId: string) => roomManager.voiceReconnect(roomId)
  ));
  ipcMain.handle('rooms:voiceLeave', wrapHandler('rooms:voiceLeave',
    async (_event, roomId: string) => roomManager.voiceLeave(roomId)
  ));
  ipcMain.handle('rooms:voiceMute', wrapHandler('rooms:voiceMute',
    async (_event, roomId: string, muted: boolean) => roomManager.voiceMute(roomId, !!muted)
  ));
  ipcMain.handle('rooms:voiceDeafen', wrapHandler('rooms:voiceDeafen',
    async (_event, roomId: string, deafened: boolean) => roomManager.voiceDeafen(roomId, !!deafened)
  ));
  ipcMain.handle('rooms:voiceVolume', wrapHandler('rooms:voiceVolume',
    async (_event, roomId: string, memberId: string, volume: number) => roomManager.voiceVolume(roomId, String(memberId || ''), Number(volume))
  ));
  ipcMain.handle('rooms:voiceInputMode', wrapHandler('rooms:voiceInputMode',
    async (_event, roomId: string, mode: string) => roomManager.voiceInputMode(roomId, String(mode || 'always'))
  ));
  ipcMain.handle('rooms:voicePtt', wrapHandler('rooms:voicePtt',
    async (_event, roomId: string, active: boolean) => roomManager.voicePtt(roomId, !!active)
  ));
  ipcMain.handle('rooms:voiceSettings', wrapHandler('rooms:voiceSettings',
    async (_event, settings: unknown) => roomManager.voiceSettings(settings as never)
  ));
  ipcMain.handle('rooms:voiceGlobalPtt', wrapHandler('rooms:voiceGlobalPtt',
    async (_event, enabled: boolean, code: string) => roomManager.voiceGlobalPtt(!!enabled, String(code || ''))
  ));
  ipcMain.handle('rooms:voiceDevices', wrapHandler('rooms:voiceDevices',
    async () => roomManager.voiceDevices()
  ));
  ipcMain.handle('rooms:voiceMicTestStart', wrapHandler('rooms:voiceMicTestStart',
    async (_event, settings: unknown, monitor?: boolean) => roomManager.voiceMicTestStart(settings as never, monitor === true)
  ));
  ipcMain.handle('rooms:voiceMicTestStop', wrapHandler('rooms:voiceMicTestStop',
    async () => roomManager.voiceMicTestStop()
  ));
  ipcMain.handle('rooms:voiceSpeakerTestStart', wrapHandler('rooms:voiceSpeakerTestStart',
    async (_event, settings: unknown) => roomManager.voiceSpeakerTestStart(settings as never)
  ));
  ipcMain.handle('rooms:voiceSpeakerTestStop', wrapHandler('rooms:voiceSpeakerTestStop',
    async () => roomManager.voiceSpeakerTestStop()
  ));

  // ── Screenshare ───────────────────────────────────────────────────────────
  ipcMain.handle('rooms:screenSources', wrapHandler('rooms:screenSources',
    async () => roomManager.screenSources()
  ));
  ipcMain.handle('rooms:screenSourcePreview', wrapHandler('rooms:screenSourcePreview',
    async (_event, id: unknown) => previewScreenSource(id)
  ));
  ipcMain.handle('rooms:screenShareStart', wrapHandler('rooms:screenShareStart',
    async (_event, roomId: string, sourceId: string, withAudio?: boolean, settings?: import('../../shared/screen-share').ScreenShareSettings) => roomManager.screenShareStart(roomId, String(sourceId || ''), !!withAudio, settings)
  ));
  ipcMain.handle('rooms:screenShareStop', wrapHandler('rooms:screenShareStop',
    async (_event, roomId: string) => roomManager.screenShareStop(roomId)
  ));
  ipcMain.handle('rooms:screenConfigure', wrapHandler('rooms:screenConfigure',
    async (_event, roomId: string, settings: import('../../shared/screen-share').ScreenShareSettings) => roomManager.screenConfigure(roomId, settings)
  ));
  ipcMain.handle('rooms:screenPlayback', wrapHandler('rooms:screenPlayback',
    async (_event, roomId: string, memberId: string, volume: number, muted: boolean) => roomManager.screenPlayback(roomId, memberId, volume, muted)
  ));
  ipcMain.handle('rooms:screenWatchStart', wrapHandler('rooms:screenWatchStart',
    async (_event, roomId: string, memberId: string) => roomManager.screenWatchStart(roomId, String(memberId || ''))
  ));
  ipcMain.handle('rooms:screenWatchStop', wrapHandler('rooms:screenWatchStop',
    async (_event, roomId: string, memberId: string) => roomManager.screenWatchStop(roomId, String(memberId || ''))
  ));
  ipcMain.handle('rooms:screenSignal', wrapHandler('rooms:screenSignal',
    async (_event, roomId: string, memberId: string, kind: string, data: unknown) =>
      roomManager.screenSignal(roomId, String(memberId || ''), String(kind || ''), data)
  ));

  // ── Virtual-LAN (Havvn LAN) ─────────────────────────────────────────────────
  ipcMain.handle('rooms:lanStart', wrapHandler('rooms:lanStart',
    async (_event, roomId: string, memberIds: string[]) => roomManager.lanStart(roomId, Array.isArray(memberIds) ? memberIds.map(String) : [])
  ));
  ipcMain.handle('rooms:lanStop', wrapHandler('rooms:lanStop',
    async (_event, roomId: string) => roomManager.lanStop(roomId)
  ));
  ipcMain.handle('rooms:lanRetry', wrapHandler('rooms:lanRetry',
    async (_event, roomId: string) => roomManager.lanRetry(roomId)
  ));
  ipcMain.handle('rooms:lanInvite', wrapHandler('rooms:lanInvite',
    async (_event, roomId: string, memberId: string) => roomManager.lanInvite(roomId, String(memberId || ''))
  ));
  ipcMain.handle('rooms:lanAccept', wrapHandler('rooms:lanAccept',
    async (_event, roomId: string) => roomManager.lanAccept(roomId)
  ));
  ipcMain.handle('rooms:lanEvict', wrapHandler('rooms:lanEvict',
    async (_event, roomId: string, memberId: string) => roomManager.lanEvict(roomId, String(memberId || ''))
  ));
  // Read-only: the room's remembered LAN setup (picked players / game rules), so
  // the peer picker can open pre-ticked. Writes happen on the actions themselves.
  ipcMain.handle('rooms:lanPrefs', wrapHandler('rooms:lanPrefs',
    async (_event, roomId: string) => roomManager.lanPrefs(String(roomId || ''))
  ));
  ipcMain.handle('rooms:lanDiagnose', wrapHandler('rooms:lanDiagnose',
    async (_event, roomId: string) => roomManager.lanDiagnose(String(roomId || ''))
  ));
  // Phase 2B relay willingness. GLOBAL (it spends this install's uplink), so it
  // takes no roomId — the manager persists it and pushes it to every live session.
  ipcMain.handle('rooms:lanSetRelay', wrapHandler('rooms:lanSetRelay',
    async (_event, enabled: unknown) => roomManager.lanSetRelay(enabled !== false)
  ));
  // The .exe is chosen HERE, by the OS picker — the renderer never fabricates a
  // path that ends up in an elevated PowerShell command (the helper validates it
  // again anyway; this is the outer gate, not the only one).
  ipcMain.handle('rooms:lanAllowApp', wrapHandler('rooms:lanAllowApp',
    async (_event, roomId: string) => {
      const result = await dialog.showOpenDialog(BrowserWindow.getFocusedWindow() ?? mainWindow, {
        title: t('dialog.lanAllowApp'),
        properties: ['openFile'],
        filters: [{ name: t('dialog.filter.exe'), extensions: ['exe'] }],
      });
      if (result.canceled || result.filePaths.length === 0) return { ok: false, canceled: true };
      return roomManager.lanAllowApp(String(roomId || ''), result.filePaths[0]);
    }
  ));

  // ── Game servers (Havvn Game Servers) ───────────────────────────────────────
  // A dedicated server process on the host's machine, so a world stays up
  // without anyone having to be in it. Reachability is the virtual LAN's job.
  //
  // Every argument is coerced and bounded here rather than trusted: the manager
  // treats an instanceId as a path fragment (guarded again by isValidInstanceId)
  // and a command as something that reaches a live process's stdin.
  ipcMain.handle('rooms:srvState', wrapHandler('rooms:srvState',
    async (_event, roomId: string) => serverManager.stateForRoom(String(roomId || ''))
  ));
  ipcMain.handle('rooms:srvPreparation', wrapHandler('rooms:srvPreparation', async (_event, roomId: string, input: ServerPreparationInput) => {
    if (typeof roomId !== 'string' || !roomId || roomId.length > 128 || !validServerPreparationInput(input)) throw new Error('Invalid server preparation');
    return roomManager.publishServerPreparation(roomId, input, serverManager.preparationMirror(roomId));
  }));
  ipcMain.handle('rooms:srvVersions', wrapHandler('rooms:srvVersions',
    async (_event, moduleId: string) => serverManager.listVersions(String(moduleId || ''))
  ));
  ipcMain.handle('rooms:srvLegalGate', wrapHandler('rooms:srvLegalGate',
    async (_event, moduleId: string) => serverManager.legalGateFor(String(moduleId || ''))
  ));
  ipcMain.handle('rooms:srvAcceptLegal', wrapHandler('rooms:srvAcceptLegal',
    async (_event, moduleId: string) => { serverManager.acceptLegalGate(String(moduleId || '')); return { ok: true }; }
  ));
  // The settings the create form asks for, pre-filled with a port nothing else on
  // this machine holds. Asked of the main process because only it can bind a
  // socket to find out.
  ipcMain.handle('rooms:srvCreateForm', wrapHandler('rooms:srvCreateForm',
    async (_event, roomId: string, moduleId: string) =>
      serverManager.createForm(String(roomId || ''), String(moduleId || ''))
  ));
  ipcMain.handle('rooms:srvCreate', wrapHandler('rooms:srvCreate',
    async (_event, roomId: string, moduleId: string, refId: string, name?: string, config?: unknown) => serverManager.createInstance({
      roomId: String(roomId || ''),
      moduleId: String(moduleId || ''),
      refId: String(refId || ''),
      ...(typeof name === 'string' && name.trim() ? { name } : {}),
      // Passed through as-is: the manager validates it against the module's own
      // schema, which is the only place that knows what a legal value is.
      ...(config && typeof config === 'object' ? { config: config as Record<string, unknown> } : {}),
    })
  ));
  // Bring-your-own server files: native dialog → stage → (confirm) → create.
  // The dialog lives here rather than in the manager so the manager stays free
  // of Electron UI; the manager owns staging and the trust boundary.
  ipcMain.handle('rooms:srvPickImport', wrapHandler('rooms:srvPickImport',
    async (_event, moduleId: string) => {
      const { IMPORT_EXTENSIONS } = await import('../gameserver/import-store.js');
      const result = await dialog.showOpenDialog(BrowserWindow.getFocusedWindow() ?? mainWindow, {
        title: 'Import server files',
        properties: ['openFile'],
        filters: [
          { name: 'Server files', extensions: [...IMPORT_EXTENSIONS] },
          { name: 'All files', extensions: ['*'] },
        ],
      });
      if (result.canceled || !result.filePaths[0]) return { cancelled: true as const };
      try {
        const scan = await serverManager.stageUserImport(String(moduleId || ''), result.filePaths[0]);
        return { cancelled: false as const, ...scan };
      } catch (err) {
        const reason = err && typeof err === 'object' && 'reason' in err
          ? String((err as { reason: string }).reason)
          : 'extract-failed';
        return { cancelled: false as const, error: reason, detail: err instanceof Error ? err.message : String(err) };
      }
    }
  ));
  ipcMain.handle('rooms:srvDiscardImport', wrapHandler('rooms:srvDiscardImport',
    async (_event, stagingId: string) => {
      serverManager.discardUserImport(String(stagingId || ''));
      return { ok: true };
    }
  ));
  ipcMain.handle('rooms:srvCreateImported', wrapHandler('rooms:srvCreateImported',
    async (_event, roomId: string, moduleId: string, stagingId: string, candidateId: string, name?: string, javaMajor?: number) =>
      serverManager.createFromImport({
        roomId: String(roomId || ''),
        moduleId: String(moduleId || ''),
        stagingId: String(stagingId || ''),
        candidateId: String(candidateId || ''),
        ...(typeof name === 'string' && name.trim() ? { name } : {}),
        ...(Number.isInteger(javaMajor) ? { javaMajor: Number(javaMajor) } : {}),
      })
  ));
  ipcMain.handle('rooms:srvDelete', wrapHandler('rooms:srvDelete',
    async (_event, instanceId: string, deleteFiles: unknown) => {
      await serverManager.deleteInstance(String(instanceId || ''), { deleteFiles: deleteFiles === true });
      return { ok: true };
    }
  ));
  ipcMain.handle('rooms:srvStart', wrapHandler('rooms:srvStart',
    async (_event, instanceId: string) => serverManager.start(String(instanceId || ''))
  ));
  ipcMain.handle('rooms:srvStop', wrapHandler('rooms:srvStop',
    async (_event, instanceId: string) => serverManager.stop(String(instanceId || ''))
  ));
  ipcMain.handle('rooms:srvRestart', wrapHandler('rooms:srvRestart',
    async (_event, instanceId: string) => serverManager.restart(String(instanceId || ''))
  ));
  ipcMain.handle('rooms:srvInstall', wrapHandler('rooms:srvInstall',
    async (_event, instanceId: string) => { await serverManager.install(String(instanceId || '')); return { ok: true }; }
  ));
  ipcMain.handle('rooms:srvCancelInstall', wrapHandler('rooms:srvCancelInstall',
    async (_event, instanceId: string) => { serverManager.cancelInstall(String(instanceId || '')); return { ok: true }; }
  ));
  // Two calls, not one: checking re-resolves the catalog and reports, applying
  // reinstalls. A single "update" button that did both would swap the build under
  // a running world on a mis-click.
  ipcMain.handle('rooms:srvCheckUpdate', wrapHandler('rooms:srvCheckUpdate',
    async (_event, instanceId: string) => serverManager.checkForUpdate(String(instanceId || ''))
  ));
  ipcMain.handle('rooms:srvApplyUpdate', wrapHandler('rooms:srvApplyUpdate',
    async (_event, instanceId: string) => { await serverManager.applyUpdate(String(instanceId || '')); return { ok: true }; }
  ));
  ipcMain.handle('rooms:srvCommand', wrapHandler('rooms:srvCommand',
    async (_event, instanceId: string, command: string, roomId?: string) =>
      serverManager.sendCommand(
        String(instanceId || ''),
        String(command ?? ''),
        typeof roomId === 'string' ? roomId : undefined,
      )
  ));
  ipcMain.handle('rooms:srvClearFailure', wrapHandler('rooms:srvClearFailure',
    async (_event, instanceId: string) => { serverManager.clearFailure(String(instanceId || '')); return { ok: true }; }
  ));
  ipcMain.handle('rooms:srvSetAutoRestart', wrapHandler('rooms:srvSetAutoRestart',
    async (_event, instanceId: string, enabled: unknown) => {
      serverManager.setAutoRestart(String(instanceId || ''), enabled !== false);
      return { ok: true };
    }
  ));
  ipcMain.handle('rooms:srvGetConfig', wrapHandler('rooms:srvGetConfig',
    async (_event, instanceId: string) => serverManager.getConfig(String(instanceId || ''))
  ));
  ipcMain.handle('rooms:srvSaveConfig', wrapHandler('rooms:srvSaveConfig',
    async (_event, instanceId: string, values: unknown) => {
      const clean: Record<string, string> = {};
      if (values && typeof values === 'object') {
        for (const [k, v] of Object.entries(values as Record<string, unknown>)) clean[k] = String(v ?? '');
      }
      serverManager.saveConfig(String(instanceId || ''), clean);
      return { ok: true };
    }
  ));
  ipcMain.handle('rooms:srvOpenFolder', wrapHandler('rooms:srvOpenFolder',
    async (_event, instanceId: string) => {
      await shell.openPath(serverManager.openInstanceFolder(String(instanceId || '')));
      return { ok: true };
    }
  ));
  ipcMain.handle('rooms:srvConsole', wrapHandler('rooms:srvConsole',
    async (_event, instanceId: string, after: unknown, roomId?: string) => serverManager.consoleSnapshot(
      String(instanceId || ''),
      Number.isFinite(Number(after)) ? Number(after) : 0,
      typeof roomId === 'string' ? roomId : undefined,
    )
  ));
  // Console tail. Exactly ONE instance is streamed at a time, and only while a
  // panel asked for it: a chatty modded server emits thousands of lines a minute
  // and pushing that to a renderer nobody is looking at is pure waste.
  ipcMain.handle('rooms:srvWatchConsole', wrapHandler('rooms:srvWatchConsole',
    async (event, instanceId: string | null) => {
      watchConsole(event.sender, typeof instanceId === 'string' && instanceId ? instanceId : null);
      return { ok: true };
    }
  ));

  ipcMain.handle('rooms:srvContent', wrapHandler('rooms:srvContent',
    async (_event, instanceId: string) => serverManager.contentState(String(instanceId || ''))
  ));
  ipcMain.handle('rooms:srvSetContentFolder', wrapHandler('rooms:srvSetContentFolder',
    async (_event, instanceId: string, slotId: string, folderId: string) => {
      serverManager.setContentFolder(String(instanceId || ''), String(slotId || ''), String(folderId ?? ''));
      return { ok: true };
    }
  ));
  ipcMain.handle('rooms:srvClearContentFolder', wrapHandler('rooms:srvClearContentFolder',
    async (_event, instanceId: string, slotId: string) => {
      serverManager.clearContentFolder(String(instanceId || ''), String(slotId || ''));
      return { ok: true };
    }
  ));
  ipcMain.handle('rooms:srvSyncContent', wrapHandler('rooms:srvSyncContent',
    async (_event, instanceId: string) => serverManager.syncContent(String(instanceId || ''))
  ));
  ipcMain.handle('rooms:srvConsentContent', wrapHandler('rooms:srvConsentContent',
    async (_event, hashes: unknown) => {
      const list = Array.isArray(hashes) ? hashes.filter((h): h is string => typeof h === 'string') : [];
      serverManager.consentContent(list);
      return { ok: true };
    }
  ));
  ipcMain.handle('rooms:srvRoomFolders', wrapHandler('rooms:srvRoomFolders',
    async (_event, roomId: string) => roomManager.listRoomFolders(String(roomId || ''))
  ));

  ipcMain.handle('rooms:srvSchedule', wrapHandler('rooms:srvSchedule',
    async (_event, instanceId: string) => serverManager.scheduleState(String(instanceId || ''))
  ));
  ipcMain.handle('rooms:srvSetScheduleEnabled', wrapHandler('rooms:srvSetScheduleEnabled',
    async (_event, instanceId: string, enabled: boolean) => {
      serverManager.setScheduleEnabled(String(instanceId || ''), enabled === true);
      return { ok: true };
    }
  ));
  ipcMain.handle('rooms:srvSaveSchedule', wrapHandler('rooms:srvSaveSchedule',
    async (_event, instanceId: string, rules: unknown) => {
      serverManager.saveSchedule(String(instanceId || ''), rules);
      return { ok: true };
    }
  ));
  ipcMain.handle('rooms:srvAccess', wrapHandler('rooms:srvAccess',
    async (_event, instanceId: string) => serverManager.accessState(String(instanceId || ''))
  ));
  ipcMain.handle('rooms:srvGrantOperator', wrapHandler('rooms:srvGrantOperator',
    async (_event, instanceId: string, memberId: string) => {
      serverManager.grantOperatorAccess(String(instanceId || ''), String(memberId || ''));
      return { ok: true };
    }
  ));
  ipcMain.handle('rooms:srvRevokeOperator', wrapHandler('rooms:srvRevokeOperator',
    async (_event, instanceId: string, memberId: string) => {
      serverManager.revokeOperatorAccess(String(instanceId || ''), String(memberId || ''));
      return { ok: true };
    }
  ));

  ipcMain.handle('rooms:srvBackups', wrapHandler('rooms:srvBackups',
    async (_event, instanceId: string) => serverManager.backupState(String(instanceId || ''))
  ));
  ipcMain.handle('rooms:srvHealth', wrapHandler('rooms:srvHealth',
    async (_event, instanceId: string, roomId?: string) => serverManager.healthState(String(instanceId || ''), String(roomId || ''))
  ));
  ipcMain.handle('rooms:srvQueryTicks', wrapHandler('rooms:srvQueryTicks',
    async (_event, instanceId: string) => serverManager.queryTicks(String(instanceId || ''))
  ));
  ipcMain.handle('rooms:srvCreateBackup', wrapHandler('rooms:srvCreateBackup',
    async (_event, instanceId: string, label: unknown, kind: unknown) =>
      serverManager.createBackup(String(instanceId || ''), typeof label === 'string' ? label : undefined, kind === 'server' ? 'server' : 'world')
  ));
  ipcMain.handle('rooms:srvRestoreBackup', wrapHandler('rooms:srvRestoreBackup',
    async (_event, instanceId: string, backupId: string) => {
      await serverManager.restoreBackup(String(instanceId || ''), String(backupId || ''));
      return { ok: true };
    }
  ));
  ipcMain.handle('rooms:srvDeleteBackup', wrapHandler('rooms:srvDeleteBackup',
    async (_event, instanceId: string, backupId: string) => {
      await serverManager.removeBackup(String(instanceId || ''), String(backupId || ''));
      return { ok: true };
    }
  ));
  ipcMain.handle('rooms:srvOpenBackups', wrapHandler('rooms:srvOpenBackups',
    async (_event, instanceId: string) => {
      await shell.openPath(serverManager.openBackupsFolder(String(instanceId || '')));
      return { ok: true };
    }
  ));
  ipcMain.handle('rooms:srvPlayers', wrapHandler('rooms:srvPlayers',
    async (_event, instanceId: string) => serverManager.playersState(String(instanceId || ''))
  ));
  ipcMain.handle('rooms:srvSavePlayers', wrapHandler('rooms:srvSavePlayers',
    async (_event, instanceId: string, patch: unknown) => {
      const p = (patch && typeof patch === 'object') ? patch as Record<string, unknown> : {};
      serverManager.savePlayers(String(instanceId || ''), {
        // Passed through whole, not narrowed to uuid+name: a ban entry carries
        // the server's own `expires`/`reason`, and this write replaces the file.
        ...(Array.isArray(p.whitelist) ? { whitelist: p.whitelist as MinecraftPlayerEntry[] } : {}),
        ...(Array.isArray(p.banned) ? { banned: p.banned as MinecraftPlayerEntry[] } : {}),
        ...(p.whitelistEnabled === true || p.whitelistEnabled === false ? { whitelistEnabled: p.whitelistEnabled } : {}),
      });
      return { ok: true };
    }
  ));
  ipcMain.handle('rooms:srvSetUseSystemJava', wrapHandler('rooms:srvSetUseSystemJava',
    async (_event, instanceId: string, enabled: boolean) => {
      serverManager.setUseSystemJava(String(instanceId || ''), enabled === true);
      return { ok: true };
    }
  ));
  ipcMain.handle('rooms:srvSetContentAutoSync', wrapHandler('rooms:srvSetContentAutoSync',
    async (_event, instanceId: string, enabled: boolean) => {
      serverManager.setContentAutoSync(String(instanceId || ''), enabled === true);
      return { ok: true };
    }
  ));
  ipcMain.handle('rooms:srvSystemJava', wrapHandler('rooms:srvSystemJava',
    async () => serverManager.systemJavaInfo()
  ));

  ipcMain.handle('rooms:setActiveRoom', wrapHandler('rooms:setActiveRoom',
    async (_event, roomId: string | null) => roomManager.setActiveRoom(roomId ?? null)
  ));

  ipcMain.handle('rooms:createFolder', wrapHandler('rooms:createFolder',
    async (_event, roomId: string, name: string, icon: string, color: string, parentId?: string) => roomManager.createFolder(roomId, name, icon, color, typeof parentId === 'string' && parentId ? parentId : undefined)
  ));

  ipcMain.handle('rooms:updateFolder', wrapHandler('rooms:updateFolder',
    async (_event, roomId: string, folderId: string, patch: { name?: string; icon?: string; color?: string; parentId?: string | null }) => roomManager.updateFolder(roomId, folderId, patch || {})
  ));

  ipcMain.handle('rooms:deleteFolder', wrapHandler('rooms:deleteFolder',
    async (_event, roomId: string, folderId: string) => roomManager.deleteFolder(roomId, folderId)
  ));

  ipcMain.handle('rooms:assignFile', wrapHandler('rooms:assignFile',
    async (_event, roomId: string, fileId: string, folderId: string | null) => roomManager.assignFile(roomId, fileId, folderId ?? null)
  ));
  ipcMain.handle('rooms:assignFiles', wrapHandler('rooms:assignFiles',
    async (_event, roomId: string, fileIds: string[], folderId: string | null) =>
      roomManager.assignFiles(roomId, Array.isArray(fileIds) ? fileIds : [], folderId ?? null)
  ));
  ipcMain.handle('rooms:setFolderAutoFetch', wrapHandler('rooms:setFolderAutoFetch',
    async (_event, roomId: string, folderId: string, mode: boolean | null) =>
      roomManager.setFolderAutoFetch(roomId, String(folderId || ''), mode === true ? true : mode === false ? false : null)
  ));

  ipcMain.handle('rooms:setAutoFetch', wrapHandler('rooms:setAutoFetch',
    async (_event, roomId: string, autoFetch: boolean) => roomManager.setAutoFetch(roomId, !!autoFetch)
  ));

  ipcMain.handle('rooms:setNotifyMuted', wrapHandler('rooms:setNotifyMuted',
    async (_event, roomId: string, muted: boolean) => roomManager.setNotifyMuted(roomId, !!muted)
  ));
  ipcMain.handle('rooms:setNotifyMode', wrapHandler('rooms:setNotifyMode', async (_event, roomId: string, mode: import('../../shared/room-chat-tools').RoomNotifyMode) => {
    validateRoomId(roomId);
    if (!['all', 'mentions', 'off'].includes(mode)) throw new Error('Invalid room notification mode');
    return roomManager.setNotifyMode(roomId, mode);
  }));

  ipcMain.handle('rooms:fetchFile', wrapHandler('rooms:fetchFile',
    async (_event, roomId: string, fileId: string) => roomManager.fetchFile(roomId, fileId)
  ));
  ipcMain.handle('rooms:approveRoomFiles', wrapHandler('rooms:approveRoomFiles', async (_event, roomId: string, fileIds: string[]) => {
    validateRoomId(roomId);
    if (!Array.isArray(fileIds) || fileIds.length > ROOM_FILE_LIMIT) throw Error('Invalid file approval selection');
    fileIds.forEach(validateFileId);
    return roomManager.approveRoomFiles(roomId, fileIds);
  }));
  ipcMain.handle('rooms:reviewRoomFileScan', wrapHandler('rooms:reviewRoomFileScan', async (_event, roomId: string, fileId: string, allowUnscanned: unknown) => {
    validateRoomId(roomId); validateFileId(fileId);
    return roomManager.reviewRoomFileScan(roomId, fileId, allowUnscanned === true);
  }));
  ipcMain.handle('rooms:pauseReceive', wrapHandler('rooms:pauseReceive',
    async (_event, roomId: string, fileId: string) => roomManager.pauseReceive(roomId, fileId)
  ));
  ipcMain.handle('rooms:prioritizeReceive', wrapHandler('rooms:prioritizeReceive',
    async (_event, roomId: string, fileId: string) => roomManager.prioritizeReceive(roomId, fileId)
  ));
  ipcMain.handle('rooms:retryDecrypt', wrapHandler('rooms:retryDecrypt',
    async (_event, roomId: string, fileId: string) => roomManager.retryDecrypt(roomId, fileId)
  ));

  ipcMain.handle('rooms:setLimits', wrapHandler('rooms:setLimits',
    async (_event, roomId: string, upKbps: number, downKbps: number) => roomManager.setLimits(roomId, upKbps, downKbps)
  ));

  ipcMain.handle('rooms:setMuted', wrapHandler('rooms:setMuted',
    async (_event, roomId: string, memberId: string, muted: boolean) => roomManager.setMuted(roomId, memberId, !!muted)
  ));

  ipcMain.handle('rooms:kick', wrapHandler('rooms:kick',
    async (_event, roomId: string, memberId: string) => roomManager.kick(roomId, memberId)
  ));

  ipcMain.handle('rooms:transferOwner', wrapHandler('rooms:transferOwner',
    async (_event, roomId: string, memberId: string) => roomManager.transferOwner(roomId, memberId)
  ));

  ipcMain.handle('rooms:rotateKey', wrapHandler('rooms:rotateKey',
    async (_event, roomId: string) => { validateRoomId(roomId); return roomManager.rotateKey(roomId); }
  ));
  ipcMain.handle('rooms:setKeyRotation', wrapHandler('rooms:setKeyRotation',
    async (_event, roomId: string, plan: import('../../shared/room-key-rotation').RoomKeyRotationPlan | null) => {
      validateRoomId(roomId); return roomManager.setKeyRotation(roomId, plan);
    }
  ));

  ipcMain.handle('rooms:sendChat', wrapHandler('rooms:sendChat',
    async (event, roomId: string, text: string, replyTo?: string, messageId?: string) => {
      // Rate limiting
      const key = createWebContentsKey('rooms:sendChat', event.sender.id);
      globalRateLimiter.checkOrThrow(key, RATE_LIMITS.SEND_CHAT.maxRequests, RATE_LIMITS.SEND_CHAT.windowMs);

      // Validate
      validateRoomId(roomId);
      validateChatMessage(text);
      if (replyTo) {
        validateFileId(replyTo); // Message IDs follow same format
      }

      if (messageId !== undefined && (typeof messageId !== 'string' || !/^[a-f0-9]{32}$/.test(messageId))) throw new Error('Invalid chat message ID');
      return roomManager.sendChat(roomId, text, replyTo ? String(replyTo) : undefined, messageId);
    }
  ));

  ipcMain.handle('rooms:chatDraft', wrapHandler('rooms:chatDraft', async (_event, roomId: string) => {
    validateRoomId(roomId); return roomManager.chatDraft(roomId);
  }));
  ipcMain.handle('rooms:saveChatDraft', wrapHandler('rooms:saveChatDraft', async (_event, roomId: string, draft: import('../../shared/types').RoomChatDraft) => {
    validateRoomId(roomId); return roomManager.saveChatDraft(roomId, draft);
  }));

  ipcMain.handle('rooms:editChat', wrapHandler('rooms:editChat',
    async (event, roomId: string, msgId: string, text: string) => {
      // Rate limiting
      const key = createWebContentsKey('rooms:editChat', event.sender.id);
      globalRateLimiter.checkOrThrow(key, RATE_LIMITS.SEND_CHAT.maxRequests, RATE_LIMITS.SEND_CHAT.windowMs);

      // Validate
      validateRoomId(roomId);
      validateFileId(String(msgId || '')); // Message IDs follow same format
      validateChatMessage(text);

      return roomManager.editChat(roomId, String(msgId || ''), text);
    }
  ));

  ipcMain.handle('rooms:diskUsage', wrapHandler('rooms:diskUsage', async (event, roomId: string) => { externalSender(event); return roomManager.diskUsage(roomId); }));
  ipcMain.handle('rooms:cleanupCopies', wrapHandler('rooms:cleanupCopies', async (event, roomId: string, previewId: string, fileIds: string[]) => { externalSender(event); return roomManager.cleanupCopies(roomId, previewId, fileIds); }));
  ipcMain.handle('rooms:localHistory', wrapHandler('rooms:localHistory', async (event, roomId: string, kind: 'chat' | 'event', before?: string) => { externalSender(event); return roomManager.localHistory(roomId, kind, before); }));
  ipcMain.handle('rooms:setHistoryRetention', wrapHandler('rooms:setHistoryRetention', async (event, roomId: string, days: import('../../shared/room-local-data').RoomHistoryDays) => { externalSender(event); return roomManager.setHistoryRetention(roomId, days); }));

  // Portable backups are authenticated ciphertext. Passwords never enter IPC logs.
  let backupBusy = false;
  ipcMain.handle('rooms:exportIdentity', wrapHandler('rooms:exportIdentity', async (event, password: string, roomId?: string) => {
    externalSender(event); validateBackupPassword(password);
    if (backupBusy) throw new Error('Room backup is busy'); backupBusy = true;
    try {
      const result = await dialog.showSaveDialog(mainWindow, { title: t('dialog.exportRoomIdentity'), defaultPath: 'havvn-rooms.havvn-backup', filters: [{ name: 'Havvn encrypted backup', extensions: ['havvn-backup'] }] });
      if (result.canceled || !result.filePath) return { success: false };
      const bundle = db.exportRoomRecoveryBundle(roomId), encrypted = await sealRoomBackup(bundle, password);
      await writeRoomBackup(result.filePath, encrypted);
      log.info('Encrypted room identity exported', { rooms: bundle.rooms.length });
      return { success: true, path: result.filePath };
    } finally { backupBusy = false; }
  }));
  ipcMain.handle('rooms:importIdentity', wrapHandler('rooms:importIdentity', async (_event, password: string) => {
    validateBackupPassword(password);
    if (backupBusy) throw new Error('Room backup is busy'); backupBusy = true;
    try {
      if (db.getPersistedRooms().length) throw new Error('Restore into a profile with no joined rooms. Leave the current rooms first or use a fresh profile.');
      const result = await dialog.showOpenDialog(mainWindow, { title: t('dialog.importRoomIdentity'), properties: ['openFile'], filters: [{ name: 'Havvn encrypted backup', extensions: ['havvn-backup'] }] });
      if (result.canceled || !result.filePaths.length) return { success: false };
      const file = await fs.open(result.filePaths[0], 'r');
      let content: string;
      try {
        const stat = await file.stat(); if (!stat.isFile() || stat.size > ROOM_BACKUP_MAX_BYTES) throw new Error('Invalid or oversized room backup');
        const buffer = Buffer.alloc(stat.size + 1); let read = 0;
        while (read < buffer.length) { const result = await file.read(buffer, read, buffer.length - read, read); if (!result.bytesRead) break; read += result.bytesRead; }
        if (read > stat.size || read > ROOM_BACKUP_MAX_BYTES) throw new Error('Room backup changed or is too large');
        content = buffer.subarray(0, read).toString('utf8');
      }
      finally { await file.close(); }
      const decoded = await openRoomBackup(content, password);
      const settings = await db.getSettings();
      const base = path.join(settings.defaultDownloadDir || path.join(app.getPath('downloads'), 'Havvn'), 'Rooms');
      const { rooms } = db.importRoomRecoveryBundle(decoded, base);
      // Stop the old signing identity immediately. The restored rooms rejoin only after restart.
      roomManager.destroy();
      log.info('Encrypted room identity restored', { rooms });
      return { success: true, rooms };
    } finally { backupBusy = false; }
  }));

  // Custom theme sharing. Export writes the theme JSON to a file; import reads a
  // file and hands the raw parsed object back — the renderer runs validateTheme()
  // on it before it is stored or applied, so main stays a dumb file mover for
  // untrusted theme files.
  ipcMain.handle('themes:export', wrapHandler('themes:export',
    async (_event, theme: unknown, suggestedName?: string) => {
      const base = (suggestedName || 'theme').replace(/[^a-z0-9._-]+/gi, '-').slice(0, 60) || 'theme';
      // Parent to the focused window: the theme editor may live in its pop-out
      // on another monitor — the dialog should appear there, not over main.
      const result = await dialog.showSaveDialog(BrowserWindow.getFocusedWindow() ?? mainWindow, {
        title: t('dialog.exportTheme'),
        defaultPath: `${base}.havvn-theme.json`,
        filters: [{ name: t('dialog.filter.json'), extensions: ['json'] }],
      });
      if (result.canceled || !result.filePath) return { success: false };
      await fs.writeFile(result.filePath, JSON.stringify(theme, null, 2), 'utf-8');
      return { success: true, path: result.filePath };
    }
  ));

  ipcMain.handle('themes:import', wrapHandler('themes:import',
    async () => {
      const result = await dialog.showOpenDialog(BrowserWindow.getFocusedWindow() ?? mainWindow, {
        title: t('dialog.importTheme'),
        properties: ['openFile'],
        filters: [{ name: t('dialog.filter.json'), extensions: ['json'] }],
      });
      if (result.canceled || result.filePaths.length === 0) return { success: false };
      try {
        const content = await fs.readFile(result.filePaths[0], 'utf-8');
        return { success: true, data: JSON.parse(content) as unknown };
      } catch (e) {
        return { success: false, error: e instanceof Error ? e.message : String(e) };
      }
    }
  ));

  ipcMain.handle('downloads:getTorrentInfo', wrapHandler('downloads:getTorrentInfo',
    async (_event, params: { torrentPath?: string; magnetUri?: string }) => {
      return torrentManager.getTorrentInfo(params);
    }
  ));

  // Settings
  ipcMain.handle('settings:effective', wrapHandler('settings:effective',
    async () => torrentManager.getEffectiveSettings()
  ));

  ipcMain.handle('settings:get', wrapHandler('settings:get',
    async () => {
      return db.getSettings();
    }
  ));

  ipcMain.handle('settings:update', wrapHandler('settings:update',
    async (_event, settings) => {
      if (settings?.roomResources !== undefined) {
        const result = await roomManager.setResources(settings.roomResources);
        if (result.error) throw new Error('Room settings saved but not applied: ' + result.error);
        settings = { ...settings, roomResources: result.policy };
      }
      const updated = await db.updateSettings(settings);
      if (settings.resourceMode !== undefined) {
        const { getResourceModeService } = await import('../services/resource-mode.js');
        await getResourceModeService().refresh();
      }

      // Update torrent manager with new settings.
      //
      // Every field an engine can act on has to be listed here. A field left out
      // is not a no-op: it is a control that moves in the UI, persists to the DB
      // and never reaches the engine — which is exactly what the protocol
      // toggles and the alt-speed VALUES did. The native engine re-applies its
      // whole session from `this.settings` on each call, so an absent key means
      // it re-sends the stale one it already had.
      await torrentManager.updateSettings({
        defaultDownloadDir: updated.defaultDownloadDir,
        maxActiveDownloads: updated.maxActiveDownloads,
        maxDownKbps: updated.maxDownKbps,
        maxUpKbps: updated.maxUpKbps,
        // Alt ("turbo"/turtle) ceilings. The alt MODE has its own live path
        // (setAltSpeed); these are the values that mode switches to, and without
        // them a re-tuned turtle limit only took effect after a restart.
        altSpeedEnabled: updated.altSpeedEnabled,
        altDownKbps: updated.altDownKbps,
        altUpKbps: updated.altUpKbps,
        maxConnections: updated.maxConnections,
        maxConnectionsGlobal: updated.maxConnectionsGlobal,
        adaptiveUpload: updated.adaptiveUpload,
        // Protocol toggles. transmission applies all four live over RPC; the
        // webtorrent client reads them at construction and says so.
        enableDHT: updated.enableDHT,
        enablePEX: updated.enablePEX,
        enableLSD: updated.enableLSD,
        enableUtp: updated.enableUtp,
        // Seeding defaults. The ratio is a session key on the daemon; the time
        // limit is enforced per-torrent in the native stats tick, which reads
        // `this.settings.defaultSeedTimeLimitMinutes` — both were reading a
        // value frozen at engine start.
        defaultSeedRatioLimit: updated.defaultSeedRatioLimit,
        defaultSeedTimeLimitMinutes: updated.defaultSeedTimeLimitMinutes,
        // Auto-move on completion. Real on the webtorrent engine, which is what
        // this unblocks; the native engine has no implementation, so the fields
        // land in its settings and go unread — see the note in the commit.
        autoMoveEnabled: updated.autoMoveEnabled,
        autoMovePath: updated.autoMovePath,
        dohEnabled: updated.dohEnabled,
        dohTemplateId: updated.dohTemplateId,
        dohCustomTemplates: updated.dohCustomTemplates,
        encryption: updated.encryption,
        proxyEnabled: updated.proxyEnabled,
        proxyType: updated.proxyType,
        proxyHost: updated.proxyHost,
        proxyPort: updated.proxyPort,
        proxyUsername: updated.proxyUsername,
        proxyPassword: updated.proxyPassword,
      });

      // Restart the disk-space guard if its settings changed
      if (settings.diskGuardEnabled !== undefined || settings.diskGuardMinFreeMB !== undefined) {
        const { restartGuardFromConfig } = await import('../utils/disk-guard.js');
        await restartGuardFromConfig();
      }

      // Restart the clipboard magnet watcher when its toggle changes
      if (settings.clipboardWatchEnabled !== undefined) {
        const { restartClipboardWatcherFromConfig } = await import('../utils/clipboard-watcher.js');
        await restartClipboardWatcherFromConfig();
      }

      // Re-apply UPnP port forwarding if the toggle or the listening port changed.
      // (The port itself only takes effect after a restart, but re-running here
      // turns forwarding on/off live and re-maps when the user fixes the port.)
      if (settings.portForwarding !== undefined || settings.portMin !== undefined) {
        const { restartPortForwardingFromConfig } = await import('../utils/port-forwarding.js');
        await restartPortForwardingFromConfig(() => torrentManager.getListeningPort());
      }

      // Re-apply the active network-profile overlay so a manual base-setting change
      // (or toggling the feature) doesn't clobber the per-network override.
      const { applyForCurrentNetwork } = await import('../services/network-profiles.js');
      void applyForCurrentNetwork(true);

      return updated;
    }
  ));

  // Categories
  ipcMain.handle('categories:get', wrapHandler('categories:get',
    async () => {
      return db.getCategories();
    }
  ));

  ipcMain.handle('categories:add', wrapHandler('categories:add',
    async (_event, category: Omit<import('../../shared/types.js').Category, 'id'>) => {
      const added = await db.addCategory(category);
      notifyCategoriesChanged();
      return added;
    }
  ));

  ipcMain.handle('categories:update', wrapHandler('categories:update',
    async (_event, id: string, updates: Partial<import('../../shared/types.js').Category>) => {
      const updated = await db.updateCategory(id, updates);
      notifyCategoriesChanged();
      return updated;
    }
  ));

  ipcMain.handle('categories:delete', wrapHandler('categories:delete',
    async (_event, id: string) => {
      await db.deleteCategory(id);
      notifyCategoriesChanged();
    }
  ));

  ipcMain.handle('downloads:setCategory', wrapHandler('downloads:setCategory',
    async (_event, id: string, category: string | null) => {
      return db.setDownloadCategory(id, category);
    }
  ));

  // Scheduler
  ipcMain.handle('scheduler:get', wrapHandler('scheduler:get',
    async () => {
      return db.getScheduler();
    }
  ));

  ipcMain.handle('scheduler:update', wrapHandler('scheduler:update',
    async (_event, config: Partial<import('../../shared/types.js').SchedulerConfig>) => {
      const updated = await db.updateScheduler(config);
      await torrentManager.refreshEffectiveSettings();
      return updated;
    }
  ));

  // File dialogs
  ipcMain.handle('dialog:selectDirectory', wrapHandler('dialog:selectDirectory',
    async () => {
      const result = await dialog.showOpenDialog(mainWindow, {
        properties: ['openDirectory', 'createDirectory'],
      });

      if (result.canceled || result.filePaths.length === 0) {
        return null;
      }

      return result.filePaths[0];
    }
  ));

  ipcMain.handle('dialog:selectTorrentFile', wrapHandler('dialog:selectTorrentFile',
    async () => {
      const result = await dialog.showOpenDialog(mainWindow, {
        properties: ['openFile'],
        filters: [{ name: t('dialog.filter.torrent'), extensions: ['torrent'] }],
      });

      if (result.canceled || result.filePaths.length === 0) {
        return null;
      }

      const filePath = result.filePaths[0];
      const content = fsSync.readFileSync(filePath).toString('base64');

      return { path: filePath, content };
    }
  ));

  ipcMain.handle('dialog:selectTorrentFiles', wrapHandler('dialog:selectTorrentFiles', async event => {
    downloadRemovals.trusted(event);
    const result = await dialog.showOpenDialog(mainWindow, { properties: ['openFile', 'multiSelections'], filters: [{ name: t('dialog.filter.torrent'), extensions: ['torrent'] }] });
    if (result.canceled) return [];
    if (result.filePaths.length > 64) throw new Error(t('downloads.queue.limit').replace('{count}', '64'));
    return result.filePaths;
  }));

  // Generic showOpenDialog
  ipcMain.handle('dialog:showOpenDialog', wrapHandler('dialog:showOpenDialog',
    async (_event, options: { properties?: string[]; title?: string; defaultPath?: string; filters?: any[] }) => {
      const result = await dialog.showOpenDialog(mainWindow, options as any);
      return result;
    }
  ));

  // Generic showSaveDialog
  ipcMain.handle('dialog:showSaveDialog', wrapHandler('dialog:showSaveDialog',
    async (_event, options: { title?: string; defaultPath?: string; filters?: any[] }) => {
      const result = await dialog.showSaveDialog(mainWindow, options);
      return result;
    }
  ));

  // Shell operations
  ipcMain.handle('shell:openPath', wrapHandler('shell:openPath',
    async (_event, targetPath: string) => {
      // Basic validation: must be a non-empty string
      if (!targetPath || typeof targetPath !== 'string') {
        throw new Error('Invalid path');
      }
      // shell.openPath opens with the OS default application — safe, not arbitrary code execution
      return await shell.openPath(targetPath);
    }
  ));

  ipcMain.handle('shell:showItemInFolder', wrapHandler('shell:showItemInFolder',
    async (_event, path: string) => {
      shell.showItemInFolder(path);
    }
  ));

  // Cache management
  ipcMain.handle('cache:clear', wrapHandler('cache:clear',
    async () => {
      try {
        const session = mainWindow.webContents.session;
        await session.clearCache();
        await session.clearStorageData({
          storages: ['cachestorage', 'serviceworkers', 'indexdb'],
        });
        log.info('Cache cleared successfully');
        return { success: true };
      } catch (error) {
        log.error('Failed to clear cache', { error });
        throw new Error('Failed to clear cache');
      }
    }
  ));

  // Stats subscription - send via main window.
  // Skip sending when the window is hidden (e.g. minimized to tray): the renderer
  // can't display anything and would just waste IPC/CPU. Live values are still
  // kept in the main process and pushed on the next tick after the window shows.
  torrentManager.onStats((stats: DownloadStats[]) => {
    for (const download of stats) captureDownload(download);
    if (mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible()) {
      mainWindow.webContents.send('downloads:stats', stats);
    }
  });

  // Torrent-creation progress — created in the host, relayed to the renderer.
  torrentManager.onCreateProgress((progress) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('torrent:createProgress', progress);
    }
  });

  // Download completion — OS notification
  torrentManager.onComplete(({ id, name }) => {
    eventSources?.complete(id);
    void db.getDownloadById(id).then(download => {
      if (!download?.automation?.completed?.plan.notifyRules.length) showOsNotification(t('notify.downloadComplete.title'), t('notify.downloadComplete.body', { name }), { context: { kind: 'download-complete', downloadId: id } });
    }).catch(() => {});
  });

  // ===== Create Torrent =====
  
  // Get file/folder info (size, file count)
  ipcMain.handle('fs:getPathInfo', wrapHandler('fs:getPathInfo',
    async (_event, filePath: string) => {
      const stats = await fs.stat(filePath);
      
      if (stats.isDirectory()) {
        // Recursively get folder size and file count
        let totalSize = 0;
        let fileCount = 0;
        
        const walkDir = async (dir: string) => {
          const entries = await fs.readdir(dir, { withFileTypes: true });
          for (const entry of entries) {
            const fullPath = path.join(dir, entry.name);
            if (entry.isDirectory()) {
              await walkDir(fullPath);
            } else if (entry.isFile()) {
              const fileStats = await fs.stat(fullPath);
              totalSize += fileStats.size;
              fileCount++;
            }
          }
        };
        
        await walkDir(filePath);
        
        return {
          isDirectory: true,
          size: totalSize,
          fileCount,
          name: path.basename(filePath)
        };
      } else {
        return {
          isDirectory: false,
          size: stats.size,
          fileCount: 1,
          name: path.basename(filePath)
        };
      }
    }
  ));

  // Build a real (recursive) file tree for the given source paths, used by the
  // Create Torrent file picker so the user can exclude individual files.
  ipcMain.handle('fs:getFileTree', wrapHandler('fs:getFileTree',
    async (_event, sourcePaths: string[]) => {
      const MAX_ENTRIES = 5000; // guard against gigantic trees
      let count = 0;

      const build = async (p: string): Promise<import('../../shared/types.js').FsFileNode | null> => {
        if (count >= MAX_ENTRIES) return null;
        const stats = await fs.lstat(p);
        if (stats.isSymbolicLink() || (!stats.isFile() && !stats.isDirectory())) return null;
        // Count directories too: an empty-directory tree also needs a bound.
        count++;
        if (stats.isDirectory()) {
          const entries = await fs.readdir(p, { withFileTypes: true });
          const children: import('../../shared/types.js').FsFileNode[] = [];
          let dirSize = 0;
          for (const entry of entries) {
            if (count >= MAX_ENTRIES) break;
            const child = await build(path.join(p, entry.name));
            if (child) {
              children.push(child);
              dirSize += child.size;
            }
          }
          return { path: p, name: path.basename(p), size: dirSize, isDirectory: true, children };
        }
        return { path: p, name: path.basename(p), size: stats.size, isDirectory: false };
      };

      const roots: import('../../shared/types.js').FsFileNode[] = [];
      for (const sp of sourcePaths) {
        const node = await build(sp);
        if (node) roots.push(node);
      }
      return roots;
    }
  ));

  // Select files for torrent creation
  ipcMain.handle('dialog:selectFilesForTorrent', wrapHandler('dialog:selectFilesForTorrent',
    async () => {
      const result = await dialog.showOpenDialog(mainWindow, {
        properties: ['openFile', 'multiSelections'],
        title: t('dialog.selectFilesForTorrent'),
      });

      if (result.canceled || result.filePaths.length === 0) {
        return null;
      }

      return result.filePaths;
    }
  ));

  // Select folder for torrent creation
  ipcMain.handle('dialog:selectFolderForTorrent', wrapHandler('dialog:selectFolderForTorrent',
    async () => {
      const result = await dialog.showOpenDialog(mainWindow, {
        properties: ['openDirectory'],
        title: t('dialog.selectFolderForTorrent'),
      });

      if (result.canceled || result.filePaths.length === 0) {
        return null;
      }

      return result.filePaths[0];
    }
  ));

  // Select save path for torrent file
  ipcMain.handle('dialog:selectSaveTorrentPath', wrapHandler('dialog:selectSaveTorrentPath',
    async (_event, defaultName: string) => {
      const result = await dialog.showSaveDialog(mainWindow, {
        title: t('dialog.saveTorrentFile'),
        defaultPath: defaultName.endsWith('.torrent') ? defaultName : `${defaultName}.torrent`,
        filters: [{ name: t('dialog.filter.torrent'), extensions: ['torrent'] }],
      });

      if (result.canceled || !result.filePath) {
        return null;
      }

      return result.filePath;
    }
  ));

  // Create torrent file
  const torrentCreation = new TorrentCreationService(torrentManager, progress => {
    if (!mainWindow.isDestroyed() && !mainWindow.webContents.isDestroyed()) mainWindow.webContents.send('torrent:createProgress', progress);
  });
  ipcMain.handle('torrent:cancelCreate', wrapHandler('torrent:cancelCreate',
    (event, requestId: string) => torrentCreation.cancel(event.sender.id, requestId)
  ));
  ipcMain.handle('torrent:create', wrapHandler('torrent:create',
    (event, request: CreateTorrentRequest) => torrentCreation.create(event.sender.id, request)
  ));
  ipcMain.handle('torrent:retryCreatedSeed', wrapHandler('torrent:retryCreatedSeed',
    (event, seedRetryId: string) => torrentCreation.retrySeed(event.sender.id, seedRetryId)
  ));

  // Get default trackers
  ipcMain.handle('torrent:getDefaultTrackers', wrapHandler('torrent:getDefaultTrackers',
    async () => {
      return getDefaultTrackers();
    }
  ));

  // Privacy & Security handlers
  ipcMain.handle('privacy:checkVPN', wrapHandler('privacy:checkVPN',
    async () => {
      return await detectVPN();
    }
  ));

  // Live privacy dashboard: VPN detection + geo/ISP of the public IP, with a
  // leak flag. Only runs when the user opens the Privacy tab or hits Refresh.
  ipcMain.handle('privacy:getIpInfo', wrapHandler('privacy:getIpInfo',
    async () => {
      const { getIpInfo } = await import('../utils/index.js');
      return getIpInfo();
    }
  ));

  ipcMain.handle('privacy:openLogsFolder', wrapHandler('privacy:openLogsFolder',
    async () => {
      const dir = logger.getLogDir();
      if (dir) await shell.openPath(dir);
      return { ok: !!dir };
    }
  ));

  ipcMain.handle('privacy:clearLogs', wrapHandler('privacy:clearLogs',
    async () => {
      const removed = logger.clearLogs();
      return { removed };
    }
  ));

  // Live UPnP port-forwarding status for the Advanced settings panel.
  ipcMain.handle('network:getPortForwardStatus', wrapHandler('network:getPortForwardStatus',
    async () => {
      const { getPortForwarding } = await import('../utils/port-forwarding.js');
      return getPortForwarding().getStatus();
    }
  ));

  // Live adaptive-throttle / network-health snapshot for the Network settings panel.
  ipcMain.handle('network:getHealth', wrapHandler('network:getHealth',
    async () => torrentManager.getNetworkHealth()
  ));

  // What the running engine was BUILT with, so the Connection panel can tell a
  // changed transport toggle apart from an applied one. Deliberately not folded
  // into network:getHealth: that one is only polled while the adaptive throttle
  // is on, and the restart notice has to appear regardless of it.
  ipcMain.handle('network:getRunningTransport', wrapHandler('network:getRunningTransport',
    async () => torrentManager.getRunningTransport()
  ));

  // DNS-over-HTTPS resolver templates (built-in + custom) for the Network panel.
  ipcMain.handle('doh:getTemplates', wrapHandler('doh:getTemplates',
    async () => {
      const { getDohTemplates } = await import('../services/doh.js');
      return getDohTemplates();
    }
  ));
  ipcMain.handle('doh:addTemplate', wrapHandler('doh:addTemplate',
    async (_event, name: string, url: string) => {
      const { addDohTemplate } = await import('../services/doh.js');
      const tpl = await addDohTemplate(name, url);
      // A new custom resolver may be (or become) the active one — re-apply live.
      const s = await db.getSettings();
      await torrentManager.updateSettings({ dohCustomTemplates: s.dohCustomTemplates });
      return tpl;
    }
  ));
  ipcMain.handle('doh:deleteTemplate', wrapHandler('doh:deleteTemplate',
    async (_event, id: string) => {
      const { deleteDohTemplate } = await import('../services/doh.js');
      const res = await deleteDohTemplate(id);
      const s = await db.getSettings();
      await torrentManager.updateSettings({ dohTemplateId: s.dohTemplateId, dohCustomTemplates: s.dohCustomTemplates });
      return res;
    }
  ));
  ipcMain.handle('doh:test', wrapHandler('doh:test',
    async (_event, url: string) => {
      const { testDohResolver } = await import('../services/doh.js');
      return testDohResolver(url);
    }
  ));

  // Smart network profiles
  ipcMain.handle('netprofiles:current', wrapHandler('netprofiles:current',
    async () => {
      const { detectNetwork } = await import('../services/network-profiles.js');
      return detectNetwork();
    }
  ));
  ipcMain.handle('netprofiles:list', wrapHandler('netprofiles:list',
    async () => {
      const { getProfilesState } = await import('../services/network-profiles.js');
      return getProfilesState();
    }
  ));
  ipcMain.handle('netprofiles:save', wrapHandler('netprofiles:save',
    async (_event, profile: import('../../shared/types.js').NetworkProfile) => {
      const { saveProfile } = await import('../services/network-profiles.js');
      return saveProfile(profile);
    }
  ));
  ipcMain.handle('netprofiles:delete', wrapHandler('netprofiles:delete',
    async (_event, id: string) => {
      const { deleteProfile } = await import('../services/network-profiles.js');
      return deleteProfile(id);
    }
  ));

  ipcMain.handle('privacy:getConfig', wrapHandler('privacy:getConfig',
    async () => {
      return await db.getPrivacyConfig();
    }
  ));

  ipcMain.handle('privacy:isEncryptionAvailable', wrapHandler('privacy:isEncryptionAvailable',
    async () => {
      const { isEncryptionAvailable } = await import('../db/secrets.js');
      return isEncryptionAvailable();
    }
  ));

  ipcMain.handle('privacy:updateConfig', wrapHandler('privacy:updateConfig',
    async (_event, updates: Partial<any>) => {
      const result = await db.updatePrivacyConfig(updates);
      // Apply logging-related privacy changes live
      if (updates.disableLogs !== undefined || updates.sanitizeLogs !== undefined) {
        logger.setPrivacyOptions({
          disableFileLogging: result.disableLogs,
          sanitize: result.sanitizeLogs,
        });
      }
      // Restart the VPN guard when either of its toggles changes (kill-switch
      // reacts live; the engine bind applies on restart but the monitor arms now)
      if (updates.vpnKillSwitch !== undefined || updates.vpnBindEngine !== undefined) {
        const { restartGuardFromConfig } = await import('../utils/vpn-guard.js');
        await restartGuardFromConfig();
      }
      return result;
    }
  ));

  // Engine VPN-bind status: what the running engine is actually doing (host
  // mirror — the engine re-reads the toggle on every host spawn, so this stays
  // truthful even across a mid-session crash-respawn) plus the persisted
  // toggle. The renderer diffs the two for its restart-pending banner.
  ipcMain.handle('privacy:getVpnBindStatus', wrapHandler('privacy:getVpnBindStatus',
    async () => ({
      running: getTorrentManager().getVpnBindStatus(),
      configured: (await db.getPrivacyConfig()).vpnBindEngine === true,
    })
  ));

  ipcMain.handle('privacy:clearAllData', wrapHandler('privacy:clearAllData',
    async () => {
      await db.clearAllData();
      return { success: true };
    }
  ));
  // === System Settings ===

  // Auto-launch
  ipcMain.handle('app:setAutoLaunch', wrapHandler('app:setAutoLaunch',
    async (_event, enabled: boolean) => {
      // Register under a friendly name ("Havvn") instead of the raw
      // executable, so Task Manager / Startup lists it as Havvn rather
      // than electron.exe. The launch argument starts the app minimised to tray.
      if (typeof enabled !== 'boolean') throw new Error('Invalid autostart setting');
      setAutoLaunch(enabled);

      await db.updateSettings({ autoLaunch: enabled } as any);
      log.info('Auto-launch setting changed', { enabled });
      return { success: true };
    }
  ));

  ipcMain.handle('app:getAutoLaunch', wrapHandler('app:getAutoLaunch',
    async () => {
      // The persisted preference is the source of truth. Reading the OS login
      // item back is unreliable on Windows when it was registered under a custom
      // name ("Havvn"): getLoginItemSettings() without that name reports
      // openAtLogin=false even though the registry entry exists, which made the
      // toggle reset itself on every revisit. The actual OS login item is applied
      // from this setting on startup (see main.ts) and updated on every toggle.
      const settings = await db.getSettings();
      return settings.autoLaunch ?? false;
    }
  ));

  // App version (single source of truth: package.json via Electron)
  ipcMain.handle('app:getVersion', wrapHandler('app:getVersion',
    async () => app.getVersion()
  ));

  // Relaunch the app (engine switch etc.). app.quit() — not exit() — so the
  // normal shutdown path (cleanup, sidecar stop, DB flush) still runs.
  ipcMain.handle('app:relaunch', wrapHandler('app:relaunch',
    async () => {
      app.relaunch();
      app.quit();
      return { ok: true };
    }
  ));

  // Use the cached boot environment, including native-binary fallback, so a
  // pending settings choice does not change the engine reported for this run.
  ipcMain.handle('app:getRunningEngine', wrapHandler('app:getRunningEngine',
    async () => (await torrentManager.getEngineCapabilities()).engine
  ));

  // Default client
  ipcMain.handle('app:isDefaultClient', wrapHandler('app:isDefaultClient',
    async () => {
      // Check both magnet: and .torrent association
      return app.isDefaultProtocolClient('magnet');
    }
  ));

  ipcMain.handle('app:setDefaultClient', wrapHandler('app:setDefaultClient',
    async () => {
      // Register magnet: protocol via Electron API
      const success = app.setAsDefaultProtocolClient('magnet');

      // Also register .torrent file association with custom icon via reg.exe
      if (process.platform === 'win32') {
        try {
          const exePath = app.getPath('exe');
          const exeDir = path.dirname(exePath);
          const iconPath = path.join(exeDir, 'icon2.ico');
          const execFileAsync = promisify(execFile);

          // Register the file type class
          const regCmds: [string, string[]][] = [
            ['reg', ['add', 'HKCU\\Software\\Classes\\.torrent', '/ve', '/d', 'Havvn.file', '/f']],
            ['reg', ['add', 'HKCU\\Software\\Classes\\.torrent', '/v', 'Content Type', '/d', 'application/x-bittorrent', '/f']],
            ['reg', ['add', 'HKCU\\Software\\Classes\\Havvn.file', '/ve', '/d', 'BitTorrent Document', '/f']],
            ['reg', ['add', 'HKCU\\Software\\Classes\\Havvn.file\\DefaultIcon', '/ve', '/d', `${iconPath},0`, '/f']],
            ['reg', ['add', 'HKCU\\Software\\Classes\\Havvn.file\\shell\\open\\command', '/ve', '/d', `"${exePath}" "%1"`, '/f']],
          ];

          for (const [cmd, args] of regCmds) {
            try { await execFileAsync(cmd, args); } catch (e) { /* non-fatal */ }
          }

          // Notify Windows shell to refresh icon cache
          try {
            await execFileAsync('powershell', [
              '-NoProfile', '-Command',
              `Add-Type -TypeDefinition 'using System.Runtime.InteropServices; public class Shell { [DllImport("shell32.dll")] public static extern void SHChangeNotify(int wEventId, int uFlags, IntPtr dwItem1, IntPtr dwItem2); }'; [Shell]::SHChangeNotify(0x08000000, 0, [IntPtr]::Zero, [IntPtr]::Zero)`
            ]);
          } catch (_) { /* non-fatal */ }

          log.info('Registered .torrent file association with icon2.ico');
        } catch (err) {
          log.warn('Failed to register file association via reg.exe', { err });
        }
      }

      log.info('Set as default torrent client', { success });
      return { success };
    }
  ));

  // Close-to-tray live update (no restart needed)
  ipcMain.handle('app:setCloseToTray', wrapHandler('app:setCloseToTray',
    async (_event, enabled: boolean) => {
      await db.updateSettings({ closeToTray: enabled } as any);
      log.info('Close-to-tray setting changed', { enabled });
      return { success: true };
    }
  ));

  // Minimize-to-tray live update (no restart needed)
  ipcMain.handle('app:setMinimizeToTray', wrapHandler('app:setMinimizeToTray',
    async (_event, enabled: boolean) => {
      await db.updateSettings({ minimizeToTray: enabled } as any);
      log.info('Minimize-to-tray setting changed', { enabled });
      return { success: true };
    }
  ));

  registerSettingsTransferIpc(() => mainWindow);

  // App Statistics
  ipcMain.handle('stats:getAppStats', wrapHandler('stats:getAppStats',
    async () => {
      return db.getAppStatistics();
    }
  ));

  // ============================================================
  // Priority 1: New Torrent Engine Features
  // ============================================================

  ipcMain.handle('downloads:setSequential', wrapHandler('downloads:setSequential',
    async (_event, id: string, enabled: boolean) => {
      validateDownloadId(id);
      if (typeof enabled !== 'boolean') throw new Error('Sequential download must be a boolean');
      await torrentManager.setSequentialDownload(id, enabled);
    }
  ));

  ipcMain.handle('downloads:setFilePriority', wrapHandler('downloads:setFilePriority',
    async (_event, id: string, fileIndex: number, priority: FilePriority) => {
      validateDownloadId(id);
      if (!Number.isSafeInteger(fileIndex) || fileIndex < 0 || !['skip', 'low', 'normal', 'high'].includes(priority)) {
        throw new Error('Invalid file index or priority');
      }
      await torrentManager.setFilePriority(id, fileIndex, priority);
    }
  ));

  ipcMain.handle('downloads:setSeedRatio', wrapHandler('downloads:setSeedRatio',
    async (_event, id: string, ratio: number) => {
      validateDownloadId(id);
      validateSeedLimit(ratio);
      await torrentManager.setSeedRatioLimit(id, ratio);
    }
  ));

  ipcMain.handle('downloads:setSeedTime', wrapHandler('downloads:setSeedTime',
    async (_event, id: string, minutes: number) => {
      validateDownloadId(id);
      validateSeedLimit(minutes, true);
      await torrentManager.setSeedTimeLimit(id, minutes);
    }
  ));

  // Per-torrent connected peers (Peers tab)
  ipcMain.handle('downloads:getPeers', wrapHandler('downloads:getPeers',
    async (_event, id: string) => {
      return torrentManager.getPeers(id);
    }
  ));

  ipcMain.handle('downloads:banPeer', wrapHandler('downloads:banPeer',
    async (_event, address: string, persist: boolean) => {
      const ipNum = peerHostToIPv4(String(address || ''));
      if (ipNum === null) {
        throw new TorrentError('Peer address is not IPv4', 'INVALID_PEER');
      }
      const blSvc = getIPBlocklistService();
      try {
        blSvc.banIPv4(ipNum, !!persist);
      } catch (err) {
        if (err instanceof Error && err.message === 'BAN_LIMIT') {
          throw new TorrentError('Manual ban list is full', 'BAN_LIMIT');
        }
        throw err;
      }
      await torrentManager.applyIpBlocklist(blSvc.getRanges());
    }
  ));

  // Aggregated swarm geography for the live world map (all active torrents).
  ipcMain.handle('swarm:getGeo', wrapHandler('swarm:getGeo',
    async () => {
      return torrentManager.getSwarmGeo();
    }
  ));

  // Tracker management
  ipcMain.handle('downloads:getTrackers', wrapHandler('downloads:getTrackers',
    async (_event, id: string) => {
      return torrentManager.getTrackers(id);
    }
  ));

  ipcMain.handle('downloads:addTracker', wrapHandler('downloads:addTracker',
    async (event, id: string, url: string) => {
      // Rate limiting
      const key = createWebContentsKey('downloads:addTracker', event.sender.id);
      globalRateLimiter.checkOrThrow(key, RATE_LIMITS.ADD_DOWNLOAD.maxRequests, RATE_LIMITS.ADD_DOWNLOAD.windowMs);

      // Validate inputs
      validateDownloadId(id);
      validateTrackerUrl(url);

      return await torrentManager.addTracker(id, url);
    }
  ));

  ipcMain.handle('downloads:removeTracker', wrapHandler('downloads:removeTracker',
    async (event, id: string, url: string) => {
      // Validate inputs
      validateDownloadId(id);
      validateTrackerRemoval(url);

      return await torrentManager.removeTracker(id, url);
    }
  ));

  ipcMain.handle('downloads:reannounce', wrapHandler('downloads:reannounce',
    async (event, id: string) => {
      // Validate
      validateDownloadId(id);
      await torrentManager.reannounceDownload(id);
    }
  ));

  ipcMain.handle('downloads:getPieces', wrapHandler('downloads:getPieces',
    async (event, id: string) => {
      // Validate
      validateDownloadId(id);
      return torrentManager.getPieces(id);
    }
  ));

  ipcMain.handle('downloads:setLocation', wrapHandler('downloads:setLocation',
    async (event, id: string, location: string, move: boolean) => {
      // Validate inputs
      validateDownloadId(id);
      const validatedLocation = validateDownloadPath(String(location || ''));

      await torrentManager.setDownloadLocation(id, validatedLocation, !!move);
    }
  ));

  // Watch folder
  ipcMain.handle('watchFolder:getStatus', wrapHandler('watchFolder:getStatus',
    async () => {
      const wf = getWatchFolderService();
      return { active: wf.isActive, path: wf.currentPath };
    }
  ));

  ipcMain.handle('watchFolder:set', wrapHandler('watchFolder:set',
    async (_event, folderPath: string, enabled: boolean, deleteAfterAdd: boolean) => {
      const wf = getWatchFolderService();
      if (enabled && folderPath) {
        wf.start(folderPath, deleteAfterAdd);
      } else {
        wf.stop();
      }
      // Persist to settings
      await db.updateSettings({
        watchFolderEnabled: enabled,
        watchFolderPath: folderPath,
        watchFolderDeleteAfterAdd: deleteAfterAdd,
      });
    }
  ));

  // ============================================================
  // Priority 2: RSS
  // ============================================================

  ipcMain.handle('rss:getFeeds', wrapHandler('rss:getFeeds',
    async () => db.getRSSFeeds()
  ));

  ipcMain.handle('rss:addFeed', wrapHandler('rss:addFeed',
    async (_event, feed) => {
      const rss = getRSSService();
      return rss.addFeed(feed);
    }
  ));

  ipcMain.handle('rss:updateFeed', wrapHandler('rss:updateFeed',
    async (_event, id: string, updates) => {
      const rss = getRSSService();
      return rss.updateFeed(id, updates);
    }
  ));

  ipcMain.handle('rss:removeFeed', wrapHandler('rss:removeFeed',
    async (_event, id: string) => {
      const rss = getRSSService();
      await rss.removeFeed(id);
    }
  ));

  ipcMain.handle('rss:checkFeed', wrapHandler('rss:checkFeed',
    async (_event, id: string) => {
      const rss = getRSSService();
      return rss.checkFeed(id);
    }
  ));

  ipcMain.handle('rss:checkAll', wrapHandler('rss:checkAll',
    async () => {
      const rss = getRSSService();
      await rss.checkAllFeeds();
    }
  ));

  ipcMain.handle('rss:getItems', wrapHandler('rss:getItems',
    async (_event, feedId: string) => db.getRSSItems(feedId)
  ));

  ipcMain.handle('rss:markDownloaded', wrapHandler('rss:markDownloaded',
    async (_event, guid: string) => db.markRSSItemDownloaded(guid)
  ));

  ipcMain.handle('rss:clearItems', wrapHandler('rss:clearItems',
    async (_event, feedId?: string, onlyDownloaded?: boolean) => {
      const removed = await db.clearRSSItems(feedId, onlyDownloaded);
      return { removed };
    }
  ));

  ipcMain.handle('rss:markRead', wrapHandler('rss:markRead',
    async (_event, guids: string[], read?: boolean) => db.markRSSItemsRead(guids, read !== false)
  ));

  ipcMain.handle('rss:markFeedRead', wrapHandler('rss:markFeedRead',
    async (_event, feedId?: string) => ({ marked: await db.markFeedRead(feedId) })
  ));

  ipcMain.handle('rss:ignoreItems', wrapHandler('rss:ignoreItems',
    async (_event, guids: string[], ignored?: boolean) => db.markRSSItemsIgnored(guids, ignored !== false)
  ));

  // --- OPML: how every other reader hands over a feed list ---

  ipcMain.handle('rss:exportOPML', wrapHandler('rss:exportOPML',
    async () => {
      const result = await dialog.showSaveDialog(BrowserWindow.getFocusedWindow() ?? mainWindow, {
        title: t('dialog.exportOPML'),
        defaultPath: 'havvn-feeds.opml',
        filters: [{ name: 'OPML', extensions: ['opml', 'xml'] }],
      });
      if (result.canceled || !result.filePath) return { success: false, count: 0 };

      const feeds = await db.getRSSFeeds();
      await fs.writeFile(result.filePath, buildOPML(feeds.map(f => ({ name: f.name, url: f.url }))), 'utf-8');
      log.info('RSS feeds exported', { path: result.filePath, count: feeds.length });
      return { success: true, count: feeds.length, path: result.filePath };
    }
  ));

  ipcMain.handle('rss:importOPML', wrapHandler('rss:importOPML',
    async () => {
      const result = await dialog.showOpenDialog(BrowserWindow.getFocusedWindow() ?? mainWindow, {
        title: t('dialog.importOPML'),
        properties: ['openFile'],
        filters: [{ name: 'OPML', extensions: ['opml', 'xml'] }],
      });
      if (result.canceled || result.filePaths.length === 0) return { success: false, added: 0, skipped: 0 };

      const xml = await fs.readFile(result.filePaths[0], 'utf-8');
      const imported = parseOPML(xml);

      // Adding through the service arms each feed's timer; a URL already
      // subscribed is skipped rather than duplicated.
      const existing = new Set((await db.getRSSFeeds()).map(f => f.url));
      const rss = getRSSService();
      let added = 0;
      for (const feed of imported) {
        if (existing.has(feed.url)) continue;
        await rss.addFeed({
          name: feed.name,
          url: feed.url,
          enabled: true,
          autoDownload: false,
          intervalMinutes: 30,
        });
        added++;
      }

      log.info('RSS feeds imported', { file: result.filePaths[0], added, skipped: imported.length - added });
      return { success: true, added, skipped: imported.length - added };
    }
  ));

  // --- Auto-download rules ---

  ipcMain.handle('rss:getRules', wrapHandler('rss:getRules',
    async () => db.getRSSRules()
  ));

  ipcMain.handle('rss:addRule', wrapHandler('rss:addRule',
    async (_event, rule) => db.addRSSRule(rule)
  ));

  ipcMain.handle('rss:updateRule', wrapHandler('rss:updateRule',
    async (_event, id: string, updates) => db.updateRSSRule(id, updates)
  ));

  ipcMain.handle('rss:removeRule', wrapHandler('rss:removeRule',
    async (_event, id: string) => db.removeRSSRule(id)
  ));

  ipcMain.handle('rss:previewRule', wrapHandler('rss:previewRule',
    async (_event, rule) => getRSSService().previewRule(rule)
  ));
  ipcMain.handle('rss:forecastRule', wrapHandler('rss:forecastRule',
    async (_event, rule) => getRSSService().forecastRule(rule)
  ));

  ipcMain.handle('rss:runRule', wrapHandler('rss:runRule',
    async (_event, id: string) => getRSSService().runRuleNow(id)
  ));

  // ============================================================
  // Priority 2: Search
  // ============================================================

  ipcMain.handle('search:getDownloadHistory', wrapHandler('search:getDownloadHistory', async () => searchDownloadHistory.get()));
  ipcMain.handle('search:clearDownloadHistory', wrapHandler('search:clearDownloadHistory', async () => searchDownloadHistory.clear()));

  ipcMain.handle('search:start', wrapHandler('search:start',
    async (event, query: string, category?: string, refresh?: boolean, providerId?: string) => {
      const searchSvc = getSearchService();
      // Reply to the window that asked — the app has pop-out windows, so the
      // main window is not necessarily the one running the search.
      const sender = event.sender;
      return searchSvc.start(
        query,
        category,
        progress => { if (!sender.isDestroyed()) sender.send('search:progress', progress); },
        { refresh: !!refresh, providerId }
      );
    }
  ));

  ipcMain.handle('search:cancel', wrapHandler('search:cancel',
    async (_event, searchId: string) => {
      getSearchService().cancel(searchId);
    }
  ));

  ipcMain.handle('search:more', wrapHandler('search:more', async (event, page: string) => {
    const sender = event.sender;
    return getSearchService().more(page, progress => { if (!sender.isDestroyed()) sender.send('search:progress', progress); });
  }));

  ipcMain.handle('search:getNetworkSettings', wrapHandler('search:getNetworkSettings', async () => getSearchNetworkSettings()));
  ipcMain.handle('search:saveNetworkProfile', wrapHandler('search:saveNetworkProfile', async (_e, input) => {
    const profile = saveSearchNetworkProfile(input);
    getSearchService().clearResultCache();
    for (const [id, access] of Object.entries(getSearchNetworkSettings().access)) {
      if (access.profileId === profile.id) await providerNetwork.reset(id);
    }
    return profile;
  }));
  ipcMain.handle('search:setNetworkAccess', wrapHandler('search:setNetworkAccess', async (_e, id, access) => {
    const provider = (await db.getSearchProviders()).find(p => p.id === id);
    if (!provider) throw new Error('Provider not found');
    if (provider.type === 'rutracker') {
      if (!access) throw new Error('RuTracker requires a shared session');
      const { rutrackerBase } = await import('../../shared/rutracker.js');
      access = { ...access, mirrors: (access.mirrors ?? []).map(rutrackerBase) };
    }
    setProviderAccess(id, access);
    getSearchService().clearResultCache();
    await providerNetwork.reset(id);
  }));
  ipcMain.handle('search:login', wrapHandler('search:login', async (_e, id: string) => {
    const provider = (await db.getSearchProviders()).find(p => p.id === id);
    if (!provider) throw new Error('Provider not found');
    await openProviderLogin(provider, window);
    getSearchService().clearResultCache();
    return getSearchService().testProvider(id);
  }));
  ipcMain.handle('search:logout', wrapHandler('search:logout', async (_e, id: string) => {
    if (!(await db.getSearchProviders()).some(p => p.id === id)) throw new Error('Provider not found');
    getSearchService().clearResultCache();
    await providerNetwork.reset(id, true);
  }));
  ipcMain.handle('search:resolveSource', wrapHandler('search:resolveSource', async (_e, refs) => getSearchService().resolveSource(refs)));
  const previewControllers = new Map<string, AbortController>();
  const previewKey = (event: Electron.IpcMainInvokeEvent, request: unknown) => {
    if (typeof request !== 'string' || !/^[a-zA-Z0-9-]{1,80}$/.test(request)) throw new Error('Invalid preview request');
    return `${event.sender.id}:${request}`;
  };
  const previewWork = async <T>(event: Electron.IpcMainInvokeEvent, request: unknown, work: (key: string, signal: AbortSignal) => Promise<T>): Promise<T> => {
    const key = previewKey(event, request), service = getSearchService();
    if (previewControllers.has(key) || previewControllers.size >= 24) throw new Error('Too many preview requests');
    const controller = new AbortController(); previewControllers.set(key, controller);
    const cancel = () => { controller.abort(); service.cancelPreview(key); };
    event.sender.once('destroyed', cancel);
    try { return await work(key, controller.signal); }
    finally { previewControllers.delete(key); event.sender.removeListener('destroyed', cancel); }
  };
  ipcMain.handle('search:releaseDetails', wrapHandler('search:releaseDetails', async (event, refs, request, selected, refresh) =>
    previewWork(event, request, (key, signal) => getSearchService().releaseDetails(refs, key, selected, refresh === true, signal))));
  ipcMain.handle('search:releaseImage', wrapHandler('search:releaseImage', async (event, assetId, request) =>
    previewWork(event, request, key => getSearchService().releaseImage(assetId, key))));
  ipcMain.handle('search:cancelPreview', wrapHandler('search:cancelPreview', async (event, request) => {
    const key = previewKey(event, request); previewControllers.get(key)?.abort(); getSearchService().cancelPreview(key);
  }));

  ipcMain.handle('search:getProviders', wrapHandler('search:getProviders',
    async () => (await db.getSearchProviders()).map(publicSearchProvider)
  ));

  // Any change to the provider set invalidates cached results — otherwise
  // enabling an indexer replays an answer from before it existed.
  ipcMain.handle('search:addProvider', wrapHandler('search:addProvider',
    async (_event, provider) => {
      getSearchService().clearResultCache();
      if (provider.type === 'rutracker') {
        const { rutrackerBase } = await import('../../shared/rutracker.js');
        provider = { name: 'RuTracker', url: rutrackerBase(provider.url), type: 'rutracker', enabled: true };
        if ((await db.getSearchProviders()).some(p => p.type === 'rutracker' && p.url === provider.url)) throw new Error('RuTracker is already connected');
      }
      const created = await db.addSearchProvider(provider);
      if (created.type !== 'script') setProviderAccess(created.id, { profileId: 'system', origins: [] });
      return publicSearchProvider(created);
    }
  ));

  ipcMain.handle('search:updateProvider', wrapHandler('search:updateProvider',
    async (_event, id: string, updates) => {
      const previous = (await db.getSearchProviders()).find(p => p.id === id);
      if (updates.type === 'rutracker' || previous?.type === 'rutracker') {
        const { rutrackerBase } = await import('../../shared/rutracker.js');
        updates = { ...updates, url: rutrackerBase(updates.url ?? previous?.url), type: 'rutracker' };
      }
      getSearchService().clearResultCache();
      await providerNetwork.reset(id);
      return publicSearchProvider(await db.updateSearchProvider(id, updates));
    }
  ));

  ipcMain.handle('search:removeProvider', wrapHandler('search:removeProvider',
    async (_event, id: string) => {
      getSearchService().clearResultCache();
      setProviderAccess(id, null);
      await providerNetwork.reset(id, true);
      return db.removeSearchProvider(id);
    }
  ));

  ipcMain.handle('search:testProvider', wrapHandler('search:testProvider',
    async (_event, id: string) => {
      const searchSvc = getSearchService();
      return searchSvc.testProvider(id);
    }
  ));

  ipcMain.handle('search:getCategories', wrapHandler('search:getCategories',
    async () => getSearchService().getCategories()
  ));

  ipcMain.handle('search:readManifest', wrapHandler('search:readManifest',
    async (_event, scriptPath: string) => getSearchService().readScriptManifest(scriptPath)
  ));

  ipcMain.handle('search:checkPython', wrapHandler('search:checkPython',
    async (_event, force?: boolean) => getPythonStatus(!!force)
  ));

  // ============================================================
  // Priority 2: IP Blocklist
  // ============================================================

  ipcMain.handle('blocklist:getAll', wrapHandler('blocklist:getAll',
    async () => db.getIPBlocklists()
  ));

  ipcMain.handle('blocklist:add', wrapHandler('blocklist:add',
    async (_event, name: string, url: string) => {
      const bl = await db.addIPBlocklist(name, url);
      // Immediately download
      const blSvc = getIPBlocklistService();
      try {
        const count = await blSvc.updateBlocklist(bl.id);
        await torrentManager.applyIpBlocklist(blSvc.getRanges());
        return { ...bl, entryCount: count };
      } catch (err) {
        log.warn('Failed to download blocklist on add', { error: err });
        return bl;
      }
    }
  ));

  ipcMain.handle('blocklist:remove', wrapHandler('blocklist:remove',
    async (_event, id: string) => db.removeIPBlocklist(id)
  ));

  ipcMain.handle('blocklist:update', wrapHandler('blocklist:update',
    async (_event, id: string) => {
      const blSvc = getIPBlocklistService();
      const count = await blSvc.updateBlocklist(id);
      await torrentManager.applyIpBlocklist(blSvc.getRanges());
      return { entryCount: count };
    }
  ));

  ipcMain.handle('blocklist:setEnabled', wrapHandler('blocklist:setEnabled',
    async (_event, id: string, enabled: boolean) => {
      await db.updateIPBlocklist(id, { enabled });
      // Reload blocklist data
      const blSvc = getIPBlocklistService();
      await blSvc.loadAll();
      await torrentManager.applyIpBlocklist(blSvc.getRanges());
    }
  ));

  log.info('IPC handlers setup complete');
}
