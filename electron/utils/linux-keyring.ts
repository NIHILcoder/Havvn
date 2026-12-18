import type { CommandLine } from 'electron';

/** Chromium can choose basic_text on standalone window managers even when
 * org.freedesktop.secrets is running. Select the provider before app.ready.
 * Never switch providers on a failed unlock or override a user's choice. */
export function configureLinuxKeyring(commandLine: Pick<CommandLine, 'hasSwitch' | 'appendSwitch'>, env: NodeJS.ProcessEnv): void {
  if (commandLine.hasSwitch('password-store')) return;
  const session = [env.XDG_CURRENT_DESKTOP, env.XDG_SESSION_DESKTOP, env.DESKTOP_SESSION].filter(Boolean).join(':');
  if (env.KDE_FULL_SESSION || env.KDE_SESSION_VERSION || /kde|plasma/i.test(session)) return;
  if (!session || /(?:^|[:/\s_-])(?:hyprland|i3|i3wm|sway)(?:$|[:/\s_-])/i.test(session)
      || env.HYPRLAND_INSTANCE_SIGNATURE || env.I3SOCK || env.SWAYSOCK) {
    commandLine.appendSwitch('password-store', 'gnome-libsecret');
  }
}
