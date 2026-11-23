import type { BrowserWindow } from 'electron';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const f = vi.hoisted(() => ({
  packaged: true,
  settings: { autoUpdate: false, updateChannel: 'stable' as 'stable' | 'beta' },
  handlers: new Map<string, () => unknown>(),
  beforeQuit: vi.fn(),
  send: vi.fn(),
  updater: {
    autoDownload: true, autoInstallOnAppQuit: true, allowPrerelease: false,
    checkForUpdates: vi.fn(), downloadUpdate: vi.fn(), quitAndInstall: vi.fn(), on: vi.fn(),
  },
}));
vi.mock('electron', () => ({
  app: { get isPackaged() { return f.packaged; }, getVersion: () => '3.3.0', on: f.beforeQuit },
  ipcMain: { handle: (name: string, handler: () => unknown) => f.handlers.set(name, handler) },
}));
vi.mock('electron-updater', () => ({ autoUpdater: f.updater }));
vi.mock('../db/store', () => ({ store: { get: () => f.settings } }));
vi.mock('./logger', () => ({ logger: { child: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }) } }));

const windowRef = { isDestroyed: () => false, webContents: { send: f.send } } as unknown as BrowserWindow;
const getWindow = () => windowRef;
const invoke = (channel: string) => f.handlers.get(channel)!();
const getStatus = () => invoke('app:getUpdateStatus');

beforeEach(() => {
  vi.useFakeTimers();
  vi.resetModules();
  vi.clearAllMocks();
  f.handlers.clear();
  f.packaged = true;
  f.settings = { autoUpdate: false, updateChannel: 'stable' };
  f.updater.checkForUpdates.mockReset().mockResolvedValue({ isUpdateAvailable: true, updateInfo: { version: '3.4.0' } });
  f.updater.downloadUpdate.mockReset().mockResolvedValue(['installer']);
});
afterEach(() => vi.useRealTimers());

it.each([false, true])('manual checks and manual downloads require explicit install with auto-update %s', async autoUpdate => {
  f.settings.autoUpdate = autoUpdate;
  const { initAutoUpdater } = await import('./auto-updater');
  await initAutoUpdater(getWindow);
  await invoke('app:checkForUpdates');
  expect(getStatus()).toEqual({ kind: 'available', version: '3.4.0' });
  expect(f.updater.downloadUpdate).not.toHaveBeenCalled();
  expect(await invoke('app:quitAndInstall')).toEqual({ ok: false });

  await invoke('app:downloadUpdate');
  expect(f.updater.downloadUpdate).toHaveBeenCalledOnce();
  expect(f.updater.autoInstallOnAppQuit).toBe(false);
  await initAutoUpdater(getWindow);
  expect(getStatus()).toEqual({ kind: 'downloaded', version: '3.4.0' });
  expect(f.updater.quitAndInstall).not.toHaveBeenCalled();
  await invoke('app:quitAndInstall');
  expect(f.updater.quitAndInstall).toHaveBeenCalledOnce();
});

it('honors opting out on quit after an automatic download', async () => {
  f.settings.autoUpdate = true;
  await (await import('./auto-updater')).initAutoUpdater(getWindow);
  await vi.advanceTimersByTimeAsync(8000);
  expect(getStatus()).toEqual({ kind: 'downloaded', version: '3.4.0' });
  expect(f.updater.autoInstallOnAppQuit).toBe(true);
  f.settings.autoUpdate = false;
  f.beforeQuit.mock.calls[0][1]();
  expect(f.updater.autoInstallOnAppQuit).toBe(false);
});

it('keeps the download available after failure and rechecks a changed channel', async () => {
  await (await import('./auto-updater')).initAutoUpdater(getWindow);
  await vi.advanceTimersByTimeAsync(8000);
  expect(f.updater.checkForUpdates).not.toHaveBeenCalled();
  await invoke('app:checkForUpdates');
  f.settings.updateChannel = 'beta';
  await invoke('app:downloadUpdate');
  expect(f.updater.checkForUpdates).toHaveBeenCalledTimes(2);
  expect(f.updater.allowPrerelease).toBe(true);
  expect(f.updater.downloadUpdate).not.toHaveBeenCalled();
  f.updater.downloadUpdate.mockRejectedValueOnce(Error('Temporary failure'));
  await invoke('app:downloadUpdate');
  expect(getStatus()).toMatchObject({ kind: 'available', message: 'Temporary failure' });
  await invoke('app:downloadUpdate');
  expect(getStatus()).toEqual({ kind: 'downloaded', version: '3.4.0' });
});

it('does not touch the updater in a development build', async () => {
  f.packaged = false;
  await (await import('./auto-updater')).initAutoUpdater(getWindow);
  await invoke('app:checkForUpdates');
  expect(getStatus()).toEqual({ kind: 'dev-disabled' });
  expect(f.updater.checkForUpdates).not.toHaveBeenCalled();
});
