import { describe, expect, it, vi } from 'vitest';
import { configureLinuxKeyring } from './linux-keyring';

function switches(env: NodeJS.ProcessEnv, explicit = false) {
  const appendSwitch = vi.fn();
  configureLinuxKeyring({ hasSwitch: name => explicit && name === 'password-store', appendSwitch }, env);
  return appendSwitch.mock.calls;
}

describe('Linux keyring selection before Electron ready', () => {
  it('selects Secret Service on standalone desktops independently of the display server', () => {
    for (const env of [
      { XDG_CURRENT_DESKTOP: 'Hyprland', XDG_SESSION_TYPE: 'wayland' },
      { XDG_CURRENT_DESKTOP: 'i3', XDG_SESSION_TYPE: 'x11' },
      { DESKTOP_SESSION: 'i3-with-shmlog' }, { XDG_SESSION_DESKTOP: 'sway' },
      { XDG_CURRENT_DESKTOP: 'wlroots', HYPRLAND_INSTANCE_SIGNATURE: 'test' }, {},
    ]) expect(switches(env)).toEqual([['password-store', 'gnome-libsecret']]);
  });
  it('preserves explicit choices, KDE wallets and normal desktop detection', () => {
    expect(switches({ XDG_CURRENT_DESKTOP: 'Hyprland' }, true)).toEqual([]);
    for (const env of [
      { XDG_CURRENT_DESKTOP: 'KDE', I3SOCK: 'test' },
      { DESKTOP_SESSION: 'plasmawayland' }, { KDE_FULL_SESSION: 'true' },
      { KDE_SESSION_VERSION: '6' }, { XDG_CURRENT_DESKTOP: 'ubuntu:GNOME' },
    ]) expect(switches(env)).toEqual([]);
  });
});
