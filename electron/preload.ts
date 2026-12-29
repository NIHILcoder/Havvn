import { contextBridge, ipcRenderer, IpcRendererEvent, webFrame } from 'electron';
import { RoomStateDecoder, type RoomStatePacket } from '../shared/room-state-ipc';
import { createSettingsTransferClient } from './settings-transfer-client';
import { attachDeviceDataClient } from './device-data-client';
import type { SettingsTransferOptions, SettingsTransferStatus } from '../shared/interface-preferences';

const settingsTransferClient = createSettingsTransferClient(ipcRenderer, {
  getItem: key => localStorage.getItem(key),
  setItem: (key, value) => localStorage.setItem(key, value),
  removeItem: key => localStorage.removeItem(key),
});
attachDeviceDataClient(ipcRenderer, {
  getItem: key => localStorage.getItem(key),
  setItem: (key, value) => localStorage.setItem(key, value),
  removeItem: key => localStorage.removeItem(key),
}, keys => {
  for (const key of keys) window.dispatchEvent(new StorageEvent('storage', { key, newValue: localStorage.getItem(key) }));
  window.dispatchEvent(new Event('havvn:settings-transfer'));
  window.dispatchEvent(new Event('havvn:watchHistory'));
});
let settingsRecovery: Promise<unknown> = Promise.resolve();
if (process.argv.includes('--havvn-settings-recovery')) {
  try { settingsRecovery = settingsTransferClient.recoverSettingsTransfer(); void settingsRecovery.catch(() => { /* App shows the retained recovery status. */ }); }
  catch { /* Local storage may be temporarily unavailable. */ }
}

// webUtils was added in Electron 30; the bundled type defs for older versions
// don't declare it, so access it defensively without a typed named import.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { webUtils } = require('electron') as { webUtils?: { getPathForFile(file: File): string } };
import {
  AddDownloadRequest,
  Download,
  DownloadStats,
  AppSettings,
  AppUpdateStatus,
  Category,
  SchedulerConfig,
  IpcApi,
  CreateTorrentRequest,
  CreateTorrentResult,
  CreateTorrentProgress,
  PrivacyConfig,
  VpnBindEvent,
  CompletionAction,
  CompletionActionState,
  CompletionPending,
  ShareInfo,
  RoomProfile,
  RoomState,
  RoomEngineStatus,
  RoomSummary,
  VoiceSettings,
  VoiceDeviceInfo,
  ScreenSourceInfo,
  LanDiagReport,
  LanRoomPrefs,
  SearchProgress,
} from '../shared/types';
import type {
  ConfigField,
  ConsoleLine,
  GameVersionRef,
  RoomServerState,
  ServerContentState,
  ServerScheduleState,
  ServerScheduleRule,
  ServerAccessState,
} from '../shared/gameserver-types';

// One decoder per renderer, shared by all subscribers, including late listeners.
const roomStates = new RoomStateDecoder();
const roomUpdateListeners = new Set<(state: RoomState) => void>();
const roomResyncs = new Set<string>();
ipcRenderer.on('rooms:state', (_event: IpcRendererEvent, packet: RoomStatePacket) => {
  const state = roomStates.accept(packet);
  if (state) {
    for (const callback of roomUpdateListeners) callback(state);
  } else if (!roomResyncs.has(packet.roomId)) {
    roomResyncs.add(packet.roomId);
    void ipcRenderer.invoke('rooms:resyncState', packet.roomId).catch(() => { /* app closing */ })
      .finally(() => roomResyncs.delete(packet.roomId));
  }
});
ipcRenderer.on('rooms:state-drop', (_event: IpcRendererEvent, roomId: string) => roomStates.delete(roomId));

const api: IpcApi = {
  devices: {
    state: () => ipcRenderer.invoke('devices:state'),
    start: async () => { await settingsRecovery; return ipcRenderer.invoke('devices:start'); },
    command: request => ipcRenderer.invoke('devices:command', request),
    changed: callback => { const listener = () => callback(); ipcRenderer.on('devices:changed', listener); return () => ipcRenderer.off('devices:changed', listener); },
    localChanged: () => ipcRenderer.send('devices:localChanged'),
    activeMedia: selectors => ipcRenderer.send('devices:activeMedia', selectors),
  },
  externalPlayer: {
    getConfig: () => ipcRenderer.invoke('externalPlayer:getConfig'),
    inspect: (id, rel) => ipcRenderer.invoke('externalPlayer:inspect', id, rel),
    sessions: () => ipcRenderer.invoke('externalPlayer:sessions'),
    stop: id => ipcRenderer.invoke('externalPlayer:stop', id),
    useDefault: () => ipcRenderer.invoke('externalPlayer:useDefault'),
    choose: () => ipcRenderer.invoke('externalPlayer:choose'),
    open: (id, relativePath, startTime, watch) => ipcRenderer.invoke('externalPlayer:open', id, relativePath, startTime, watch),
    watchTarget: (id, rel) => ipcRenderer.invoke('externalPlayer:watchTarget', id, rel),
    watchUpdates: () => ipcRenderer.invoke('externalPlayer:watchUpdates'),
    acknowledgeWatch: ids => ipcRenderer.invoke('externalPlayer:acknowledgeWatch', ids),
  },
  historyPlayback: {
    relocations: () => ipcRenderer.invoke('historyPlayback:relocations'),
    chooseRelocation: (target, folder) => ipcRenderer.invoke('historyPlayback:chooseRelocation', target, folder),
    confirmRelocation: token => ipcRenderer.invoke('historyPlayback:confirmRelocation', token),
    cancelRelocation: token => ipcRenderer.invoke('historyPlayback:cancelRelocation', token),
    libraryFiles: (id, limit) => ipcRenderer.invoke('historyPlayback:libraryFiles', id, limit),
    files: id => ipcRenderer.invoke('historyPlayback:files', id),
    stream: (id, index, opts) => ipcRenderer.invoke('historyPlayback:stream', id, index, opts),
    audio: (id, index) => ipcRenderer.invoke('historyPlayback:audio', id, index),
    subtitles: (id, index) => ipcRenderer.invoke('historyPlayback:subtitles', id, index),
    vtt: (id, index, key) => ipcRenderer.invoke('historyPlayback:vtt', id, index, key),
    duration: (id, index) => ipcRenderer.invoke('historyPlayback:duration', id, index),
    stop: id => ipcRenderer.invoke('historyPlayback:stop', id),
  },
  // Downloads
  automation: {
    get: () => ipcRenderer.invoke('automation:get'),
    save: config => ipcRenderer.invoke('automation:save', config),
    preview: (input, rules) => ipcRenderer.invoke('automation:preview', input, rules),
    retry: (id, event) => ipcRenderer.invoke('automation:retry', id, event),
  },
  events: {
    list: query => ipcRenderer.invoke('events:list', query),
    summary: () => ipcRenderer.invoke('events:summary'),
    read: id => ipcRenderer.invoke('events:read', id),
    run: (id, action) => ipcRenderer.invoke('events:run', id, action),
    onChanged: callback => {
      const listener = () => callback();
      ipcRenderer.on('events:changed', listener);
      return () => { ipcRenderer.removeListener('events:changed', listener); };
    },
  },
  addDownload: (request: AddDownloadRequest): Promise<Download> => {
    return ipcRenderer.invoke('downloads:add', request);
  },

  pauseDownload: (id: string): Promise<void> => {
    return ipcRenderer.invoke('downloads:pause', id);
  },

  resumeDownload: (id: string): Promise<void> => {
    return ipcRenderer.invoke('downloads:resume', id);
  },

  removeDownload: (id: string, deleteFiles: boolean, previewToken?: string) => {
    return ipcRenderer.invoke('downloads:remove', id, deleteFiles, previewToken);
  },
  previewDownloadDeletion: (id: string) => ipcRenderer.invoke('downloads:deletePreview', id),
  getDownloadUndo: () => ipcRenderer.invoke('downloads:undo:list'),
  onNotificationSound: (callback: () => void): (() => void) => {
    const handler = () => callback(); ipcRenderer.on('app:notificationSound', handler);
    return () => ipcRenderer.removeListener('app:notificationSound', handler);
  },
  undoDownloadRemoval: (token: string) => ipcRenderer.invoke('downloads:undo', token),
  onDownloadUndoChanged: (callback: () => void): (() => void) => {
    const handler = () => callback();
    ipcRenderer.on('downloads:undo:changed', handler);
    return () => ipcRenderer.removeListener('downloads:undo:changed', handler);
  },
  seedingLibrary: {
    list: () => ipcRenderer.invoke('downloads:seeding:list'),
    hide: (id, hidden) => ipcRenderer.invoke('downloads:seeding:hide', id, hidden),
    restore: (id, mode) => ipcRenderer.invoke('downloads:seeding:restore', id, mode),
    forget: id => ipcRenderer.invoke('downloads:seeding:forget', id),
    onChanged: callback => {
      const handler = () => callback();
      ipcRenderer.on('downloads:seeding:changed', handler);
      return () => ipcRenderer.removeListener('downloads:seeding:changed', handler);
    },
  },

  stopSeeding: (id: string): Promise<void> => {
    return ipcRenderer.invoke('downloads:stopSeeding', id);
  },

  retryDownload: (id: string): Promise<void> => {
    return ipcRenderer.invoke('downloads:retry', id);
  },

  recheckDownload: (id: string): Promise<void> => {
    return ipcRenderer.invoke('downloads:recheck', id);
  },

  getDownloads: (): Promise<Download[]> => {
    return ipcRenderer.invoke('downloads:getAll');
  },

  inspectDownloadHelp: (id: string) => ipcRenderer.invoke('downloads:inspectHelp', id),
  getTorrentFiles: (id: string): Promise<any[]> => {
    return ipcRenderer.invoke('downloads:getFiles', id);
  },

  getStreamUrl: (id: string, fileIndex: number, opts?: { transcode?: boolean; audioTrack?: number; startTime?: number }): Promise<{ url: string; name: string; kind: 'video' | 'audio' | 'other'; transcoded: boolean; startTime?: number }> => {
    return ipcRenderer.invoke('downloads:getStreamUrl', id, fileIndex, opts);
  },

  stopStream: (id: string, fileIndex?: number): Promise<void> => {
    return ipcRenderer.invoke('downloads:stopStream', id, fileIndex);
  },
  getEpisodePrefetchSupport: () => ipcRenderer.invoke('downloads:prefetchSupport'),
  getEngineCapabilities: () => ipcRenderer.invoke('downloads:engineCapabilities'),
  seedCalls: {
    state: (id) => ipcRenderer.invoke('seed-calls:state', id),
    act: (id, roomId, action) => ipcRenderer.invoke('seed-calls:act', id, roomId, action),
  },
  prefetchEpisode: (id: string, request: import('../shared/episode-prefetch').EpisodePrefetchRequest) => ipcRenderer.invoke('downloads:prefetchEpisode', id, request),
  stopEpisodePrefetch: (id: string, lease: string) => ipcRenderer.invoke('downloads:stopEpisodePrefetch', id, lease),

  directShare: {
    discover: () => ipcRenderer.invoke('directShare:discover'),
    status: () => ipcRenderer.invoke('directShare:status'),
    start: (input: import('../shared/direct-share').DirectShareRequest, downloadId?: string) => ipcRenderer.invoke('directShare:start', input, downloadId),
    stop: () => ipcRenderer.invoke('directShare:stop'),
  },
  browserAccess: {
    status: () => ipcRenderer.invoke('browserAccess:status'),
    start: (input: import('../shared/direct-share').BrowserAccessRequest) => ipcRenderer.invoke('browserAccess:start', input),
    stop: () => ipcRenderer.invoke('browserAccess:stop'),
    enableRelay: () => ipcRenderer.invoke('browserAccess:enableRelay'),
    disableRelay: () => ipcRenderer.invoke('browserAccess:disableRelay'),
    voiceRelay: (enabled: boolean) => ipcRenderer.invoke('browserAccess:voiceRelay', enabled),
    roomLink: (roomId: string) => ipcRenderer.invoke('browserAccess:roomLink', roomId),
  },
  roomGuest: {
    list: (roomId: string) => ipcRenderer.invoke('roomGuest:list', roomId),
    create: (roomId: string, label: string, permissions: import('../shared/room-guest-access').RoomGuestPermissions) => ipcRenderer.invoke('roomGuest:create', roomId, label, permissions),
    update: (roomId: string, id: string, permissions: import('../shared/room-guest-access').RoomGuestPermissions) => ipcRenderer.invoke('roomGuest:update', roomId, id, permissions),
    revoke: (roomId: string, id: string) => ipcRenderer.invoke('roomGuest:revoke', roomId, id),
    open: (url: string) => ipcRenderer.invoke('roomGuest:open', url),
  },
  shareStart: (downloadId: string): Promise<ShareInfo> => {
    return ipcRenderer.invoke('share:start', downloadId);
  },
  shareStop: (downloadId: string): Promise<{ ok: boolean }> => {
    return ipcRenderer.invoke('share:stop', downloadId);
  },
  shareGet: (downloadId: string): Promise<(ShareInfo & { peers: number }) | null> => {
    return ipcRenderer.invoke('share:get', downloadId);
  },
  shareList: (): Promise<ShareInfo[]> => {
    return ipcRenderer.invoke('share:list');
  },

  getTorrentInfo: (params: { torrentPath?: string; magnetUri?: string }): Promise<any> => {
    return ipcRenderer.invoke('downloads:getTorrentInfo', params);
  },

  setDownloadCategory: (id: string, category: string | null): Promise<void> => {
    return ipcRenderer.invoke('downloads:setCategory', id, category);
  },

  getAppStats: () => {
    return ipcRenderer.invoke('stats:getAppStats');
  },

  // Settings
  getSettings: (): Promise<AppSettings> => {
    return ipcRenderer.invoke('settings:get');
  },
  getEffectiveSettings: () => ipcRenderer.invoke('settings:effective'),
  resourceMode: {
    get: () => ipcRenderer.invoke('resources:get'),
    set: mode => ipcRenderer.invoke('resources:set', mode),
    onChanged: listener => {
      const handler = (_event: unknown, snapshot: import('../shared/resource-mode').ResourceModeSnapshot) => listener(snapshot);
      ipcRenderer.on('resources:changed', handler);
      return () => { ipcRenderer.removeListener('resources:changed', handler); };
    },
  },
  applyWorkingProfile: request => settingsTransferClient.applyWorkingProfile(request),

  updateSettings: (settings: Partial<AppSettings>): Promise<AppSettings> => {
    return ipcRenderer.invoke('settings:update', settings);
  },

  // Categories
  getCategories: (): Promise<Category[]> => {
    return ipcRenderer.invoke('categories:get');
  },

  addCategory: (category: Omit<Category, 'id'>): Promise<Category> => {
    return ipcRenderer.invoke('categories:add', category);
  },

  updateCategory: (id: string, updates: Partial<Category>): Promise<Category> => {
    return ipcRenderer.invoke('categories:update', id, updates);
  },

  deleteCategory: (id: string): Promise<void> => {
    return ipcRenderer.invoke('categories:delete', id);
  },

  // Scheduler
  getScheduler: (): Promise<SchedulerConfig> => {
    return ipcRenderer.invoke('scheduler:get');
  },

  updateScheduler: (config: Partial<SchedulerConfig>): Promise<SchedulerConfig> => {
    return ipcRenderer.invoke('scheduler:update', config);
  },

  // File dialogs
  selectDirectory: (): Promise<string | null> => {
    return ipcRenderer.invoke('dialog:selectDirectory');
  },

  selectTorrentFile: (): Promise<{ path: string; content: string } | null> => {
    return ipcRenderer.invoke('dialog:selectTorrentFile');
  },
  selectTorrentFiles: (): Promise<string[]> => ipcRenderer.invoke('dialog:selectTorrentFiles'),

  selectFilesForTorrent: (): Promise<string[] | null> => {
    return ipcRenderer.invoke('dialog:selectFilesForTorrent');
  },

  selectFolderForTorrent: (): Promise<string | null> => {
    return ipcRenderer.invoke('dialog:selectFolderForTorrent');
  },

  selectSaveTorrentPath: (defaultName: string): Promise<string | null> => {
    return ipcRenderer.invoke('dialog:selectSaveTorrentPath', defaultName);
  },

  // File system operations
  getPathInfo: (path: string): Promise<{
    isDirectory: boolean;
    size: number;
    fileCount: number;
    name: string;
  }> => {
    return ipcRenderer.invoke('fs:getPathInfo', path);
  },

  getFileTree: (sourcePaths: string[]) => {
    return ipcRenderer.invoke('fs:getFileTree', sourcePaths);
  },

  // Shell operations
  openPath: (path: string): Promise<void> => {
    return ipcRenderer.invoke('shell:openPath', path);
  },

  showItemInFolder: (path: string): Promise<void> => {
    return ipcRenderer.invoke('shell:showItemInFolder', path);
  },

  // Cache management
  storage: {
    scan: (id: string) => ipcRenderer.invoke('storage:scan', id),
    cancel: (id: string) => ipcRenderer.invoke('storage:cancel', id),
    onProgress: (callback: (progress: import('../shared/storage-overview').StorageProgress) => void) => {
      const listener = (_event: Electron.IpcRendererEvent, progress: import('../shared/storage-overview').StorageProgress) => callback(progress);
      ipcRenderer.on('storage:progress', listener);
      return () => { ipcRenderer.removeListener('storage:progress', listener); };
    },
  },
  clearCache: (): Promise<{ success: boolean }> => {
    return ipcRenderer.invoke('cache:clear');
  },

  // Create torrent
  createTorrent: (request: CreateTorrentRequest): Promise<CreateTorrentResult> => {
    return ipcRenderer.invoke('torrent:create', request);
  },
  cancelCreateTorrent: (requestId: string): Promise<boolean> => ipcRenderer.invoke('torrent:cancelCreate', requestId),
  retryCreatedTorrentSeed: (seedRetryId: string): Promise<CreateTorrentResult> => ipcRenderer.invoke('torrent:retryCreatedSeed', seedRetryId),

  getDefaultTrackers: (): Promise<string[][]> => {
    return ipcRenderer.invoke('torrent:getDefaultTrackers');
  },

  // Stats subscription
  onDownloadStats: (callback: (stats: DownloadStats[]) => void): (() => void) => {
    const handler = (_event: IpcRendererEvent, stats: DownloadStats[]) => {
      callback(stats);
    };

    ipcRenderer.on('downloads:stats', handler);

    return () => {
      ipcRenderer.removeListener('downloads:stats', handler);
    };
  },

  onCreateTorrentProgress: (callback: (progress: CreateTorrentProgress) => void): (() => void) => {
    const handler = (_event: IpcRendererEvent, progress: CreateTorrentProgress) => {
      callback(progress);
    };

    ipcRenderer.on('torrent:createProgress', handler);

    return () => {
      ipcRenderer.removeListener('torrent:createProgress', handler);
    };
  },

  // Privacy & Security
  getPrivacyConfig: () => {
    return ipcRenderer.invoke('privacy:getConfig');
  },

  updatePrivacyConfig: (updates: Partial<PrivacyConfig>) => {
    return ipcRenderer.invoke('privacy:updateConfig', updates);
  },

  getVpnBindStatus: () => {
    return ipcRenderer.invoke('privacy:getVpnBindStatus');
  },

  checkVPN: () => {
    return ipcRenderer.invoke('privacy:checkVPN');
  },

  getIpInfo: () => {
    return ipcRenderer.invoke('privacy:getIpInfo');
  },

  getNetworkHealth: () => {
    return ipcRenderer.invoke('network:getHealth');
  },

  getRunningTransport: () => {
    return ipcRenderer.invoke('network:getRunningTransport');
  },

  getDohTemplates: () => {
    return ipcRenderer.invoke('doh:getTemplates');
  },
  addDohTemplate: (name: string, url: string) => {
    return ipcRenderer.invoke('doh:addTemplate', name, url);
  },
  deleteDohTemplate: (id: string) => {
    return ipcRenderer.invoke('doh:deleteTemplate', id);
  },
  testDohResolver: (url: string) => {
    return ipcRenderer.invoke('doh:test', url);
  },

  getCurrentNetwork: () => {
    return ipcRenderer.invoke('netprofiles:current');
  },
  getNetworkProfiles: () => {
    return ipcRenderer.invoke('netprofiles:list');
  },
  saveNetworkProfile: (profile: import('../shared/types.js').NetworkProfile) => {
    return ipcRenderer.invoke('netprofiles:save', profile);
  },
  deleteNetworkProfile: (id: string) => {
    return ipcRenderer.invoke('netprofiles:delete', id);
  },
  onNetworkProfile: (callback: (payload: { current: import('../shared/types.js').NetworkInfo; activeId: string | null }) => void) => {
    const listener = (_e: unknown, payload: { current: import('../shared/types.js').NetworkInfo; activeId: string | null }) => callback(payload);
    ipcRenderer.on('network:profileChanged', listener);
    return () => ipcRenderer.removeListener('network:profileChanged', listener);
  },

  isEncryptionAvailable: () => {
    return ipcRenderer.invoke('privacy:isEncryptionAvailable');
  },

  clearAllData: () => {
    return ipcRenderer.invoke('privacy:clearAllData');
  },

  openLogsFolder: () => {
    return ipcRenderer.invoke('privacy:openLogsFolder');
  },

  clearLogs: () => {
    return ipcRenderer.invoke('privacy:clearLogs');
  },

  getPortForwardStatus: () => {
    return ipcRenderer.invoke('network:getPortForwardStatus');
  },

  // Dialog API
  dialog: {
    showOpenDialog: (options: {
      properties?: Array<'openFile' | 'openDirectory' | 'multiSelections'>;
      title?: string;
      defaultPath?: string;
      filters?: Array<{ name: string; extensions: string[] }>;
    }): Promise<{ canceled: boolean; filePaths: string[] }> => {
      return ipcRenderer.invoke('dialog:showOpenDialog', options);
    },

    showSaveDialog: (options: {
      title?: string;
      defaultPath?: string;
      filters?: Array<{ name: string; extensions: string[] }>;
    }): Promise<{ canceled: boolean; filePath?: string }> => {
      return ipcRenderer.invoke('dialog:showSaveDialog', options);
    },
  },

  // System settings
  setAutoLaunch: (enabled: boolean): Promise<{ success: boolean }> => {
    return ipcRenderer.invoke('app:setAutoLaunch', enabled);
  },

  getAutoLaunch: (): Promise<boolean> => {
    return ipcRenderer.invoke('app:getAutoLaunch');
  },

  setCloseToTray: (enabled: boolean): Promise<{ success: boolean }> => {
    return ipcRenderer.invoke('app:setCloseToTray', enabled);
  },

  setMinimizeToTray: (enabled: boolean): Promise<{ success: boolean }> => {
    return ipcRenderer.invoke('app:setMinimizeToTray', enabled);
  },

  // Auto-update
  getUpdateStatus: () => ipcRenderer.invoke('app:getUpdateStatus'),
  checkForUpdates: (): Promise<{ ok: boolean; reason?: string }> => {
    return ipcRenderer.invoke('app:checkForUpdates');
  },

  downloadUpdate: () => ipcRenderer.invoke('app:downloadUpdate'),
  quitAndInstallUpdate: (): Promise<{ ok: boolean }> => {
    return ipcRenderer.invoke('app:quitAndInstall');
  },

  onUpdateStatus: (callback: (status: AppUpdateStatus) => void): (() => void) => {
    const handler = (_e: IpcRendererEvent, status: AppUpdateStatus) => callback(status);
    ipcRenderer.on('app:updateStatus', handler);
    return () => { ipcRenderer.removeListener('app:updateStatus', handler); };
  },

  // On-completion action (one-shot: nothing / sleep / shutdown / quit)
  getCompletionAction: (): Promise<CompletionActionState> => {
    return ipcRenderer.invoke('app:getCompletionAction');
  },

  setCompletionAction: (action: CompletionAction): Promise<{ ok: boolean }> => {
    return ipcRenderer.invoke('app:setCompletionAction', action);
  },

  onCompletionActionChanged: (callback: (action: CompletionAction) => void): (() => void) => {
    const handler = (_e: IpcRendererEvent, action: CompletionAction) => callback(action);
    ipcRenderer.on('app:completionActionChanged', handler);
    return () => { ipcRenderer.removeListener('app:completionActionChanged', handler); };
  },

  onCompletionActionPending: (callback: (pending: CompletionPending | null) => void): (() => void) => {
    const handler = (_e: IpcRendererEvent, pending: CompletionPending | null) => callback(pending);
    ipcRenderer.on('app:completionActionPending', handler);
    return () => { ipcRenderer.removeListener('app:completionActionPending', handler); };
  },

  // App version (from package.json via Electron)
  getAppVersion: (): Promise<string> => {
    return ipcRenderer.invoke('app:getVersion');
  },

  // Relaunch the app (engine switch "restart now")
  relaunchApp: (): Promise<{ ok: boolean }> => {
    return ipcRenderer.invoke('app:relaunch');
  },

  // The engine this session booted with (vs. the configured one)
  getRunningEngine: (): Promise<'native' | 'webtorrent'> => {
    return ipcRenderer.invoke('app:getRunningEngine');
  },

  // Default client
  isDefaultClient: (): Promise<boolean> => {
    return ipcRenderer.invoke('app:isDefaultClient');
  },

  setDefaultClient: (): Promise<{ success: boolean }> => {
    return ipcRenderer.invoke('app:setDefaultClient');
  },

  // Settings export/import
  exportSettings: (options?: SettingsTransferOptions) => settingsTransferClient.exportSettings(options),
  importSettings: (options?: SettingsTransferOptions) => settingsTransferClient.importSettings(options),
  restoreSettings: (options?: SettingsTransferOptions) => settingsTransferClient.restoreSettings(options),
  recoverSettingsTransfer: () => settingsTransferClient.recoverSettingsTransfer(),
  getSettingsTransferStatus: (): Promise<SettingsTransferStatus> => ipcRenderer.invoke('settings:transfer:status'),
  getSettingsExportOperation: () => ipcRenderer.invoke('settings:export:operation'),
  onSettingsExportOperation: (callback: () => void): (() => void) => {
    const handler = () => callback();
    ipcRenderer.on('settings:export:changed', handler);
    return () => ipcRenderer.removeListener('settings:export:changed', handler);
  },

  onCategoriesChanged: (callback: () => void): (() => void) => {
    const handler = () => callback();
    ipcRenderer.on('categories:changed', handler);
    return () => ipcRenderer.removeListener('categories:changed', handler);
  },

  // App events
  onOpenTorrent: (callback: (torrentUri: string) => void): (() => void) => {
    const handler = (_event: IpcRendererEvent, uri: string) => { callback(uri); };
    ipcRenderer.on('app:openTorrent', handler);
    return () => { ipcRenderer.removeListener('app:openTorrent', handler); };
  },
  onOpenRoomPublication: (callback) => {
    const handler = (_event: IpcRendererEvent, filename: string) => callback(filename);
    ipcRenderer.on('app:openRoomPublication', handler);
    return () => { ipcRenderer.removeListener('app:openRoomPublication', handler); };
  },

  // A havvn://join/<invite> deep link — the renderer opens the Join dialog
  // PREFILLED with the invite (never auto-joins; the user confirms).
  onJoinInvite: (callback: (invite: string) => void): (() => void) => {
    const handler = (_event: IpcRendererEvent, invite: string) => { callback(invite); };
    ipcRenderer.on('app:joinInvite', handler);
    return () => { ipcRenderer.removeListener('app:joinInvite', handler); };
  },

  notifyReady: (): void => {
    ipcRenderer.send('app:rendererReady');
  },

  // Frameless-window controls for the custom HUD title bar.
  win: {
    minimize: (): void => ipcRenderer.send('win:minimize'),
    toggleMaximize: (): void => ipcRenderer.send('win:toggleMaximize'),
    close: (): void => ipcRenderer.send('win:close'),
    isMaximized: (): Promise<boolean> => ipcRenderer.invoke('win:isMaximized'),
    onMaximizeChange: (callback: (max: boolean) => void): (() => void) => {
      const handler = (_e: IpcRendererEvent, max: boolean) => { callback(max); };
      ipcRenderer.on('win:maximizeChanged', handler);
      return () => { ipcRenderer.removeListener('win:maximizeChanged', handler); };
    },
    /**
     * A dock pop-out was CLOSED. Main is the only place that can see this
     * reliably: a window destroyed by the OS, by close-to-tray, or before its
     * renderer ever ran never gets to report its own death, and its panels would
     * be stranded in a window zone that no longer exists.
     */
    onPopoutClosed: (callback: (frameName: string) => void): (() => void) => {
      const handler = (_e: IpcRendererEvent, p: { frameName: string }) => { callback(p?.frameName ?? ''); };
      ipcRenderer.on('win:popoutClosed', handler);
      return () => { ipcRenderer.removeListener('win:popoutClosed', handler); };
    },
    /** A pop-out was REFUSED (pool exhausted / policy), with the reason, so the UI
     *  can say why instead of appearing to do nothing. */
    onPopoutDenied: (callback: (info: { frameName: string; reason: string }) => void): (() => void) => {
      const handler = (_e: IpcRendererEvent, p: { frameName: string; url: string; reason: string }) => {
        callback({ frameName: p?.frameName ?? '', reason: p?.reason ?? '' });
      };
      ipcRenderer.on('win:popoutDenied', handler);
      return () => { ipcRenderer.removeListener('win:popoutDenied', handler); };
    },

    /**
     * The same three controls, for a FRAMELESS dock pop-out — addressed BY FRAME
     * NAME, never by sender.
     *
     * A pop-out is an about:blank child the room window portals DOM into, so its
     * title bar's IPC leaves the MAIN renderer: `event.sender` is always the room
     * window and a sender-derived lookup in main would minimise the wrong window.
     * The frame name is already this window's identity everywhere else (allowlist,
     * saved bounds, toasterId, the popoutClosed payload).
     */
    popoutMinimize: (frameName: string): void => ipcRenderer.send('win:popoutMinimize', frameName),
    popoutToggleMaximize: (frameName: string): void => ipcRenderer.send('win:popoutToggleMaximize', frameName),
    popoutIsMaximized: (frameName: string): Promise<boolean> => ipcRenderer.invoke('win:popoutIsMaximized', frameName),
    /** A pop-out's maximise state flipped (button, double-click, or an OS gesture). */
    onPopoutMaximizeChange: (callback: (info: { frameName: string; maximized: boolean }) => void): (() => void) => {
      const handler = (_e: IpcRendererEvent, p: { frameName: string; maximized: boolean }) => {
        callback({ frameName: p?.frameName ?? '', maximized: !!p?.maximized });
      };
      ipcRenderer.on('win:popoutMaximizeChanged', handler);
      return () => { ipcRenderer.removeListener('win:popoutMaximizeChanged', handler); };
    },
    /**
     * Is the pointer inside one of this app's windows right now?
     *
     * The dock's drag-out tear-off asks this before committing: a tab released over
     * the room's head bar, a splitter, another dock window or a pop-out is not a
     * tear-off. The renderer cannot answer it — a drag event's screenX/screenY are
     * CSS px under a user-settable `webFrame` zoom, so they are not DIP, and a
     * renderer can only enumerate windows it opened itself.
     */
    pointerOverApp: (): Promise<boolean> => ipcRenderer.invoke('win:pointerOverApp'),
  },

  // Mirror the renderer's UI language to main so the tray, native dialogs, and
  // OS notifications localize too (renderer owns the setting via localStorage).
  setLanguage: (lang: string): void => {
    ipcRenderer.send('app:setLanguage', lang);
  },

  // UI scale. webFrame zoom scales the page INCLUDING the viewport, so
  // 100vh/100vw layouts keep filling the window — unlike CSS zoom, which
  // multiplies vh/vw sizes and clips (>100%) or leaves dead bands (<100%).
  setZoomFactor: (factor: number): void => {
    const f = Number(factor);
    if (Number.isFinite(f) && f >= 0.5 && f <= 2) webFrame.setZoomFactor(f);
  },
  appearance: {
    getAcrylic: () => ipcRenderer.invoke('appearance:acrylic:get'),
    setAcrylic: (enabled, material) => ipcRenderer.invoke('appearance:acrylic:set', enabled, material),
    onAcrylicChanged: (callback) => {
      const listener = (_event: IpcRendererEvent, status: Parameters<typeof callback>[0]) => callback(status);
      ipcRenderer.on('appearance:acrylic:changed', listener);
      return () => { ipcRenderer.removeListener('appearance:acrylic:changed', listener); };
    },
  },

  // Resolve the absolute filesystem path of a dropped/selected File.
  // Electron >=30 exposes webUtils.getPathForFile; older versions still carry the
  // legacy File.path. Use whichever exists so drag & drop works across versions.
  getPathForFile: (file: File): string => {
    try {
      if (webUtils && typeof webUtils.getPathForFile === 'function') {
        return webUtils.getPathForFile(file);
      }
    } catch {
      /* fall through to legacy File.path */
    }
    return (file as unknown as { path?: string }).path || '';
  },

  pauseAll: (): Promise<{ paused: number }> => {
    return ipcRenderer.invoke('downloads:pauseAll');
  },

  resumeAll: (): Promise<{ resumed: number }> => {
    return ipcRenderer.invoke('downloads:resumeAll');
  },

  setAltSpeed: (enabled: boolean): Promise<{ altSpeedEnabled: boolean }> => {
    return ipcRenderer.invoke('speed:setAlt', enabled);
  },

  getAltSpeed: (): Promise<{ altSpeedEnabled: boolean }> => {
    return ipcRenderer.invoke('speed:getAlt');
  },

  webRemote: {
    getInfo: () => ipcRenderer.invoke('webRemote:getInfo'),
    setEnabled: (enabled: boolean) => ipcRenderer.invoke('webRemote:setEnabled', enabled),
    regenToken: () => ipcRenderer.invoke('webRemote:regenToken'),
  },

  onVpnDropped: (callback: (info: { paused: number; rooms?: boolean; publicIP?: string }) => void): (() => void) => {
    const handler = (_e: IpcRendererEvent, info: { paused: number; rooms?: boolean; publicIP?: string }) => callback(info);
    ipcRenderer.on('app:vpnDropped', handler);
    return () => { ipcRenderer.removeListener('app:vpnDropped', handler); };
  },

  onVpnRestored: (callback: () => void): (() => void) => {
    const handler = () => callback();
    ipcRenderer.on('app:vpnRestored', handler);
    return () => { ipcRenderer.removeListener('app:vpnRestored', handler); };
  },

  // Engine VPN-bind lifecycle (lost / rebound / restored) from the guard
  onVpnBindStatus: (callback: (info: VpnBindEvent) => void): (() => void) => {
    const handler = (_e: IpcRendererEvent, info: VpnBindEvent) => callback(info);
    ipcRenderer.on('app:vpnBindStatus', handler);
    return () => { ipcRenderer.removeListener('app:vpnBindStatus', handler); };
  },

  // Startup "VPN not detected" advisory (main → renderer, at most once per boot)
  onVpnWarning: (callback: (info: { publicIP?: string }) => void): (() => void) => {
    const handler = (_e: IpcRendererEvent, info: { publicIP?: string }) => callback(info);
    ipcRenderer.on('app:vpnWarning', handler);
    return () => { ipcRenderer.removeListener('app:vpnWarning', handler); };
  },

  // "Don't show again" on the startup VPN warning — persisted in main's config
  vpnWarningDismissed: (): void => {
    ipcRenderer.send('app:vpnWarningDismissed');
  },

  onDiskLow: (callback: (info: { paused: number; freeBytes: number; thresholdBytes: number }) => void): (() => void) => {
    const handler = (_e: IpcRendererEvent, info: { paused: number; freeBytes: number; thresholdBytes: number }) => callback(info);
    ipcRenderer.on('app:diskLow', handler);
    return () => { ipcRenderer.removeListener('app:diskLow', handler); };
  },

  onDiskRecovered: (callback: () => void): (() => void) => {
    const handler = () => callback();
    ipcRenderer.on('app:diskRecovered', handler);
    return () => { ipcRenderer.removeListener('app:diskRecovered', handler); };
  },

  // Priority 1: New torrent controls
  setSequentialDownload: (id: string, enabled: boolean) =>
    ipcRenderer.invoke('downloads:setSequential', id, enabled),

  setFilePriority: (id: string, fileIndex: number, priority: string) =>
    ipcRenderer.invoke('downloads:setFilePriority', id, fileIndex, priority),

  setSeedRatioLimit: (id: string, ratio: number) =>
    ipcRenderer.invoke('downloads:setSeedRatio', id, ratio),

  setSeedTimeLimit: (id: string, minutes: number) =>
    ipcRenderer.invoke('downloads:setSeedTime', id, minutes),

  // Peers
  getPeers: (id: string) =>
    ipcRenderer.invoke('downloads:getPeers', id),

  banPeer: (address: string, persist: boolean) =>
    ipcRenderer.invoke('downloads:banPeer', address, persist),

  // Swarm world map (peers grouped by country, across all active torrents)
  getSwarmGeo: () =>
    ipcRenderer.invoke('swarm:getGeo'),

  // Tracker management
  getTrackers: (id: string) =>
    ipcRenderer.invoke('downloads:getTrackers', id),

  addTracker: (id: string, url: string) =>
    ipcRenderer.invoke('downloads:addTracker', id, url),

  removeTracker: (id: string, url: string) =>
    ipcRenderer.invoke('downloads:removeTracker', id, url),

  reannounceDownload: (id: string) =>
    ipcRenderer.invoke('downloads:reannounce', id),

  getPieces: (id: string) =>
    ipcRenderer.invoke('downloads:getPieces', id),

  setDownloadLocation: (id: string, location: string, move: boolean) =>
    ipcRenderer.invoke('downloads:setLocation', id, location, move),

  // Watch folder
  getWatchFolderStatus: () =>
    ipcRenderer.invoke('watchFolder:getStatus'),

  setWatchFolder: (folderPath: string, enabled: boolean, deleteAfterAdd: boolean) =>
    ipcRenderer.invoke('watchFolder:set', folderPath, enabled, deleteAfterAdd),

  // Priority 2: RSS
  rss: {
    getFeeds: () => ipcRenderer.invoke('rss:getFeeds'),
    addFeed: (feed: any) => ipcRenderer.invoke('rss:addFeed', feed),
    updateFeed: (id: string, updates: any) => ipcRenderer.invoke('rss:updateFeed', id, updates),
    removeFeed: (id: string) => ipcRenderer.invoke('rss:removeFeed', id),
    checkFeed: (id: string) => ipcRenderer.invoke('rss:checkFeed', id),
    checkAll: () => ipcRenderer.invoke('rss:checkAll'),
    getItems: (feedId: string) => ipcRenderer.invoke('rss:getItems', feedId),
    markDownloaded: (guid: string) => ipcRenderer.invoke('rss:markDownloaded', guid),
    clearItems: (feedId?: string, onlyDownloaded?: boolean) => ipcRenderer.invoke('rss:clearItems', feedId, onlyDownloaded),
    markRead: (guids: string[], read?: boolean) => ipcRenderer.invoke('rss:markRead', guids, read),
    markFeedRead: (feedId?: string) => ipcRenderer.invoke('rss:markFeedRead', feedId),
    ignoreItems: (guids: string[], ignored?: boolean) => ipcRenderer.invoke('rss:ignoreItems', guids, ignored),
    exportOPML: () => ipcRenderer.invoke('rss:exportOPML'),
    importOPML: () => ipcRenderer.invoke('rss:importOPML'),
    getRules: () => ipcRenderer.invoke('rss:getRules'),
    addRule: (rule: any) => ipcRenderer.invoke('rss:addRule', rule),
    updateRule: (id: string, updates: any) => ipcRenderer.invoke('rss:updateRule', id, updates),
    removeRule: (id: string) => ipcRenderer.invoke('rss:removeRule', id),
    previewRule: (rule: any) => ipcRenderer.invoke('rss:previewRule', rule),
    forecastRule: (rule: import('../shared/types').RSSRule) => ipcRenderer.invoke('rss:forecastRule', rule),
    runRule: (id: string) => ipcRenderer.invoke('rss:runRule', id),
  },

  // Priority 2: Search
  search: {
    getDownloadHistory: () => ipcRenderer.invoke('search:getDownloadHistory'),
    clearDownloadHistory: () => ipcRenderer.invoke('search:clearDownloadHistory'),
    start: (query: string, category?: string, refresh?: boolean, providerId?: string) =>
      ipcRenderer.invoke('search:start', query, category, refresh, providerId),
    more: (page: string) => ipcRenderer.invoke('search:more', page),
    cancel: (searchId: string) => ipcRenderer.invoke('search:cancel', searchId),
    onProgress: (callback: (progress: SearchProgress) => void): (() => void) => {
      const handler = (_event: IpcRendererEvent, progress: SearchProgress) => callback(progress);
      ipcRenderer.on('search:progress', handler);
      return () => { ipcRenderer.removeListener('search:progress', handler); };
    },
    login: (id: string) => ipcRenderer.invoke('search:login', id),
    logout: (id: string) => ipcRenderer.invoke('search:logout', id),
    getNetworkSettings: () => ipcRenderer.invoke('search:getNetworkSettings'),
    saveNetworkProfile: (profile: any) => ipcRenderer.invoke('search:saveNetworkProfile', profile),
    setNetworkAccess: (id: string, access: any) => ipcRenderer.invoke('search:setNetworkAccess', id, access),
    resolveSource: (refs: string[]) => ipcRenderer.invoke('search:resolveSource', refs),
    releaseDetails: (refs: string[], requestId: string, selected?: string, refresh?: boolean) => ipcRenderer.invoke('search:releaseDetails', refs, requestId, selected, refresh),
    releaseImage: (assetId: string, requestId: string) => ipcRenderer.invoke('search:releaseImage', assetId, requestId),
    cancelPreview: (requestId: string) => ipcRenderer.invoke('search:cancelPreview', requestId),
    getProviders: () => ipcRenderer.invoke('search:getProviders'),
    addProvider: (provider: any) => ipcRenderer.invoke('search:addProvider', provider),
    updateProvider: (id: string, updates: any) => ipcRenderer.invoke('search:updateProvider', id, updates),
    removeProvider: (id: string) => ipcRenderer.invoke('search:removeProvider', id),
    testProvider: (id: string) => ipcRenderer.invoke('search:testProvider', id),
    getCategories: () => ipcRenderer.invoke('search:getCategories'),
    readManifest: (scriptPath: string) => ipcRenderer.invoke('search:readManifest', scriptPath),
    checkPython: (force?: boolean) => ipcRenderer.invoke('search:checkPython', force),
  },

  // Cast to a device on the LAN
  cast: {
    start: (id: string, fileIndex: number): Promise<{ url: string; lan: string; port: number } | null> =>
      ipcRenderer.invoke('cast:start', id, fileIndex),
    stop: (id: string, fileIndex: number): Promise<{ ok: boolean }> =>
      ipcRenderer.invoke('cast:stop', id, fileIndex),
    remoteStart: (id: string, fileIndex: number): Promise<{ url: string; sessionId: string }> =>
      ipcRenderer.invoke('cast:remoteStart', id, fileIndex),
    remoteStop: (sessionId: string): Promise<{ ok: boolean }> =>
      ipcRenderer.invoke('cast:remoteStop', sessionId),
    tvList: (): Promise<Array<{ name: string; host: string }>> => ipcRenderer.invoke('cast:tvList'),
    tvRefresh: (): Promise<Array<{ name: string; host: string }>> => ipcRenderer.invoke('cast:tvRefresh'),
    tvPlay: (id: string, fileIndex: number, host: string): Promise<{ ok: boolean }> =>
      ipcRenderer.invoke('cast:tvPlay', id, fileIndex, host),
    tvControl: (host: string, action: 'pause' | 'resume' | 'stop'): Promise<{ ok: boolean }> =>
      ipcRenderer.invoke('cast:tvControl', host, action),
  },

  // Subtitles
  subtitles: {
    list: (id: string, fileIndex: number): Promise<Array<{ key: string; label: string; lang?: string; source: 'embedded' | 'external' }>> =>
      ipcRenderer.invoke('subtitles:list', id, fileIndex),
    get: (id: string, fileIndex: number, key: string): Promise<string> =>
      ipcRenderer.invoke('subtitles:get', id, fileIndex, key),
  },

  // Audio tracks (multi-audio MKV)
  audioTracks: {
    list: (id: string, fileIndex: number): Promise<Array<{ index: number; label: string; lang?: string; isDefault?: boolean }>> =>
      ipcRenderer.invoke('audioTracks:list', id, fileIndex),
  },

  publicShares: {
    getRegistry: () => ipcRenderer.invoke('publicShares:getRegistry'),
    setRegistry: address => ipcRenderer.invoke('publicShares:setRegistry', address),
    checkRegistry: address => ipcRenderer.invoke('publicShares:checkRegistry', address),
    savePilotKit: () => ipcRenderer.invoke('publicShares:savePilotKit'),
    capabilities: () => ipcRenderer.invoke('publicShares:capabilities'),
    refresh: id => ipcRenderer.invoke('publicShares:refresh', id),
    download: id => ipcRenderer.invoke('publicShares:download', id),
    publish: () => ipcRenderer.invoke('publicShares:publish'),
    export: id => ipcRenderer.invoke('publicShares:export', id),
  },

  // Friend swarms / private rooms (Phase 3)
  rooms: {
    publications: {
      list: roomId => ipcRenderer.invoke('rooms:publicationsList', roomId),
      open: filename => ipcRenderer.invoke('rooms:publicationsOpen', filename),
      publish: roomId => ipcRenderer.invoke('rooms:publicationsPublish', roomId),
      save: (roomId, id, kind) => ipcRenderer.invoke('rooms:publicationsSave', roomId, id, kind),
    },
    documents: {
      requestAccess: (roomId, id, expected) => ipcRenderer.invoke('rooms:docsRequestAccess', roomId, id, expected),
      dismissAccess: (roomId, id, requestId) => ipcRenderer.invoke('rooms:docsDismissAccess', roomId, id, requestId),
      view: roomId => ipcRenderer.invoke('rooms:docsView', roomId),
      create: (roomId, title, language, text, writers) => ipcRenderer.invoke('rooms:docsCreate', roomId, title, language, text, writers),
      open: (roomId, id) => ipcRenderer.invoke('rooms:docsOpen', roomId, id),
      poll: (roomId, token, version) => ipcRenderer.invoke('rooms:docsPoll', roomId, token, version),
      update: (roomId, token, data) => ipcRenderer.invoke('rooms:docsUpdate', roomId, token, data),
      close: (roomId, token) => ipcRenderer.invoke('rooms:docsClose', roomId, token),
      presence: (roomId, token, value) => ipcRenderer.invoke('rooms:docsPresence', roomId, token, value),
      policy: (roomId, id, expected, title, writers, archived) => ipcRenderer.invoke('rooms:docsPolicy', roomId, id, expected, title, writers, archived),
      history: (roomId, token) => ipcRenderer.invoke('rooms:docsHistory', roomId, token),
      snapshot: (roomId, token, label) => ipcRenderer.invoke('rooms:docsSnapshot', roomId, token, label),
      keepDraft: (roomId, token, text) => ipcRenderer.invoke('rooms:docsKeepDraft', roomId, token, text),
      restore: (roomId, token, id) => ipcRenderer.invoke('rooms:docsRestore', roomId, token, id),
      review: (roomId, token, choice) => ipcRenderer.invoke('rooms:docsReview', roomId, token, choice),
      export: (roomId, token) => ipcRenderer.invoke('rooms:docsExport', roomId, token),
    },
    fileSync: {
      openEditor: (roomId, rootId, entryId) => ipcRenderer.invoke('rooms:syncEditorOpen', roomId, rootId, entryId),
      saveEditor: (roomId, token, text) => ipcRenderer.invoke('rooms:syncEditorSave', roomId, token, text),
      closeEditor: (roomId, token) => ipcRenderer.invoke('rooms:syncEditorClose', roomId, token),
      rights: (roomId, rootId, writers, moves, deletes) => ipcRenderer.invoke('rooms:syncRights', roomId, rootId, writers, moves, deletes),
      prepareDelete: (roomId, rootId, entryId, resolve) => ipcRenderer.invoke('rooms:syncDeletePreview', roomId, rootId, entryId, resolve),
      missing: (roomId, rootId) => ipcRenderer.invoke('rooms:syncMissing', roomId, rootId),
      prepareMissingDelete: (roomId, rootId, entryId, stamp, acknowledgeMass) => ipcRenderer.invoke('rooms:syncMissingDeletePreview', roomId, rootId, entryId, stamp, acknowledgeMass),
      confirmDelete: (roomId, previewId, keepBoth) => ipcRenderer.invoke('rooms:syncDeleteConfirm', roomId, previewId, keepBoth),
      logPreview: (roomId, rootId) => ipcRenderer.invoke('rooms:syncLogPreview', roomId, rootId),
      checkpointPreview: (roomId, rootId) => ipcRenderer.invoke('rooms:syncCheckpointPreview', roomId, rootId),
      fetchHistory: (roomId, rootId, entryId) => ipcRenderer.invoke('rooms:syncHistoryFetch', roomId, rootId, entryId),
      checkpointConfirm: (roomId, previewId) => ipcRenderer.invoke('rooms:syncCheckpointConfirm', roomId, previewId),
      compactLog: (roomId, previewId) => ipcRenderer.invoke('rooms:syncLogConfirm', roomId, previewId),
      prepareMove: (roomId, rootId, entryId, toPath) => ipcRenderer.invoke('rooms:syncMovePreview', roomId, rootId, entryId, toPath),
      confirmMove: (roomId, previewId) => ipcRenderer.invoke('rooms:syncMoveConfirm', roomId, previewId),
      pathConflict: (roomId, rootId, entryId) => ipcRenderer.invoke('rooms:syncPathConflict', roomId, rootId, entryId),
      preparePathResolution: (roomId, rootId, entryId, revisionId, toPath) => ipcRenderer.invoke('rooms:syncPathPreview', roomId, rootId, entryId, revisionId, toPath),
      confirmPathResolution: (roomId, previewId) => ipcRenderer.invoke('rooms:syncPathConfirm', roomId, previewId),
      metadata: (roomId, rootId, keep) => ipcRenderer.invoke('rooms:syncMetadata', roomId, rootId, keep),
      metadataExport: (roomId, rootId, password) => ipcRenderer.invoke('rooms:syncMetadataExport', roomId, rootId, password),
      metadataImport: (roomId, rootId, password) => ipcRenderer.invoke('rooms:syncMetadataImport', roomId, rootId, password),
      metadataConfirm: (roomId, previewId) => ipcRenderer.invoke('rooms:syncMetadataConfirm', roomId, previewId),
      confirmRights: (roomId, previewId) => ipcRenderer.invoke('rooms:syncRightsConfirm', roomId, previewId),
      filters: (roomId, rootId, rules) => ipcRenderer.invoke('rooms:syncFilters', roomId, rootId, rules),
      filterPage: (roomId, previewId, offset) => ipcRenderer.invoke('rooms:syncFilterPage', roomId, previewId, offset),
      confirmFilters: (roomId, previewId) => ipcRenderer.invoke('rooms:syncFilterConfirm', roomId, previewId),
      conflict: (roomId, rootId, entryId) => ipcRenderer.invoke('rooms:syncConflictPreview', roomId, rootId, entryId),
      resolveConflict: (roomId, previewId, choice) => ipcRenderer.invoke('rooms:syncConflictConfirm', roomId, previewId, choice),
      deferConflict: (roomId, rootId, entryId) => ipcRenderer.invoke('rooms:syncConflictDefer', roomId, rootId, entryId),
      history: (roomId, rootId, entryId, offset) => ipcRenderer.invoke('rooms:syncHistory', roomId, rootId, entryId, offset),
      prepareRestore: (roomId, rootId, revisionId) => ipcRenderer.invoke('rooms:syncRestorePreview', roomId, rootId, revisionId),
      restore: (roomId, previewId) => ipcRenderer.invoke('rooms:syncRestoreConfirm', roomId, previewId),
      cache: (roomId, rootId, limitBytes) => ipcRenderer.invoke('rooms:syncCache', roomId, rootId, limitBytes),
      backups: (roomId, rootId, policy) => ipcRenderer.invoke('rooms:syncBackups', roomId, rootId, policy),
      backupPage: (roomId, previewId, offset) => ipcRenderer.invoke('rooms:syncBackupPage', roomId, previewId, offset),
      confirmBackups: (roomId, previewId) => ipcRenderer.invoke('rooms:syncBackupConfirm', roomId, previewId),
      trashPreview: (roomId, rootId, selected) => ipcRenderer.invoke('rooms:syncTrashPreview', roomId, rootId, selected),
      trashPage: (roomId, previewId, offset) => ipcRenderer.invoke('rooms:syncTrashPage', roomId, previewId, offset),
      trashConfirm: (roomId, previewId) => ipcRenderer.invoke('rooms:syncTrashConfirm', roomId, previewId),
      trashExport: (roomId, previewId, operationId) => ipcRenderer.invoke('rooms:syncTrashExport', roomId, previewId, operationId),
      state: roomId => ipcRenderer.invoke('rooms:syncState', roomId),
      files: (roomId, rootId, offset, trash) => ipcRenderer.invoke('rooms:syncFiles', roomId, rootId, offset, trash),
      choose: (roomId, choice) => ipcRenderer.invoke('rooms:syncChoose', roomId, choice),
      confirm: (roomId, previewId) => ipcRenderer.invoke('rooms:syncConfirm', roomId, previewId),
      action: (roomId, rootId, action, enabled) => ipcRenderer.invoke('rooms:syncAction', roomId, rootId, action, enabled),
    },
    getProfile: (): Promise<RoomProfile> => ipcRenderer.invoke('rooms:getProfile'),
    rollSpiralAvatars: (): Promise<import('../shared/spiral-roll').SpiralRollResult> => ipcRenderer.invoke('rooms:rollSpiralAvatars'),
    setProfile: (updates: Partial<Pick<RoomProfile, 'name' | 'avatarSeed' | 'color' | 'status' | 'avatarImg'>>): Promise<RoomProfile> =>
      ipcRenderer.invoke('rooms:setProfile', updates),
    create: (name: string, e2e?: boolean, autoFetch?: boolean): Promise<RoomState> => ipcRenderer.invoke('rooms:create', name, e2e, autoFetch),
    join: (code: string, autoFetch?: boolean): Promise<RoomState> => ipcRenderer.invoke('rooms:join', code, autoFetch),
    leave: (roomId: string, deleteFiles?: boolean, serverMode?: 'stop' | 'local'): Promise<{ ok: boolean }> => ipcRenderer.invoke('rooms:leave', roomId, deleteFiles, serverMode),
    list: (): Promise<RoomSummary[]> => ipcRenderer.invoke('rooms:list'),
    get: (roomId: string): Promise<RoomState | null> => ipcRenderer.invoke('rooms:get', roomId),
    engineStatus: (): Promise<RoomEngineStatus> => ipcRenderer.invoke('rooms:engineStatus'),
    diagnose: (roomId: string): Promise<import('../shared/room-diagnostics').RoomDiagnosticReport> => ipcRenderer.invoke('rooms:diagnose', roomId),
    preflight: (roomId, action, targetId) => ipcRenderer.invoke('rooms:preflight', roomId, action, targetId),
    retryConnection: (roomId: string): Promise<import('../shared/room-diagnostics').RoomDiagnosticReport> => ipcRenderer.invoke('rooms:retryConnection', roomId),
    probeConnection: (roomId: string): Promise<import('../shared/room-connection-help').RoomNetworkProbe> => ipcRenderer.invoke('rooms:probeConnection', roomId),
    exportDiagnostics: (roomId: string): Promise<{ success: boolean }> => ipcRenderer.invoke('rooms:exportDiagnostics', roomId),
    addFiles: (roomId: string, paths: string[], folderId?: string): Promise<import('../shared/room-file-add').RoomFileAddResult> => ipcRenderer.invoke('rooms:addFiles', roomId, paths, folderId),
    pickAndAddFiles: (roomId: string, folderId?: string): Promise<import('../shared/room-file-add').RoomFileAddResult | null> => ipcRenderer.invoke('rooms:pickAndAddFiles', roomId, folderId),
    pickFileUpdate: (roomId: string, fileId: string): Promise<import('../shared/room-file-add').RoomFileAddResult | null> => ipcRenderer.invoke('rooms:pickFileUpdate', roomId, fileId),
    shareDownload: (roomId: string, downloadId: string, selectedPaths?: string[], folderName?: string): Promise<import('../shared/room-file-add').RoomFileAddResult> =>
      ipcRenderer.invoke('rooms:shareDownload', roomId, downloadId, selectedPaths, folderName),
    listShareableFiles: (downloadId: string): Promise<import('../shared/room-file-add').RoomShareableList> =>
      ipcRenderer.invoke('rooms:listShareableFiles', downloadId),
    onAddFilesProgress: (callback: (progress: import('../shared/room-file-add').RoomFileAddProgress) => void) => {
      const listener = (_event: IpcRendererEvent, progress: import('../shared/room-file-add').RoomFileAddProgress) => callback(progress);
      ipcRenderer.on('rooms:addFilesProgress', listener);
      return () => { ipcRenderer.removeListener('rooms:addFilesProgress', listener); };
    },
    openFolder: (roomId: string): Promise<void> => ipcRenderer.invoke('rooms:openFolder', roomId),
    openFile: (roomId: string, fileId: string): Promise<void> => ipcRenderer.invoke('rooms:openFile', roomId, fileId),
    revealFile: (roomId: string, fileId: string): Promise<void> => ipcRenderer.invoke('rooms:revealFile', roomId, fileId),
    watchFile: (roomId: string, fileId: string): Promise<{ directUrl: string; hlsUrl: string; playerUrl: string; coverUrl?: string; direct: boolean; kind: string; name: string; streaming?: boolean }> =>
      ipcRenderer.invoke('rooms:watchFile', roomId, fileId),
    imageUrl: (roomId: string, fileId: string): Promise<{ url: string }> =>
      ipcRenderer.invoke('rooms:imageUrl', roomId, fileId),
    subtitleList: (roomId: string, fileId: string): Promise<Array<{ key: string; label: string; lang?: string; source: 'embedded' | 'external' }>> =>
      ipcRenderer.invoke('rooms:subtitleList', roomId, fileId),
    subtitleGet: (roomId: string, fileId: string, key: string): Promise<string> =>
      ipcRenderer.invoke('rooms:subtitleGet', roomId, fileId, key),
    releaseFile: (roomId: string, fileId: string): Promise<{ ok: boolean }> =>
      ipcRenderer.invoke('rooms:releaseFile', roomId, fileId),
    reseedFile: (roomId: string, fileId: string): Promise<{ ok: boolean }> =>
      ipcRenderer.invoke('rooms:reseedFile', roomId, fileId),
    setWatchHost: (roomId: string, hostId: string): Promise<RoomState> => ipcRenderer.invoke('rooms:setWatchHost', roomId, hostId),
    broadcastSync: (roomId: string, payload: import('../shared/room-watch-sync').WatchInput): Promise<{ ok: boolean }> =>
      ipcRenderer.invoke('rooms:broadcastSync', roomId, payload),
    removeFile: (roomId: string, fileId: string): Promise<{ ok: boolean }> =>
      ipcRenderer.invoke('rooms:removeFile', roomId, fileId),
    removeFiles: (roomId: string, fileIds: string[]): Promise<{ ok: boolean }> =>
      ipcRenderer.invoke('rooms:removeFiles', roomId, fileIds),
    rename: (roomId: string, name: string): Promise<RoomState> =>
      ipcRenderer.invoke('rooms:rename', roomId, name),
    setTopic: (roomId: string, text: string): Promise<RoomState> =>
      ipcRenderer.invoke('rooms:setTopic', roomId, text),
    requestFile: (roomId: string, text: string): Promise<{ ok: boolean }> =>
      ipcRenderer.invoke('rooms:requestFile', roomId, text),
    markRead: (roomId: string, messageId?: string): Promise<{ ok: boolean }> =>
      ipcRenderer.invoke('rooms:markRead', roomId, messageId),
    pinChat: (roomId: string, messageId: string, on: boolean): Promise<{ ok: boolean }> => ipcRenderer.invoke('rooms:pinChat', roomId, messageId, on),
    searchChat: (roomId: string, filter: import('../shared/room-chat-tools').RoomChatFilter, before?: string): Promise<import('../shared/room-chat-tools').RoomChatSearchPage> => ipcRenderer.invoke('rooms:searchChat', roomId, filter, before),
    setActiveRoom: (roomId: string | null): Promise<{ ok: boolean }> =>
      ipcRenderer.invoke('rooms:setActiveRoom', roomId),
    voice: {
      join: (roomId: string): Promise<{ ok: boolean; warning?: string }> => ipcRenderer.invoke('rooms:voiceJoin', roomId),
      leave: (roomId: string): Promise<{ ok: boolean }> => ipcRenderer.invoke('rooms:voiceLeave', roomId),
      reconnect: (roomId: string): Promise<{ ok: boolean }> => ipcRenderer.invoke('rooms:voiceReconnect', roomId),
      mute: (roomId: string, muted: boolean): Promise<{ ok: boolean }> => ipcRenderer.invoke('rooms:voiceMute', roomId, muted),
      deafen: (roomId: string, deafened: boolean): Promise<{ ok: boolean }> => ipcRenderer.invoke('rooms:voiceDeafen', roomId, deafened),
      volume: (roomId: string, memberId: string, volume: number): Promise<{ ok: boolean }> => ipcRenderer.invoke('rooms:voiceVolume', roomId, memberId, volume),
      inputMode: (roomId: string, mode: string): Promise<{ ok: boolean }> => ipcRenderer.invoke('rooms:voiceInputMode', roomId, mode),
      ptt: (roomId: string, active: boolean): Promise<{ ok: boolean }> => ipcRenderer.invoke('rooms:voicePtt', roomId, active),
      settings: (settings: VoiceSettings): Promise<{ ok: boolean }> => ipcRenderer.invoke('rooms:voiceSettings', settings),
      globalPtt: (enabled: boolean, code: string): Promise<{ ok: boolean; available: boolean; supported: boolean }> =>
        ipcRenderer.invoke('rooms:voiceGlobalPtt', enabled, code),
      devices: (): Promise<VoiceDeviceInfo[]> => ipcRenderer.invoke('rooms:voiceDevices'),
      micTestStart: (settings: VoiceSettings, monitor?: boolean): Promise<{ ok: boolean }> => ipcRenderer.invoke('rooms:voiceMicTestStart', settings, monitor),
      micTestStop: (): Promise<{ ok: boolean }> => ipcRenderer.invoke('rooms:voiceMicTestStop'),
      speakerTestStart: (settings: VoiceSettings): Promise<{ ok: boolean }> => ipcRenderer.invoke('rooms:voiceSpeakerTestStart', settings),
      speakerTestStop: (): Promise<{ ok: boolean }> => ipcRenderer.invoke('rooms:voiceSpeakerTestStop'),
    },
    screen: {
      sources: (): Promise<ScreenSourceInfo[]> => ipcRenderer.invoke('rooms:screenSources'),
      previewSource: (id: string): Promise<string | null> => ipcRenderer.invoke('rooms:screenSourcePreview', id),
      shareStart: (roomId: string, sourceId: string, withAudio?: boolean, settings?: import('../shared/screen-share').ScreenShareSettings): Promise<{ ok: boolean }> => ipcRenderer.invoke('rooms:screenShareStart', roomId, sourceId, withAudio, settings),
      shareStop: (roomId: string): Promise<{ ok: boolean }> => ipcRenderer.invoke('rooms:screenShareStop', roomId),
      configure: (roomId: string, settings: import('../shared/screen-share').ScreenShareSettings): Promise<{ ok: boolean }> => ipcRenderer.invoke('rooms:screenConfigure', roomId, settings),
      playback: (roomId: string, memberId: string, volume: number, muted: boolean): Promise<{ ok: boolean }> => ipcRenderer.invoke('rooms:screenPlayback', roomId, memberId, volume, muted),
      watchStart: (roomId: string, memberId: string): Promise<{ ok: boolean }> => ipcRenderer.invoke('rooms:screenWatchStart', roomId, memberId),
      watchStop: (roomId: string, memberId: string): Promise<{ ok: boolean }> => ipcRenderer.invoke('rooms:screenWatchStop', roomId, memberId),
      signal: (roomId: string, memberId: string, kind: 'answer' | 'ice', data: unknown): Promise<{ ok: boolean }> =>
        ipcRenderer.invoke('rooms:screenSignal', roomId, memberId, kind, data),
    },
    // Serverless virtual-LAN (Havvn LAN) for games.
    lan: {
      start: (roomId: string, memberIds: string[]): Promise<{ ok: boolean; sessionId?: string; warning?: string }> =>
        ipcRenderer.invoke('rooms:lanStart', roomId, memberIds),
      stop: (roomId: string): Promise<{ ok: boolean }> => ipcRenderer.invoke('rooms:lanStop', roomId),
      retry: (roomId: string): Promise<{ ok: boolean }> => ipcRenderer.invoke('rooms:lanRetry', roomId),
      invite: (roomId: string, memberId: string): Promise<{ ok: boolean }> => ipcRenderer.invoke('rooms:lanInvite', roomId, memberId),
      accept: (roomId: string): Promise<{ ok: boolean; warning?: string }> => ipcRenderer.invoke('rooms:lanAccept', roomId),
      evict: (roomId: string, memberId: string): Promise<{ ok: boolean }> => ipcRenderer.invoke('rooms:lanEvict', roomId, memberId),
      prefs: (roomId: string): Promise<LanRoomPrefs> => ipcRenderer.invoke('rooms:lanPrefs', roomId),
      diagnose: (roomId: string): Promise<LanDiagReport> => ipcRenderer.invoke('rooms:lanDiagnose', roomId),
      // Relay willingness is GLOBAL (one uplink, not one room) — no roomId.
      setRelay: (enabled: boolean): Promise<{ ok: boolean }> => ipcRenderer.invoke('rooms:lanSetRelay', enabled),
      allowApp: (roomId: string): Promise<{ ok: boolean; canceled?: boolean; exe?: string; rule?: string; error?: string }> =>
        ipcRenderer.invoke('rooms:lanAllowApp', roomId),
    },
    // Game servers hosted inside a room (Minecraft and friends).
    servers: {
      preparation: (roomId, input) => ipcRenderer.invoke('rooms:srvPreparation', roomId, input),
      state: (roomId: string): Promise<RoomServerState> => ipcRenderer.invoke('rooms:srvState', roomId),
      versions: (moduleId: string): Promise<GameVersionRef[]> => ipcRenderer.invoke('rooms:srvVersions', moduleId),
      legalGate: (moduleId: string): Promise<{ id: string; labelKey: string; url: string; accepted: boolean } | null> =>
        ipcRenderer.invoke('rooms:srvLegalGate', moduleId),
      acceptLegal: (moduleId: string): Promise<{ ok: boolean }> => ipcRenderer.invoke('rooms:srvAcceptLegal', moduleId),
      createForm: (roomId: string, moduleId: string): Promise<{ schema: ConfigField[]; values: Record<string, string> }> =>
        ipcRenderer.invoke('rooms:srvCreateForm', roomId, moduleId),
      create: (
        roomId: string, moduleId: string, refId: string, name?: string,
        config?: Record<string, string>,
      ): Promise<{ instanceId: string }> =>
        ipcRenderer.invoke('rooms:srvCreate', roomId, moduleId, refId, name, config),
      pickImport: (moduleId: string) => ipcRenderer.invoke('rooms:srvPickImport', moduleId),
      discardImport: (stagingId: string): Promise<{ ok: boolean }> =>
        ipcRenderer.invoke('rooms:srvDiscardImport', stagingId),
      createImported: (
        roomId: string, moduleId: string, stagingId: string, candidateId: string,
        name?: string, javaMajor?: number,
      ): Promise<{ instanceId: string }> =>
        ipcRenderer.invoke('rooms:srvCreateImported', roomId, moduleId, stagingId, candidateId, name, javaMajor),
      remove: (instanceId: string, deleteFiles: boolean): Promise<{ ok: boolean }> =>
        ipcRenderer.invoke('rooms:srvDelete', instanceId, deleteFiles),
      start: (instanceId: string): Promise<{ ok: boolean; reason?: string }> => ipcRenderer.invoke('rooms:srvStart', instanceId),
      stop: (instanceId: string): Promise<{ ok: boolean; reason?: string }> => ipcRenderer.invoke('rooms:srvStop', instanceId),
      restart: (instanceId: string): Promise<{ ok: boolean; reason?: string }> => ipcRenderer.invoke('rooms:srvRestart', instanceId),
      reinstall: (instanceId: string): Promise<{ ok: boolean }> => ipcRenderer.invoke('rooms:srvInstall', instanceId),
      cancelInstall: (instanceId: string): Promise<{ ok: boolean }> => ipcRenderer.invoke('rooms:srvCancelInstall', instanceId),
      checkUpdate: (instanceId: string): Promise<{ current: string; available: string | null }> =>
        ipcRenderer.invoke('rooms:srvCheckUpdate', instanceId),
      applyUpdate: (instanceId: string): Promise<{ ok: boolean }> => ipcRenderer.invoke('rooms:srvApplyUpdate', instanceId),
      health: (instanceId: string, roomId?: string) => ipcRenderer.invoke('rooms:srvHealth', instanceId, roomId),
      queryTicks: (instanceId: string) => ipcRenderer.invoke('rooms:srvQueryTicks', instanceId),
      command: (instanceId: string, command: string, roomId?: string): Promise<{ ok: boolean; reason?: string }> =>
        ipcRenderer.invoke('rooms:srvCommand', instanceId, command, roomId),
      clearFailure: (instanceId: string): Promise<{ ok: boolean }> => ipcRenderer.invoke('rooms:srvClearFailure', instanceId),
      setAutoRestart: (instanceId: string, enabled: boolean): Promise<{ ok: boolean }> =>
        ipcRenderer.invoke('rooms:srvSetAutoRestart', instanceId, enabled),
      getConfig: (instanceId: string): Promise<{ schema: ConfigField[]; values: Record<string, string> }> =>
        ipcRenderer.invoke('rooms:srvGetConfig', instanceId),
      saveConfig: (instanceId: string, values: Record<string, string>): Promise<{ ok: boolean }> =>
        ipcRenderer.invoke('rooms:srvSaveConfig', instanceId, values),
      openFolder: (instanceId: string): Promise<{ ok: boolean }> => ipcRenderer.invoke('rooms:srvOpenFolder', instanceId),
      /** Console lines newer than `after`; the renderer keeps the last seq it saw. */
      console: (instanceId: string, after?: number, roomId?: string): Promise<ConsoleLine[]> =>
        ipcRenderer.invoke('rooms:srvConsole', instanceId, after ?? 0, roomId),
      /** Live console tail. Main only streams while at least one listener is
       *  attached, so a closed panel costs nothing. */
      onConsole: (cb: (payload: { instanceId: string; lines: ConsoleLine[] }) => void): (() => void) => {
        const listener = (_e: unknown, payload: { instanceId: string; lines: ConsoleLine[] }): void => cb(payload);
        ipcRenderer.on('rooms:srvConsoleLines', listener);
        return () => { ipcRenderer.removeListener('rooms:srvConsoleLines', listener); };
      },
      watchConsole: (instanceId: string | null): Promise<{ ok: boolean }> =>
        ipcRenderer.invoke('rooms:srvWatchConsole', instanceId),
      content: (instanceId: string): Promise<ServerContentState> =>
        ipcRenderer.invoke('rooms:srvContent', instanceId),
      setContentFolder: (instanceId: string, slotId: string, folderId: string): Promise<{ ok: boolean }> =>
        ipcRenderer.invoke('rooms:srvSetContentFolder', instanceId, slotId, folderId),
      clearContentFolder: (instanceId: string, slotId: string): Promise<{ ok: boolean }> =>
        ipcRenderer.invoke('rooms:srvClearContentFolder', instanceId, slotId),
      syncContent: (instanceId: string): Promise<ServerContentState> =>
        ipcRenderer.invoke('rooms:srvSyncContent', instanceId),
      consentContent: (hashes: string[]): Promise<{ ok: boolean }> =>
        ipcRenderer.invoke('rooms:srvConsentContent', hashes),
      roomFolders: (roomId: string): Promise<Array<{ id: string; name: string }>> =>
        ipcRenderer.invoke('rooms:srvRoomFolders', roomId),
      schedule: (instanceId: string): Promise<ServerScheduleState> =>
        ipcRenderer.invoke('rooms:srvSchedule', instanceId),
      setScheduleEnabled: (instanceId: string, enabled: boolean): Promise<{ ok: boolean }> =>
        ipcRenderer.invoke('rooms:srvSetScheduleEnabled', instanceId, enabled),
      saveSchedule: (instanceId: string, rules: ServerScheduleRule[]): Promise<{ ok: boolean }> =>
        ipcRenderer.invoke('rooms:srvSaveSchedule', instanceId, rules),
      access: (instanceId: string): Promise<ServerAccessState> =>
        ipcRenderer.invoke('rooms:srvAccess', instanceId),
      grantOperator: (instanceId: string, memberId: string): Promise<{ ok: boolean }> =>
        ipcRenderer.invoke('rooms:srvGrantOperator', instanceId, memberId),
      revokeOperator: (instanceId: string, memberId: string): Promise<{ ok: boolean }> =>
        ipcRenderer.invoke('rooms:srvRevokeOperator', instanceId, memberId),
      backups: (instanceId: string) => ipcRenderer.invoke('rooms:srvBackups', instanceId),
      createBackup: (instanceId: string, label?: string, kind?: 'world' | 'server') =>
        ipcRenderer.invoke('rooms:srvCreateBackup', instanceId, label, kind),
      restoreBackup: (instanceId: string, backupId: string) =>
        ipcRenderer.invoke('rooms:srvRestoreBackup', instanceId, backupId),
      deleteBackup: (instanceId: string, backupId: string) =>
        ipcRenderer.invoke('rooms:srvDeleteBackup', instanceId, backupId),
      openBackupsFolder: (instanceId: string): Promise<{ ok: boolean }> =>
        ipcRenderer.invoke('rooms:srvOpenBackups', instanceId),
      players: (instanceId: string) => ipcRenderer.invoke('rooms:srvPlayers', instanceId),
      savePlayers: (instanceId: string, patch: object): Promise<{ ok: boolean }> =>
        ipcRenderer.invoke('rooms:srvSavePlayers', instanceId, patch),
      setUseSystemJava: (instanceId: string, enabled: boolean): Promise<{ ok: boolean }> =>
        ipcRenderer.invoke('rooms:srvSetUseSystemJava', instanceId, enabled),
      setContentAutoSync: (instanceId: string, enabled: boolean): Promise<{ ok: boolean }> =>
        ipcRenderer.invoke('rooms:srvSetContentAutoSync', instanceId, enabled),
      systemJava: (): Promise<{ available: boolean; version?: string; major?: number }> =>
        ipcRenderer.invoke('rooms:srvSystemJava'),
      /** Pushed whenever anything about a room's servers changed. */
      onUpdate: (cb: (payload: { roomId: string; state: RoomServerState }) => void): (() => void) => {
        const listener = (_e: unknown, payload: { roomId: string; state: RoomServerState }): void => cb(payload);
        ipcRenderer.on('rooms:srvUpdate', listener);
        return () => { ipcRenderer.removeListener('rooms:srvUpdate', listener); };
      },
    },
    createFolder: (roomId: string, name: string, icon: string, color: string, parentId?: string): Promise<RoomState> =>
      ipcRenderer.invoke('rooms:createFolder', roomId, name, icon, color, parentId),
    updateFolder: (roomId: string, folderId: string, patch: { name?: string; icon?: string; color?: string; parentId?: string | null }): Promise<RoomState> =>
      ipcRenderer.invoke('rooms:updateFolder', roomId, folderId, patch),
    deleteFolder: (roomId: string, folderId: string): Promise<RoomState> =>
      ipcRenderer.invoke('rooms:deleteFolder', roomId, folderId),
    assignFile: (roomId: string, fileId: string, folderId: string | null): Promise<RoomState> =>
      ipcRenderer.invoke('rooms:assignFile', roomId, fileId, folderId),
    assignFiles: (roomId: string, fileIds: string[], folderId: string | null): Promise<RoomState> =>
      ipcRenderer.invoke('rooms:assignFiles', roomId, fileIds, folderId),
    setFolderAutoFetch: (roomId: string, folderId: string, mode: boolean | null): Promise<import('../shared/types').RoomPreferenceResult> =>
      ipcRenderer.invoke('rooms:setFolderAutoFetch', roomId, folderId, mode),
    setMuted: (roomId: string, memberId: string, muted: boolean): Promise<import('../shared/types').RoomPreferenceResult> =>
      ipcRenderer.invoke('rooms:setMuted', roomId, memberId, muted),
    setAutoFetch: (roomId: string, autoFetch: boolean): Promise<import('../shared/types').RoomPreferenceResult> =>
      ipcRenderer.invoke('rooms:setAutoFetch', roomId, autoFetch),
    setNotifyMuted: (roomId: string, muted: boolean): Promise<{ ok: boolean }> =>
      ipcRenderer.invoke('rooms:setNotifyMuted', roomId, muted),
    setNotifyMode: (roomId: string, mode: import('../shared/room-chat-tools').RoomNotifyMode): Promise<{ ok: boolean }> => ipcRenderer.invoke('rooms:setNotifyMode', roomId, mode),
    setNotificationRule: (roomId: string, rule: import('../shared/notification-policy').NotificationRule, mode?: import('../shared/room-chat-tools').RoomNotifyMode): Promise<{ ok: boolean }> => ipcRenderer.invoke('rooms:setNotificationRule', roomId, rule, mode),
    fetchFile: (roomId: string, fileId: string): Promise<RoomState> =>
      ipcRenderer.invoke('rooms:fetchFile', roomId, fileId),
    approveRoomFiles: (roomId: string, fileIds: string[]): Promise<RoomState> => ipcRenderer.invoke('rooms:approveRoomFiles', roomId, fileIds),
    reviewRoomFileScan: (roomId: string, fileId: string, allowUnscanned: boolean): Promise<RoomState> =>
      ipcRenderer.invoke('rooms:reviewRoomFileScan', roomId, fileId, allowUnscanned),
    pauseReceive: (roomId: string, fileId: string): Promise<RoomState> => ipcRenderer.invoke('rooms:pauseReceive', roomId, fileId),
    prioritizeReceive: (roomId: string, fileId: string): Promise<RoomState> => ipcRenderer.invoke('rooms:prioritizeReceive', roomId, fileId),
    retryDecrypt: (roomId: string, fileId: string): Promise<{ ok: boolean }> =>
      ipcRenderer.invoke('rooms:retryDecrypt', roomId, fileId),
    setResources: (policy: import('../shared/room-resources').RoomResourcePolicy): Promise<import('../shared/room-resources').RoomResourceResult> => ipcRenderer.invoke('rooms:setResources', policy),
    setLimits: (roomId: string, upKbps: number, downKbps: number): Promise<import('../shared/types').RoomPreferenceResult> =>
      ipcRenderer.invoke('rooms:setLimits', roomId, upKbps, downKbps),
    kick: (roomId: string, memberId: string): Promise<{ ok: boolean }> =>
      ipcRenderer.invoke('rooms:kick', roomId, memberId),
    rotateKey: (roomId: string): Promise<RoomState> => ipcRenderer.invoke('rooms:rotateKey', roomId),
    setKeyRotation: (roomId: string, plan: import('../shared/room-key-rotation').RoomKeyRotationPlan | null): Promise<RoomState> =>
      ipcRenderer.invoke('rooms:setKeyRotation', roomId, plan),
    transferOwner: (roomId: string, memberId: string): Promise<RoomState> =>
      ipcRenderer.invoke('rooms:transferOwner', roomId, memberId),
    sendChat: (roomId: string, text: string, replyTo?: string, messageId?: string): Promise<import('../shared/types').RoomChatAck> =>
      ipcRenderer.invoke('rooms:sendChat', roomId, text, replyTo, messageId),
    chatDraft: (roomId: string): Promise<import('../shared/types').RoomChatDraft> => ipcRenderer.invoke('rooms:chatDraft', roomId),
    saveChatDraft: (roomId: string, draft: import('../shared/types').RoomChatDraft): Promise<{ ok: boolean }> => ipcRenderer.invoke('rooms:saveChatDraft', roomId, draft),
    editChat: (roomId: string, msgId: string, text: string): Promise<{ ok: boolean }> =>
      ipcRenderer.invoke('rooms:editChat', roomId, msgId, text),
    typing: (roomId: string): void => {
      // Fire-and-forget liveness ping — the engine rate-limits the broadcast.
      ipcRenderer.invoke('rooms:typing', roomId).catch(() => { /* ignore */ });
    },
    reactFile: (roomId: string, fileId: string, emoji: string): Promise<void> =>
      ipcRenderer.invoke('rooms:reactFile', roomId, fileId, emoji),
    reactChat: (roomId: string, msgId: string, emoji: string): Promise<void> =>
      ipcRenderer.invoke('rooms:reactChat', roomId, msgId, emoji),
    diskUsage: roomId => ipcRenderer.invoke('rooms:diskUsage', roomId),
    cleanupCopies: (roomId, previewId, fileIds) => ipcRenderer.invoke('rooms:cleanupCopies', roomId, previewId, fileIds),
    localHistory: (roomId, kind, before) => ipcRenderer.invoke('rooms:localHistory', roomId, kind, before),
    setHistoryRetention: (roomId, days) => ipcRenderer.invoke('rooms:setHistoryRetention', roomId, days),
    exportIdentity: (password: string, roomId?: string): Promise<{ success: boolean; path?: string }> =>
      ipcRenderer.invoke('rooms:exportIdentity', password, roomId),
    importIdentity: (password: string): Promise<{ success: boolean; rooms?: number }> =>
      ipcRenderer.invoke('rooms:importIdentity', password),
  },

  // Custom theme sharing (import/export as a JSON file)
  themes: {
    export: (theme: unknown, suggestedName?: string): Promise<{ success: boolean; path?: string }> =>
      ipcRenderer.invoke('themes:export', theme, suggestedName),
    import: (): Promise<{ success: boolean; data?: unknown; error?: string }> =>
      ipcRenderer.invoke('themes:import'),
  },

  onRoomUpdate: (callback: (state: RoomState) => void): (() => void) => {
    roomUpdateListeners.add(callback);
    return () => { roomUpdateListeners.delete(callback); };
  },

  onRoomEngineStatus: (callback: (status: RoomEngineStatus) => void): (() => void) => {
    const handler = (_event: IpcRendererEvent, status: RoomEngineStatus) => callback(status);
    ipcRenderer.on('rooms:engineStatus', handler);
    return () => { ipcRenderer.removeListener('rooms:engineStatus', handler); };
  },

  onRoomSync: (callback: Parameters<IpcApi['onRoomSync']>[0]): (() => void) => {
    const handler = (_event: IpcRendererEvent, msg: any) => callback(msg);
    ipcRenderer.on('rooms:sync', handler);
    return () => { ipcRenderer.removeListener('rooms:sync', handler); };
  },

  // The user clicked a room notification — open that room.
  onRoomOpen: (callback: (roomId: string) => void): (() => void) => {
    const handler = (_event: IpcRendererEvent, msg: { roomId: string }) => callback(msg?.roomId);
    ipcRenderer.on('rooms:open', handler);
    return () => { ipcRenderer.removeListener('rooms:open', handler); };
  },

  // Live mic level (0-255, post-gain) while a settings-modal mic test runs.
  onVoiceMicLevel: (callback: (level: number) => void): (() => void) => {
    const handler = (_event: IpcRendererEvent, level: number) => callback(level);
    ipcRenderer.on('rooms:micLevel', handler);
    return () => { ipcRenderer.removeListener('rooms:micLevel', handler); };
  },

  // Audio hardware changed — refresh the device pickers.
  onVoiceDevicesChanged: (callback: () => void): (() => void) => {
    const handler = () => callback();
    ipcRenderer.on('rooms:voiceDevicesChanged', handler);
    return () => { ipcRenderer.removeListener('rooms:voiceDevicesChanged', handler); };
  },

  // Transient voice warning (e.g. a mid-call mic fell back to the default device).
  onVoiceWarning: (callback: (msg: string) => void): (() => void) => {
    const handler = (_event: IpcRendererEvent, msg: string) => callback(msg);
    ipcRenderer.on('rooms:voiceWarn', handler);
    return () => { ipcRenderer.removeListener('rooms:voiceWarn', handler); };
  },

  // Transient LAN warning (UAC cancelled, helper crashed, driver missing, direct
  // connection failed). LAN state itself rides onRoomUpdate — no separate channel.
  onLanWarning: (callback: (msg: string) => void): (() => void) => {
    const handler = (_event: IpcRendererEvent, msg: string) => callback(msg);
    ipcRenderer.on('rooms:lanWarn', handler);
    return () => { ipcRenderer.removeListener('rooms:lanWarn', handler); };
  },

  onServerAlert: (callback: (payload: { roomId: string } & import('../shared/gameserver-types.js').ServerAlert) => void): (() => void) => {
    const handler = (_event: IpcRendererEvent, payload: { roomId: string } & import('../shared/gameserver-types.js').ServerAlert) => callback(payload);
    ipcRenderer.on('rooms:srvAlert', handler);
    return () => { ipcRenderer.removeListener('rooms:srvAlert', handler); };
  },

  // Screen-watch loopback signaling from the engine forwarder (offer/ice/end).
  onRoomScreenSignal: (callback: (msg: { roomId: string; memberId: string; kind: 'offer' | 'ice' | 'end'; data?: unknown }) => void): (() => void) => {
    const handler = (_event: IpcRendererEvent, msg: any) => callback(msg);
    ipcRenderer.on('rooms:screenSignal', handler);
    return () => { ipcRenderer.removeListener('rooms:screenSignal', handler); };
  },

  // Priority 2: IP Blocklist
  blocklist: {
    getAll: () => ipcRenderer.invoke('blocklist:getAll'),
    add: (name: string, url: string) => ipcRenderer.invoke('blocklist:add', name, url),
    remove: (id: string) => ipcRenderer.invoke('blocklist:remove', id),
    update: (id: string) => ipcRenderer.invoke('blocklist:update', id),
    setEnabled: (id: string, enabled: boolean) => ipcRenderer.invoke('blocklist:setEnabled', id, enabled),
  },
};

// Expose the API to the renderer process
contextBridge.exposeInMainWorld('api', api);
