import { parseAvatar } from './avatar-seed';
import { verifyWeb } from './room-web-crypto';
import { isSpiralProfileSeed, parseSpiralReceipt, SPIRAL_AUTHORITY, spiralReceiptMessage } from './spiral-roll';

// Shared by the room surfaces so duplicate mounts verify the same proof once.
function createSpiralAvatarVerifier(publicKey: string) {
  type Entry = { base?: string | null; pending: Promise<string | null> };
  const cache = new Map<string, Entry>();
  const encoder = new TextEncoder();
  return (seed: string, memberId?: string, onVerified?: () => void) => {
    const proof = publicKey && parseSpiralReceipt(seed, memberId);
    if (!proof) return null;
    const key = proof.memberId + ':' + seed;
    let entry = cache.get(key);
    if (!entry) {
      if (cache.size >= 512) cache.delete(cache.keys().next().value!);
      const signature = proof.signature.replace(/-/g, '+').replace(/_/g, '/') + '==';
      const pending = verifyWeb(publicKey, encoder.encode(spiralReceiptMessage(proof.memberId, proof.base)), signature)
        .then(valid => valid ? proof.base : null);
      entry = { pending };
      cache.set(key, entry);
      const created = entry;
      void pending.then(base => { created.base = base; });
    }
    if (entry.base === undefined && onVerified) void entry.pending.then(base => { if (base) onVerified(); });
    return entry.base ?? null;
  };
}

const verifiedSpiral = createSpiralAvatarVerifier(SPIRAL_AUTHORITY.publicKey);

export function resolveRoomAvatar(seed: string, memberId?: string, onVerified?: () => void): ReturnType<typeof parseAvatar> {
  if (!isSpiralProfileSeed(seed)) return parseAvatar(seed);
  const base = verifiedSpiral(seed, memberId, onVerified);
  return base ? { style: 'spiral', base } : { style: 'mirror', base: memberId || 'anon' };
}
