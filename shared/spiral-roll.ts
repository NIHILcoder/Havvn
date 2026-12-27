import config from './spiral-authority-config.json';

declare const __HAVVN_DEV_SPIRAL_AUTHORITY__: typeof config | null;

const bundledDevAuthority = typeof __HAVVN_DEV_SPIRAL_AUTHORITY__ === 'undefined' ? null : __HAVVN_DEV_SPIRAL_AUTHORITY__;
const devEnvironment = typeof process !== 'undefined' && process.env.NODE_ENV === 'development' ? process.env : null;
const devUrl = devEnvironment?.HAVVN_DEV_SPIRAL_URL;
const devKey = devEnvironment?.HAVVN_DEV_SPIRAL_PUBLIC_KEY;

export const SPIRAL_AUTHORITY = bundledDevAuthority ?? (devUrl && devKey ? { url: devUrl, publicKey: devKey } : config);
export const SPIRAL_ROLL_PATH = '/v1/spiral/roll';
export const SPIRAL_ROLL_INTERVAL_MS = 10_000;
export const SPIRAL_REQUEST_TTL_MS = 60_000;
export const SPIRAL_ROLL_COUNT = 2;

const receipt = /^spiral-roll:([a-f0-9]{24})\.([A-Za-z0-9_-]{86})$/;
const memberIdPattern = /^[a-f0-9]{32}$/;

export interface SpiralRollRequest {
  pub: string;
  at: number;
  nonce: string;
  signature: string;
}

export type SpiralRollResult =
  | { status: 'ok' | 'cooldown'; seeds: string[]; retryAfterMs: number }
  | { status: 'unavailable' };

export function isSpiralProfileSeed(seed: string): boolean {
  return seed.startsWith('spiral:') || seed.startsWith('spiral-roll:');
}

export function parseSpiralReceipt(seed: string, memberId?: string) {
  if (!memberId || !memberIdPattern.test(memberId)) return null;
  const parsed = receipt.exec(seed);
  return parsed ? { base: parsed[1], signature: parsed[2], memberId } : null;
}

export function spiralReceiptMessage(memberId: string, base: string): string {
  return JSON.stringify(['havvn:spiral:receipt:v1', memberId, base]);
}

export function spiralRequestMessage(issuerPublicKey: string, pub: string, at: number, nonce: string): string {
  return JSON.stringify(['havvn:spiral:roll:v1', issuerPublicKey.replace(/\s+/g, ''), pub, at, nonce]);
}
