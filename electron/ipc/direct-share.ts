import { app, dialog, ipcMain, shell, type BrowserWindow } from 'electron';
import path from 'node:path';
import Store from 'electron-store';
import type { BrowserAccessRequest, DirectShareRequest, DirectShareStatus } from '../../shared/direct-share';
import { PUBLIC_BROWSER_SHARING_ENABLED } from '../../shared/direct-share';
import { decryptSecretStrict, encryptSecret } from '../db/secrets';
import { getDownloadById } from '../db/store';
import { downloadContentPath, getShareManager } from '../sharing/share-manager';
import { getRemoteCastManager } from '../sharing/remote-cast-manager';
import { DirectShare, directInterfaces, lanShareInterfaces, publicShareAddress } from '../sharing/direct-share';
import type { DirectIdentity } from '../sharing/direct-certificate';
import { getPortForwarding, readRouterExternalIp } from '../utils/port-forwarding';
import { logger } from '../utils/logger';
import { BrowserAccess } from '../sharing/browser-access';
import { buildGuestUrl } from '../../shared/room-guest-url';
import { getRoomManager } from '../sharing/room-manager';
import { getSettings } from '../db/store';
import { RoomGuestAccess } from '../sharing/room-guest-access';
import { GUEST_TOKEN_RE, parseRoomGuestLink, ROOM_GUEST_PREFIX } from '../../shared/room-guest-access';

let browserAccess: BrowserAccess;
function requireBrowserSharing(): void {
  if (!PUBLIC_BROWSER_SHARING_ENABLED) throw Error('BROWSER_SHARING_DISABLED');
}

export function getBrowserAccess(): BrowserAccess {
  requireBrowserSharing();
  return browserAccess;
}

function certificateError(error: unknown): Error {
  const e = error instanceof Error ? error : new Error(String(error));
  const cause = (e.message === 'DIRECT_VALIDATION' && e.cause instanceof Error ? e.cause : e) as NodeJS.ErrnoException;
  if (/rateLimited|too many requests|too many certificates/i.test(cause.message)) return Error('DIRECT_RATE');
  if (/Operation is pending or processing/i.test(cause.message)) return Error('DIRECT_TIMEOUT');
  if (cause.syscall === 'connect' || [
    'ENOTFOUND', 'EAI_AGAIN', 'ECONNRESET', 'ECONNABORTED', 'ECONNREFUSED', 'ETIMEDOUT', 'ERR_NETWORK',
    'ENETUNREACH', 'EHOSTUNREACH', 'CERT_HAS_EXPIRED', 'DEPTH_ZERO_SELF_SIGNED_CERT',
    'SELF_SIGNED_CERT_IN_CHAIN', 'UNABLE_TO_GET_ISSUER_CERT_LOCALLY', 'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
  ].includes(cause.code ?? '')) return Error('DIRECT_CA');
  return e;
}

function browserError(error: unknown): Error {
  const e: NodeJS.ErrnoException = error instanceof Error ? error : new Error(String(error));
  if (/^DIRECT_[A-Z]+$/.test(e.message)) return Error(e.message);
  if (['EADDRINUSE', 'EADDRNOTAVAIL', 'EACCES'].includes(e.code ?? '')) return Error('DIRECT_PORT');
  if (['EPERM', 'EISDIR'].includes(e.code ?? '')) return Error('DIRECT_FILE');
  if (e.code === 'ENOENT') return Error('DIRECT_ASSETS');
  return Error('DIRECT_CERT');
}

function reportBrowserError(error: unknown): Error {
  const result = browserError(error);
  logger.warn('BrowserAccess', 'Sharing setup failed', { code: result.message });
  return result;
}

function certificateStorage<T>(operation: () => T): T {
  try { return operation(); }
  catch (error) { throw new Error('DIRECT_STORAGE', { cause: error }); }
}

export function registerDirectShare(getWindow: () => BrowserWindow): void {
  const storage = new Store<{ account?: string; identity?: string }>({ name: 'direct-share-certificates' });
  const read = (key: 'account' | 'identity') => {
    const value = storage.get(key);
    return value ? decryptSecretStrict(value) : undefined;
  };
  const issue: ConstructorParameters<typeof BrowserAccess>[0] = async (address, host, port, signal) => {
    const { directCertificate } = await import('../sharing/direct-certificate.js');
    return directCertificate(address, host, port, {
      account: () => certificateStorage(() => read('account')),
      saveAccount: key => certificateStorage(() => storage.set('account', encryptSecret(key))),
      identity: () => certificateStorage(() => {
        const value = read('identity');
        return value ? JSON.parse(value) as DirectIdentity : undefined;
      }),
      saveIdentity: value => certificateStorage(() => storage.set('identity', encryptSecret(JSON.stringify(value)))),
    }, signal).catch(error => { throw certificateError(error); });
  };
  const rooms = getRoomManager();
  const roomGuests = new RoomGuestAccess(async roomId => rooms.guestAccessState(roomId),
    (roomId, fileId) => rooms.guestDownloadPath(roomId, fileId),
    (roomId, identity, text, stamp) => rooms.postGuestChat(roomId, identity, text, stamp));
  rooms.onRoomUpdate(state => roomGuests.observe(state.roomId, state));
  rooms.onRoomUnavailable(roomId => roomGuests.observe(roomId, null));
  browserAccess = new BrowserAccess(issue, path.join(app.getAppPath(), 'dist', 'guest'), roomGuests, () => {
    if (service.link?.mode !== 'lan') service.stop();
    getShareManager().destroy();
    getRemoteCastManager().destroy();
  });
  const service = new DirectShare(issue, lanShareInterfaces, browserAccess);
  const trusted = (event: Electron.IpcMainInvokeEvent) => {
    const win = getWindow();
    if (!win || win.isDestroyed() || event.sender !== win.webContents || event.senderFrame !== win.webContents.mainFrame) {
      throw Error('Untrusted direct share request');
    }
    return win;
  };
  let discovery: Promise<string | null> | undefined;
  ipcMain.handle('directShare:discover', event => {
    trusted(event);
    requireBrowserSharing();
    discovery ??= readRouterExternalIp().then(ip => publicShareAddress(ip) ? ip : null)
      .finally(() => { discovery = undefined; });
    return discovery;
  });
  ipcMain.handle('directShare:status', (event): DirectShareStatus => {
    trusted(event);
    const addresses = PUBLIC_BROWSER_SHARING_ENABLED
      ? [getPortForwarding().getStatus().externalIp, ...directInterfaces().map(n => n.address)] : [];
    return { publicAddress: addresses.find(publicShareAddress) ?? '', lanAddresses: lanShareInterfaces().map(n => n.address),
      link: service.link, preparing: service.preparing };
  });
  ipcMain.handle('browserAccess:status', event => { trusted(event); return browserAccess.status(); });
  ipcMain.handle('browserAccess:start', async (event, input: BrowserAccessRequest) => {
    trusted(event);
    requireBrowserSharing();
    try { return await browserAccess.configure(input); }
    catch (error) { throw reportBrowserError(error); }
  });
  ipcMain.handle('browserAccess:enableRelay', event => { trusted(event); requireBrowserSharing(); return browserAccess.enableRelay(); });
  ipcMain.handle('browserAccess:disableRelay', event => { trusted(event); browserAccess.disableRelay(); });
  ipcMain.handle('browserAccess:voiceRelay', async (event, enabled: unknown) => {
    trusted(event);
    if (enabled === true) requireBrowserSharing();
    if (typeof enabled !== 'boolean') throw Error('DIRECT_TURN');
    try { return await browserAccess.setVoiceRelay(enabled); }
    catch { throw Error('DIRECT_TURN'); }
  });
  ipcMain.handle('browserAccess:stop', event => {
    trusted(event);
    browserAccess.stop();
  });
  ipcMain.handle('browserAccess:roomLink', async (event, roomId: string) => {
    trusted(event);
    requireBrowserSharing();
    if (typeof roomId !== 'string' || !roomId || roomId.length > 128) throw Error('Room not found');
    const origin = browserAccess.origin;
    const manager = getRoomManager();
    const room = await manager.getRoom(roomId);
    if (!room || room.kicked) throw Error('Room not found');
    const { desktop, guest } = (await getSettings()).shareUseTurn === false ? {} : await browserAccess.roomTurn();
    if (browserAccess.origin !== origin) throw Error('DIRECT_ACCESS');
    const trackers = await manager.browserTracker(roomId, browserAccess.announceTracker, desktop);
    return buildGuestUrl(origin, room.invite || room.code, [...new Set([browserAccess.tracker, ...trackers])], guest);
  });
  const roomGuestRequest = (event: Electron.IpcMainInvokeEvent, roomId: string, id?: string) => {
    trusted(event);
    if (typeof roomId !== 'string' || !roomId || roomId.length > 128 || (id !== undefined && (typeof id !== 'string' || !GUEST_TOKEN_RE.test(id)))) {
      throw Error('Invalid room guest request');
    }
  };
  ipcMain.handle('roomGuest:create', async (event, roomId: string, label: unknown, permissions: unknown) => {
    roomGuestRequest(event, roomId);
    requireBrowserSharing();
    const origin = browserAccess.guestOrigin;
    const { grant, token } = await roomGuests.create(roomId, label, permissions);
    return { grant, url: origin + ROOM_GUEST_PREFIX + '#' + token };
  });
  ipcMain.handle('roomGuest:list', (event, roomId: string) => {
    roomGuestRequest(event, roomId);
    return roomGuests.list(roomId);
  });
  ipcMain.handle('roomGuest:update', (event, roomId: string, id: string, permissions: unknown) => {
    roomGuestRequest(event, roomId, id);
    return roomGuests.update(roomId, id, permissions);
  });
  ipcMain.handle('roomGuest:revoke', (event, roomId: string, id: string) => {
    roomGuestRequest(event, roomId, id);
    return roomGuests.revoke(roomId, id);
  });
  ipcMain.handle('roomGuest:open', (event, raw: unknown) => {
    trusted(event);
    requireBrowserSharing();
    const link = parseRoomGuestLink(raw);
    if (!link || !publicShareAddress(new URL(link).hostname.replace(/^\[|\]$/g, ''))) throw Error('Invalid room guest link');
    return shell.openExternal(link);
  });
  ipcMain.handle('directShare:start', async (event, request: DirectShareRequest, downloadId?: string) => {
    const win = trusted(event);
    if (request?.mode !== 'lan') requireBrowserSharing();
    try {
      return await service.start(request, async () => {
        let defaultPath: string | undefined;
        if (downloadId !== undefined) {
          if (typeof downloadId !== 'string' || downloadId.length > 128) throw Error('DIRECT_FILE');
          const download = await getDownloadById(downloadId);
          if (!download) throw Error('DIRECT_FILE');
          defaultPath = download.seedPaths?.[0] ?? downloadContentPath(download.savePath, download.name);
        }
        const result = await dialog.showOpenDialog(win, { properties: ['openFile'], defaultPath });
        return result.canceled ? undefined : result.filePaths[0];
      });
    } catch (error) {
      throw reportBrowserError(error);
    }
  });
  ipcMain.handle('directShare:stop', event => { trusted(event); service.stop(); });
  app.once('will-quit', () => { service.stop(); browserAccess.stop(); });
}
