export const AVATAR_STYLES = ['mirror', 'grid', 'rings', 'bauhaus', 'pixel', 'orbit', 'spiral'] as const;
export type AvatarStyle = (typeof AVATAR_STYLES)[number];

// FNV-1a → 32-bit, then mulberry32 for the existing avatar RNG stream.
export function hashSeed(seed: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

export function mulberry32(a: number): () => number {
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function parseAvatar(seed: string): { style: AvatarStyle; base: string } {
  const i = (seed || '').indexOf(':');
  if (i > 0) {
    const prefix = seed.slice(0, i);
    if ((AVATAR_STYLES as readonly string[]).includes(prefix)) {
      return { style: prefix as AvatarStyle, base: seed.slice(i + 1) || 'anon' };
    }
  }
  // Keep the entire seed for bare member IDs and unrecognized prefixes.
  return { style: 'mirror', base: seed || 'anon' };
}

export function makeAvatarSeed(style: AvatarStyle, base: string): string {
  return `${style}:${base}`;
}

export function randomAvatarBase(): string {
  return Math.floor(Math.random() * 0xffffffff).toString(36) + Date.now().toString(36).slice(-3);
}
