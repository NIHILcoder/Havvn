export const SEED_CALL_LIFETIME = 24 * 60 * 60_000;
export const SEED_CALL_WINDOW = 30 * 60_000;
export const SEED_CALL_HISTORY_LIMIT = 64;
export const SEED_CALL_PREFIX = 'Havvn seed v1';

export type SeedCallFrame =
  | { kind: 'call'; hash: string; expiresAt: number }
  | { kind: 'ready' | 'close'; request: string };

export type SeedCallAction = 'request' | 'cancel' | 'enable' | 'disable';
export type SeedCallError = 'unsupported' | 'room' | 'download' | 'full' | 'busy';

export interface SeedCallState {
  rooms: { id: string; name: string }[];
  canRequest: boolean;
  canOffer: boolean;
  roomId?: string;
  request?: { roomId: string; published: boolean; ready: boolean; cancelled: boolean; expiresAt: number };
  seeding: boolean;
}

export function seedCallHash(value: unknown): value is string {
  return typeof value === 'string' && (value.length === 40 || value.length === 64) && /^[a-f0-9]+$/.test(value);
}

export function seedCallText(frame: SeedCallFrame): string {
  const body = frame.kind === 'call' ? `${frame.hash} ${frame.expiresAt}` : frame.request;
  return `${SEED_CALL_PREFIX} ${frame.kind} ${body}`;
}

export function parseSeedCall(text: string): SeedCallFrame | undefined {
  if (!text.startsWith(SEED_CALL_PREFIX + ' ') || text.length > 100) return;
  const [kind, value, expiry, extra] = text.slice(SEED_CALL_PREFIX.length + 1).split(' ');
  if (extra !== undefined) return;
  if (kind === 'call' && seedCallHash(value) && expiry?.length === 13 && /^\d+$/.test(expiry)) {
    return { kind, hash: value, expiresAt: Number(expiry) };
  }
  if (expiry === undefined && (kind === 'ready' || kind === 'close') &&
      value?.length === 32 && /^[a-f0-9]+$/.test(value)) return { kind, request: value };
}
