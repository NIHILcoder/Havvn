import { createPublicKey, randomBytes, sign, verify } from 'node:crypto';
import {
  parseSpiralReceipt, SPIRAL_AUTHORITY, SPIRAL_ROLL_COUNT, SPIRAL_ROLL_INTERVAL_MS, SPIRAL_ROLL_PATH,
  spiralReceiptMessage, spiralRequestMessage, type SpiralRollRequest, type SpiralRollResult,
} from '../../shared/spiral-roll';

export function verifySpiralProfileSeed(seed: string, memberId: string, publicKey = SPIRAL_AUTHORITY.publicKey): boolean {
  const proof = parseSpiralReceipt(seed, memberId);
  if (!proof || !publicKey) return false;
  try {
    const pin = createPublicKey(publicKey);
    return pin.asymmetricKeyType === 'ed25519' &&
      verify(null, Buffer.from(spiralReceiptMessage(memberId, proof.base)), pin, Buffer.from(proof.signature, 'base64url'));
  } catch { return false; }
}

export async function rollSpiralAvatars(
  identity: { pub: string; priv: string },
  memberId: string,
  config = SPIRAL_AUTHORITY,
): Promise<SpiralRollResult> {
  if (!config.url || !config.publicKey) return { status: 'unavailable' };
  try {
    const endpoint = new URL(SPIRAL_ROLL_PATH, config.url);
    const isLoopback = ['localhost', '127.0.0.1', '[::1]'].includes(endpoint.hostname);
    if (endpoint.protocol !== 'https:' && !(isLoopback && endpoint.protocol === 'http:')) return { status: 'unavailable' };
    const at = Date.now();
    const nonce = randomBytes(16).toString('hex');
    const { pub, priv } = identity;
    const bytes = Buffer.from(spiralRequestMessage(config.publicKey, pub, at, nonce));
    const body: SpiralRollRequest = { pub, at, nonce, signature: sign(null, bytes, priv).toString('base64url') };
    const response = await fetch(endpoint, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body), redirect: 'error', signal: AbortSignal.timeout(6000),
    });
    if (!response.ok) return { status: 'unavailable' };
    const { status, seeds, retryAfterMs } = await response.json() as {
      status?: unknown; seeds?: unknown; retryAfterMs?: unknown;
    };
    if ((status !== 'ok' && status !== 'cooldown') || !Array.isArray(seeds) ||
      (seeds.length !== SPIRAL_ROLL_COUNT && !(status === 'cooldown' && seeds.length === 0)) ||
      typeof retryAfterMs !== 'number' || !Number.isInteger(retryAfterMs) || retryAfterMs < 0 ||
      retryAfterMs > SPIRAL_ROLL_INTERVAL_MS ||
      !seeds.every(seed => typeof seed === 'string' && verifySpiralProfileSeed(seed, memberId, config.publicKey))) {
      return { status: 'unavailable' };
    }
    return { status, seeds, retryAfterMs };
  } catch { return { status: 'unavailable' }; }
}
