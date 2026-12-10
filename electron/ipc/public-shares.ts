import { app, BrowserWindow, dialog, ipcMain, type IpcMainInvokeEvent } from 'electron';
import { constants } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { MAX_PUBLIC_SHARE_REGISTRY_LENGTH,
  type PublicShare, type PublicShareAvailability, type PublicShareRegistryCheck, type SavePublicShareRegistryResult } from '../../shared/public-shares';
import type { RoomPublicationOpenResult } from '../../shared/room-publications';
import { getPrivacyConfig, getPublicShareRegistry, setPublicShareRegistry } from '../db/store';
import { assertSyncPlainPath } from '../sharing/room-sync-snapshot';

interface SignedShare {
  id: string;
  manifest: { name: string; size: number };
}

interface PublicClient {
  parse(data: unknown): SignedShare;
  check(): Promise<void>;
  status(set: SignedShare): Promise<PublicShareAvailability>;
  download(set: SignedShare, destination: string, beforeCommit: () => void): Promise<unknown>;
  publish(source: string, staging: string, token: string): Promise<SignedShare>;
}

const { createPublicClient, origin } = require('../public-p2p/public-network.cjs') as {
  origin(value: string): string;
  createPublicClient(origin: string, policy?: (url: string) => Promise<void>): PublicClient;
};
const HASH = /^[a-f0-9]{64}$/;
const MAX_FILE = 2 * 1024 ** 3;
const initialHealth: PublicShareAvailability = { status: 'unknown', availableBytes: 0, responding: 0, total: 0 };

function registryAddress(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > MAX_PUBLIC_SHARE_REGISTRY_LENGTH) return null;
  const trimmed = value.trim();
  if (!trimmed) return '';
  try { return origin(trimmed); }
  catch { return null; }
}

async function blocksNetwork(base: string) {
  if (new URL(base).hostname === '127.0.0.1') return false;
  const privacy = await getPrivacyConfig();
  return privacy.vpnBindEngine || privacy.vpnKillSwitch;
}

async function checkNetworkPolicy(base: string) {
  if (await blocksNetwork(base)) throw new Error('The active VPN policy requires a bound transport');
}

function safeName(name: string) {
  const clean = name.replace(/[<>:"/\\|?*\p{Cc}]/gu, '_').replace(/[. ]+$/, '');
  return !clean || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(clean) ? 'Havvn-' + clean : clean;
}

function checkDestination(target: string) {
  const relative = path.relative(app.getPath('userData'), target);
  if (!relative || (!relative.startsWith('..' + path.sep) && !path.isAbsolute(relative))) {
    throw new Error('Choose a location outside application storage');
  }
  assertSyncPlainPath(target);
}

async function newDestination(filename: string) {
  const target = path.resolve(filename);
  checkDestination(target);
  await fs.lstat(target).then(() => { throw new Error('Choose a filename that does not exist'); }, error => {
    if (error.code !== 'ENOENT') throw error;
  });
  return target;
}

async function writePilotKit(parent: string) {
  const source = path.join(__dirname, '../public-p2p');
  const files = require('../public-p2p/pilot-files.json') as string[];
  checkDestination(parent);
  const directory = await fs.mkdtemp(path.join(parent, 'havvn-public-pilot-'));
  if (path.dirname(path.resolve(directory)) !== parent) throw new Error('Unexpected kit folder');
  try {
    for (const file of files) {
      const target = path.join(directory, file);
      await fs.mkdir(path.dirname(target), { recursive: true });
      await fs.writeFile(target, await fs.readFile(path.join(source, file)), { flag: 'wx' });
    }
    return directory;
  } catch (error) {
    await fs.rm(directory, { recursive: true, force: true });
    throw error;
  }
}

function view(set: SignedShare, health = initialHealth): PublicShare {
  return { id: set.id, name: set.manifest.name, size: set.manifest.size, health };
}

export function registerPublicSharesIpc(window: BrowserWindow, checkSender: (event: IpcMainInvokeEvent) => void,
  dialogs: Pick<typeof dialog, 'showOpenDialog' | 'showSaveDialog'>) {
  const publisherRegistry = registryAddress(process.env.HAVVN_PUBLIC_REGISTRY) ?? '';
  const token = process.env.HAVVN_PUBLIC_WRITE_TOKEN ?? '';
  let activeNetwork: { address: string; client: PublicClient | null; canPublish: boolean } | undefined;
  const known = new Map<string, SignedShare>();
  let busy = false;
  let exportingKit = false;

  function network() {
    const saved = getPublicShareRegistry();
    const address = saved === undefined ? publisherRegistry : registryAddress(saved) ?? '';
    if (activeNetwork?.address !== address) {
      known.clear();
      activeNetwork = {
        address,
        client: address ? createPublicClient(address, checkNetworkPolicy) : null,
        // The operator's write token stays scoped to the deployment configured at launch.
        canPublish: !!address && address === publisherRegistry && HASH.test(token),
      };
    }
    return activeNetwork;
  }

  function openSet(set: SignedShare) {
    known.delete(set.id);
    known.set(set.id, set);
    if (known.size > 32) known.delete(known.keys().next().value!);
    return view(set);
  }

  function requireSet(id: string) {
    const set = typeof id === 'string' && HASH.test(id) ? known.get(id) : undefined;
    if (!set) throw new Error('Open the share manifest first');
    return set;
  }

  async function pickDestination(name: string, manifest: boolean) {
    const picked = await dialogs.showSaveDialog(BrowserWindow.getFocusedWindow() ?? window, {
      defaultPath: manifest ? path.parse(safeName(name)).name + '.hvsh' : safeName(name),
      ...(manifest ? { filters: [{ name: 'Havvn', extensions: ['hvsh'] }] } : {}),
    });
    return picked.canceled || !picked.filePath ? null : newDestination(picked.filePath);
  }

  async function saveManifest(set: SignedShare, target: string) {
    const staged = path.join(path.dirname(target), '.havvn-' + randomUUID() + '.tmp');
    try {
      await fs.writeFile(staged, JSON.stringify(set.manifest) + '\n', { flag: 'wx', mode: 0o600 });
      checkDestination(target);
      await fs.link(staged, target);
    } finally { await fs.rm(staged, { force: true }); }
  }

  ipcMain.handle('publicShares:getRegistry', event => { checkSender(event); return network().address; });

  ipcMain.handle('publicShares:savePilotKit', async event => {
    checkSender(event);
    if (exportingKit) return null;
    exportingKit = true;
    try {
      const destination = await dialogs.showOpenDialog(BrowserWindow.getFocusedWindow() ?? window, {
        properties: ['openDirectory', 'createDirectory'],
      });
      if (destination.canceled || !destination.filePaths[0]) return null;
      return await writePilotKit(path.resolve(destination.filePaths[0]));
    } finally { exportingKit = false; }
  });

  ipcMain.handle('publicShares:setRegistry', (event, value: unknown): SavePublicShareRegistryResult => {
    checkSender(event);
    const address = registryAddress(value);
    if (address === null) return { status: 'invalid' };
    if (busy && address !== network().address) return { status: 'busy' };
    setPublicShareRegistry(address);
    network();
    return { status: 'saved', address };
  });

  ipcMain.handle('publicShares:checkRegistry', async (event, value: unknown): Promise<PublicShareRegistryCheck> => {
    checkSender(event);
    const address = registryAddress(value);
    if (address === null) return 'invalid';
    if (!address) return 'empty';
    if (await blocksNetwork(address)) return 'blocked';
    try { await createPublicClient(address, checkNetworkPolicy).check(); return 'reachable'; }
    catch { return 'unreachable'; }
  });

  ipcMain.handle('publicShares:capabilities', event => {
    checkSender(event);
    const { client, canPublish } = network();
    return { enabled: !!client, canPublish };
  });

  ipcMain.handle('publicShares:refresh', async (event, id: string) => {
    checkSender(event);
    const { address, client } = network();
    const set = requireSet(id);
    if (await blocksNetwork(address)) return view(set, { ...initialHealth, status: 'blocked' });
    return view(set, await client!.status(set));
  });

  ipcMain.handle('publicShares:download', async (event, id: string) => {
    checkSender(event);
    if (busy) return false;
    const current = network();
    const set = requireSet(id);
    busy = true;
    try {
      const target = await pickDestination(set.manifest.name, false);
      if (!target) return false;
      await current.client!.download(set, target, () => {
        if (network() !== current) throw new Error('The Havvn registry changed');
        checkDestination(target);
      });
      return true;
    } finally { busy = false; }
  });

  ipcMain.handle('publicShares:export', async (event, id: string) => {
    checkSender(event);
    if (busy) return false;
    network();
    const set = requireSet(id);
    busy = true;
    try {
      const target = await pickDestination(set.manifest.name, true);
      if (!target) return false;
      await saveManifest(set, target);
      return true;
    } finally { busy = false; }
  });

  ipcMain.handle('publicShares:publish', async event => {
    checkSender(event);
    const current = network();
    if (!current.canPublish || busy) return null;
    busy = true;
    let staging: string | undefined;
    try {
      const input = await dialogs.showOpenDialog(BrowserWindow.getFocusedWindow() ?? window, { properties: ['openFile'] });
      const source = input.filePaths[0];
      if (input.canceled || !source) return null;
      const handle = await fs.open(source, constants.O_RDONLY | constants.O_NONBLOCK);
      try {
        const stat = await handle.stat();
        if (!stat.isFile() || stat.size > MAX_FILE) throw new Error('Choose a regular file up to 2 GiB');
      } finally { await handle.close(); }
      const target = await pickDestination(path.basename(source), true);
      if (!target) return null;
      if (network() !== current) return null;
      staging = await fs.mkdtemp(path.join(app.getPath('temp'), 'havvn-public-share-'));
      const set = await current.client!.publish(source, staging, token);
      const share = openSet(set);
      let saved = false;
      try { await saveManifest(set, target); saved = true; }
      catch { /* The committed share can be exported from the preview again. */ }
      return { share, saved };
    } finally {
      busy = false;
      if (staging) await fs.rm(staging, { recursive: true, force: true }).catch(() => {});
    }
  });

  return {
    accepts(data: unknown) {
      return !!data && typeof data === 'object' && 'version' in data && data.version === 2;
    },
    open(data: unknown): RoomPublicationOpenResult {
      const { client } = network();
      if (!client) return { status: 'publicDisabled' };
      try { return { status: 'public', share: openSet(client.parse(data)) }; }
      catch (error) {
        return { status: (error as NodeJS.ErrnoException).code === 'HAVVN_PUBLIC_WRONG_NETWORK'
          ? 'publicWrongNetwork' : 'invalid' };
      }
    },
  };
}
