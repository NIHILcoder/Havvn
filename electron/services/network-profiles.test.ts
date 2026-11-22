import { expect, it, vi } from 'vitest';
import { applyForCurrentNetwork, getProfilesState, setMainWindow } from './network-profiles';

const f = vi.hoisted(() => ({
  settings: { networkProfilesEnabled: true },
  profile: { id: 'home', name: 'Home', networkKey: '001122334455', networkLabel: 'Home' },
  apply: vi.fn(),
}));
vi.mock('child_process', () => ({
  exec: Object.assign(vi.fn(), {
    [Symbol.for('nodejs.util.promisify.custom')]: async (command: string) => {
      const output = [
        ['powershell', JSON.stringify({ mac: '00-11-22-33-44-55', name: 'Home' })],
        ['ip route', '1.1.1.1 via 192.168.1.1 dev eth0'],
        ['route', 'gateway: 192.168.1.1'],
        ['ip neigh', '192.168.1.1 lladdr 00:11:22:33:44:55'],
        ['arp', '00:11:22:33:44:55'],
      ];
      return { stdout: output.find(([prefix]) => command.startsWith(prefix))?.[1] ?? 'SSID: Home' };
    },
  }),
}));
vi.mock('../db/store', () => ({
  getSettings: async () => f.settings,
  getNetworkProfiles: () => [f.profile],
  saveNetworkProfile: vi.fn(),
}));
vi.mock('../utils', () => ({ logger: { child: () => ({ warn: vi.fn(), info: vi.fn() }) } }));
vi.mock('../torrent', () => ({ getTorrentManager: () => ({ setNetworkProfile: f.apply }) }));

it('publishes an active profile only after success and retries the same network', async () => {
  const send = vi.fn();
  setMainWindow({ isDestroyed: () => false, webContents: { send } } as never);
  f.apply.mockRejectedValueOnce(Error('Engine restarting')).mockResolvedValue(undefined);
  await applyForCurrentNetwork();
  expect((await getProfilesState()).activeId).toBeNull();
  expect(send).toHaveBeenLastCalledWith('network:profileChanged', expect.objectContaining({ activeId: null }));

  await applyForCurrentNetwork();
  expect((await getProfilesState()).activeId).toBe('home');
  expect(send).toHaveBeenLastCalledWith('network:profileChanged', expect.objectContaining({ activeId: 'home' }));
  await applyForCurrentNetwork();
  expect(f.apply).toHaveBeenCalledTimes(2);

  f.settings.networkProfilesEnabled = false;
  await applyForCurrentNetwork();
  expect(f.apply).toHaveBeenLastCalledWith(null);
  f.settings.networkProfilesEnabled = true;
  await applyForCurrentNetwork();
  expect(f.apply).toHaveBeenLastCalledWith(f.profile);
});
