/**
 * Browser guest URLs are served by an active Havvn browser gateway.
 *
 * Optional `?tr=` entries carry the room's actual rendezvous trackers when the
 * host is not on the public set — resolveTrackers REPLACES defaults, so a
 * custom-tracker room is invisible to a guest that only knows the public list.
 */

import { parseInvite } from './room-invite';
import { parseTrackers } from './trackers';

/** Public WSS trackers — keep in sync with ice-servers.ts / share / watch. */
export const PUBLIC_RENDEZVOUS_TRACKERS: readonly string[] = [
  'wss://tracker.openwebtorrent.com',
  'wss://tracker.webtorrent.dev',
  'wss://tracker.files.fm:7073/announce',
];

export const PUBLIC_STUN_SERVERS: readonly { urls: string }[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun2.l.google.com:19302' },
  { urls: 'stun:global.stun.twilio.com:3478' },
];

/**
 * Build the shareable browser-join URL.
 * `trackers` is the list the room actually announces to. Encoded only when
 * non-empty so the common (public) QR stays short.
 */
export interface BrowserTurn { urls: string; username: string; credential: string }

export function parseBrowserTurn(encoded: string | null | undefined): BrowserTurn | undefined {
  if (!encoded || encoded.length > 1024) return undefined;
  try {
    const value = JSON.parse(decodeURIComponent(encoded));
    if (typeof value.urls !== 'string' || !/^turns:(?:[0-9.]+|\[[0-9a-f:]+\]):5349\?transport=tcp$/i.test(value.urls)
      || typeof value.username !== 'string' || !/^\d{10}:havvn-[a-f0-9]{24}$/.test(value.username)
      || typeof value.credential !== 'string' || !/^[a-zA-Z0-9+/]{27}=$/.test(value.credential)) return undefined;
    return { urls: value.urls, username: value.username, credential: value.credential };
  } catch { return undefined; }
}

export function roomGuestHash(invite: string, turn?: BrowserTurn): string {
  return '#' + encodeURIComponent(invite) + (turn ? '&ice=' + encodeURIComponent(JSON.stringify(turn)) : '');
}

export function buildGuestUrl(origin: string, invite: string, trackers?: string[], turn?: BrowserTurn): string {
  return buildReceiverUrl(origin, 'room', invite.trim(), trackers, turn);
}

export function buildReceiverUrl(origin: string, page: 'share' | 'room' | 'watch', fragment: string, trackers?: string[], turn?: BrowserTurn): string {
  const extra = (trackers || []).map(t => t.trim()).filter(t => t.startsWith('wss://'));
  const q = extra.length
    ? '?' + extra.map((t) => 'tr=' + encodeURIComponent(t)).join('&')
    : '';
  return `${origin}/${page}/${q}${roomGuestHash(fragment, turn)}`;
}

export interface ParsedGuestLocation {
  invite: string;
  code: string;
  ownerPin: string;
  trackers: string[];
  turn?: BrowserTurn;
}

/** Read invite + trackers from a page location (hash + search). */
export function parseGuestLocation(hash: string, search: string): ParsedGuestLocation {
  const [fragment, ice] = (hash || '').replace(/^#/, '').split('&ice=', 2);
  let raw = fragment;
  try { raw = decodeURIComponent(raw); } catch { /* keep raw */ }
  const invite = raw.trim();
  const parsed = parseInvite(invite);
  const params = new URLSearchParams((search || '').replace(/^\?/, ''));
  const fromQuery: string[] = [];
  for (const tr of params.getAll('tr')) {
    const u = tr.trim();
    if (u) fromQuery.push(u);
  }
  // Also accept a comma-joined `c` query as a hash-less fallback (some
  // messengers strip fragments).
  if (!invite) {
    const c = (params.get('c') || '').trim();
    if (c) {
      const p = parseInvite(c);
      return {
        invite: c,
        code: p.code,
        ownerPin: p.ownerPin,
        trackers: resolveGuestTrackers(fromQuery),
      };
    }
  }
  return {
    invite,
    code: parsed.code,
    ownerPin: parsed.ownerPin,
    trackers: resolveGuestTrackers(fromQuery),
    turn: parseBrowserTurn(ice),
  };
}

/** URL trackers win when any are usable; otherwise the public set. */
export function resolveGuestTrackers(fromUrl: string[]): string[] {
  const custom = parseTrackers(fromUrl.join(','));
  return custom.length ? custom : [...PUBLIC_RENDEZVOUS_TRACKERS];
}
