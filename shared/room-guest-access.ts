export interface RoomGuestPermissions {
  download: boolean;
  chat: boolean;
}

export interface RoomGuestGrant extends RoomGuestPermissions {
  id: string;
  label: string;
  expiresAt: number;
}

export interface RoomGuestSnapshot {
  name: string;
  topic: string;
  permissions: RoomGuestPermissions;
  files: { id: string; name: string; size: number; available: boolean }[];
  chat: { name: string; text: string; at: number }[];
}

export const GUEST_INVITE_TTL = 24 * 60 * 60_000;
export const ROOM_GUEST_PREFIX = '/room-guest/';
export const GUEST_TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;

/** Opening a link from the UI never gives the remote page the app preload. */
export function parseRoomGuestLink(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 192) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.pathname !== ROOM_GUEST_PREFIX
      || url.port || url.username || url.password || url.search || !GUEST_TOKEN_RE.test(url.hash.slice(1))
      || !/^(?:\d{1,3}(?:\.\d{1,3}){3}|\[[a-f0-9:]+\])$/i.test(url.hostname)) return null;
    return url.href;
  } catch { return null; }
}
