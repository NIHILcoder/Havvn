/**
 * Identicon — a deterministic, colorful avatar generated purely from a seed
 * string. No network, no uploads: the same seed always yields the same avatar.
 *
 * Avatars are the one place in this otherwise-monochrome UI where colour earns
 * its keep — it's identity, and vivid gradients make members instantly
 * distinguishable.
 *
 * The seed may carry an optional style prefix, "<style>:<base>" (e.g.
 * "rings:7f3a9c"). When the prefix names a known style the avatar is drawn in
 * that style; otherwise the whole seed is treated as a plain seed and rendered
 * in the classic mirrored-glyph style. That keeps every pre-existing seed
 * (a bare memberId) rendering exactly as before, and lets a member pick a style
 * by simply changing their avatarSeed — which already syncs to peers.
 */

import React, { useEffect, useMemo, useId, useReducer } from 'react';
import { useTranslation } from '../utils/i18nContext';
import { AVATAR_STYLES, hashSeed, makeAvatarSeed, mulberry32, parseAvatar, randomAvatarBase } from '../../shared/avatar-seed';
import type { AvatarStyle } from '../../shared/avatar-seed';
import { renderSpiralArtwork } from '../../shared/spiral-avatar';
import { resolveRoomAvatar } from '../../shared/spiral-profile-avatar';

export { AVATAR_STYLES, makeAvatarSeed, parseAvatar, randomAvatarBase };
export type { AvatarStyle };

interface IdenticonProps {
  seed: string;
  memberId?: string;
  size?: number;
  /** Show a small online dot in the corner. */
  online?: boolean;
  /** Optional ring (used to highlight "you"). */
  ring?: boolean;
  className?: string;
  title?: string;
}

interface Palette {
  c1: string;
  c2: string;
  angle: number;
  fg: string;
}

function palette(rng: () => number): Palette {
  const h1 = Math.floor(rng() * 360);
  const h2 = (h1 + 35 + Math.floor(rng() * 90)) % 360;
  return {
    c1: `hsl(${h1} 72% 56%)`,
    c2: `hsl(${h2} 70% 44%)`,
    angle: Math.floor(rng() * 360),
    fg: 'rgba(255,255,255,0.94)',
  };
}

// ── Style builders ───────────────────────────────────────────────────────────
// Each returns the foreground SVG elements drawn over the gradient base. Every
// builder is pure in (rng, size) so the avatar is fully deterministic.

function buildMirror(rng: () => number, size: number, fg: string): React.ReactNode {
  const cell = size / 5;
  const pad = cell * 0.12;
  const cells: boolean[] = new Array(25).fill(false);
  for (let row = 0; row < 5; row++) {
    for (let col = 0; col < 3; col++) {
      const on = rng() > 0.5;
      cells[row * 5 + col] = on;
      cells[row * 5 + (4 - col)] = on;
    }
  }
  return cells.map((on, i) =>
    on ? (
      <rect
        key={i}
        x={(i % 5) * cell + pad}
        y={Math.floor(i / 5) * cell + pad}
        width={cell - pad * 2}
        height={cell - pad * 2}
        rx={Math.max(1, cell * 0.18)}
        fill={fg}
      />
    ) : null
  );
}

function buildGrid(rng: () => number, size: number, fg: string): React.ReactNode {
  // Chunky 3×3 rounded tiles, vertically mirrored for balance.
  const cell = size / 3;
  const pad = cell * 0.16;
  const cells: boolean[] = new Array(9).fill(false);
  for (let row = 0; row < 3; row++) {
    for (let col = 0; col < 2; col++) {
      const on = rng() > 0.42;
      cells[row * 3 + col] = on;
      cells[row * 3 + (2 - col)] = on;
    }
  }
  return cells.map((on, i) =>
    on ? (
      <rect
        key={i}
        x={(i % 3) * cell + pad}
        y={Math.floor(i / 3) * cell + pad}
        width={cell - pad * 2}
        height={cell - pad * 2}
        rx={Math.max(2, cell * 0.28)}
        fill={fg}
      />
    ) : null
  );
}

function buildRings(rng: () => number, size: number, fg: string): React.ReactNode {
  // Concentric ring arcs of varying thickness, offset from centre.
  const cx = size * (0.42 + rng() * 0.16);
  const cy = size * (0.42 + rng() * 0.16);
  const count = 3 + Math.floor(rng() * 2);
  const nodes: React.ReactNode[] = [];
  for (let i = 0; i < count; i++) {
    const r = size * (0.12 + i * 0.13);
    const sw = Math.max(2, size * (0.05 + rng() * 0.05));
    const op = 0.35 + rng() * 0.6;
    nodes.push(
      <circle
        key={i}
        cx={cx}
        cy={cy}
        r={r}
        fill="none"
        stroke={fg}
        strokeWidth={sw}
        strokeOpacity={op}
        strokeDasharray={rng() > 0.5 ? `${r * 1.4} ${r * 0.9}` : undefined}
      />
    );
  }
  return nodes;
}

function buildBauhaus(rng: () => number, size: number, fg: string): React.ReactNode {
  // A few geometric shapes (disc, quarter, bar, triangle) placed deterministically.
  const nodes: React.ReactNode[] = [];
  const shapes = 2 + Math.floor(rng() * 2);
  for (let i = 0; i < shapes; i++) {
    const op = 0.45 + rng() * 0.5;
    const pick = Math.floor(rng() * 4);
    const cx = size * (0.2 + rng() * 0.6);
    const cy = size * (0.2 + rng() * 0.6);
    const s = size * (0.22 + rng() * 0.3);
    if (pick === 0) {
      nodes.push(<circle key={i} cx={cx} cy={cy} r={s / 2} fill={fg} fillOpacity={op} />);
    } else if (pick === 1) {
      // bar
      const rot = Math.floor(rng() * 180);
      nodes.push(
        <rect
          key={i}
          x={cx - s / 2}
          y={cy - s * 0.16}
          width={s}
          height={s * 0.32}
          rx={s * 0.16}
          fill={fg}
          fillOpacity={op}
          transform={`rotate(${rot} ${cx} ${cy})`}
        />
      );
    } else if (pick === 2) {
      // triangle
      const rot = Math.floor(rng() * 360);
      const h = s * 0.9;
      nodes.push(
        <polygon
          key={i}
          points={`${cx},${cy - h / 2} ${cx - s / 2},${cy + h / 2} ${cx + s / 2},${cy + h / 2}`}
          fill={fg}
          fillOpacity={op}
          transform={`rotate(${rot} ${cx} ${cy})`}
        />
      );
    } else {
      // half-disc (quarter pie)
      const rot = Math.floor(rng() * 360);
      const r = s / 2;
      nodes.push(
        <path
          key={i}
          d={`M ${cx} ${cy} L ${cx + r} ${cy} A ${r} ${r} 0 0 1 ${cx} ${cy + r} Z`}
          fill={fg}
          fillOpacity={op}
          transform={`rotate(${rot} ${cx} ${cy})`}
        />
      );
    }
  }
  return nodes;
}

function buildPixel(rng: () => number, size: number, fg: string): React.ReactNode {
  // Dense 7×7 mirrored pixel field — busier texture than the classic 5×5.
  const cell = size / 7;
  const pad = cell * 0.1;
  const cells: boolean[] = new Array(49).fill(false);
  for (let row = 0; row < 7; row++) {
    for (let col = 0; col < 4; col++) {
      const on = rng() > 0.55;
      cells[row * 7 + col] = on;
      cells[row * 7 + (6 - col)] = on;
    }
  }
  return cells.map((on, i) =>
    on ? (
      <rect
        key={i}
        x={(i % 7) * cell + pad}
        y={Math.floor(i / 7) * cell + pad}
        width={cell - pad * 2}
        height={cell - pad * 2}
        rx={Math.max(0.5, cell * 0.12)}
        fill={fg}
      />
    ) : null
  );
}

function buildOrbit(rng: () => number, size: number, fg: string): React.ReactNode {
  // A "planet" disc with orbital rings carrying moon dots.
  const cx = size * (0.4 + rng() * 0.2);
  const cy = size * (0.4 + rng() * 0.2);
  const nodes: React.ReactNode[] = [
    <circle key="p" cx={cx} cy={cy} r={size * (0.1 + rng() * 0.08)} fill={fg} fillOpacity={0.95} />,
  ];
  const rings = 2 + Math.floor(rng() * 2);
  for (let i = 0; i < rings; i++) {
    const r = size * (0.2 + i * 0.14 + rng() * 0.04);
    nodes.push(<circle key={`r${i}`} cx={cx} cy={cy} r={r} fill="none" stroke={fg} strokeWidth={Math.max(1, size * 0.02)} strokeOpacity={0.45} />);
    const moons = 1 + Math.floor(rng() * 2);
    for (let m = 0; m < moons; m++) {
      const a = rng() * Math.PI * 2;
      nodes.push(
        <circle
          key={`m${i}-${m}`}
          cx={cx + Math.cos(a) * r}
          cy={cy + Math.sin(a) * r}
          r={Math.max(1.5, size * (0.035 + rng() * 0.035))}
          fill={fg}
          fillOpacity={0.9}
        />
      );
    }
  }
  return nodes;
}

export const Identicon: React.FC<IdenticonProps> = ({ seed, memberId, size = 40, online, ring, className, title }) => {
  const { t } = useTranslation();
  const [, refresh] = useReducer((version: number) => version + 1, 0);
  useEffect(() => {
    let active = true;
    // Refresh for a cached proof too, in case verification finished before this effect ran.
    const avatar = resolveRoomAvatar(seed, memberId, () => { if (active) refresh(); });
    if (avatar.style === 'spiral') refresh();
    return () => { active = false; };
  }, [seed, memberId]);
  const { style, base } = resolveRoomAvatar(seed, memberId);
  const pal = useMemo(() => palette(mulberry32(hashSeed(base))), [base]);
  const fg = pal.fg;

  // Unique per rendered instance — NOT derived from the seed. The same avatar is
  // shown in several places/sizes at once (header chip, member grid, chat), so
  // seed-derived ids would collide and one instance's clipPath (sized to its own
  // box) would crop another → the duplicated "you" avatar appears cut off.
  const rawId = useId();
  const uid = rawId.replace(/:/g, '');
  const gradId = 'idg-' + uid;
  const clipId = 'idc-' + uid;
  const spiral = useMemo(() => style === 'spiral' ? renderSpiralArtwork(base, 'desktop-' + uid) : null, [style, base, uid]);

  const fgNodes = useMemo(() => {
    // A fresh stream seeded from the base so the foreground is stable per seed
    // but independent of the palette draws above.
    const rng = mulberry32(hashSeed(base + '|' + style));
    switch (style) {
      case 'grid': return buildGrid(rng, size, fg);
      case 'rings': return buildRings(rng, size, fg);
      case 'bauhaus': return buildBauhaus(rng, size, fg);
      case 'pixel': return buildPixel(rng, size, fg);
      case 'orbit': return buildOrbit(rng, size, fg);
      case 'spiral': return null;
      case 'mirror':
      default: return buildMirror(rng, size, fg);
    }
  }, [style, base, size, fg]);

  const dot = Math.max(7, Math.round(size * 0.22));

  return (
    <span
      className={`identicon${ring ? ' identicon-ring' : ''}${className ? ' ' + className : ''}`}
      style={{ width: size, height: size }}
      title={title}
    >
      {spiral !== null ? (
        <svg width={size} height={size} viewBox="0 0 100 100" role="img" aria-label={title || t('identicon.avatar')}
          dangerouslySetInnerHTML={{ __html: spiral }} />
      ) : (
        <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label={title || t('identicon.avatar')}>
          <defs>
            <linearGradient id={gradId} gradientTransform={`rotate(${pal.angle} 0.5 0.5)`}>
              <stop offset="0%" stopColor={pal.c1} />
              <stop offset="100%" stopColor={pal.c2} />
            </linearGradient>
            <clipPath id={clipId}>
              {/* Square base — the HUD chamfer is applied by CSS on the svg. */}
              <rect width={size} height={size} rx={0} ry={0} />
            </clipPath>
          </defs>
          <g clipPath={`url(#${clipId})`}>
            <rect width={size} height={size} fill={`url(#${gradId})`} />
            {fgNodes}
          </g>
        </svg>
      )}
      {online !== undefined && (
        <span
          className={`identicon-status ${online ? 'online' : 'offline'}`}
          style={{ width: dot, height: dot }}
          aria-hidden="true"
        />
      )}
    </span>
  );
};

// ── Avatar picker helpers ────────────────────────────────────────────────────

/**
 * A pool of candidate seeds for the picker: a spread across every style with a
 * couple of random bases each, shuffled. `current` (if given) is kept at the
 * front so the user's existing avatar stays selected.
 */
export function avatarCandidates(perStyle = 3, current?: string, issuedSpirals: readonly string[] = []): string[] {
  const pool = [...issuedSpirals];
  for (const style of AVATAR_STYLES) {
    if (style === 'spiral') continue;
    for (let i = 0; i < perStyle; i++) pool.push(makeAvatarSeed(style, randomAvatarBase()));
  }
  // Fisher–Yates shuffle.
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  if (current) return [current, ...pool.filter((s) => s !== current)];
  return pool;
}

export default Identicon;
