import { isRoomSide, ROOM_LEFT_MIN, ROOM_RIGHT_MIN, ROOM_WIDTH_LIMIT, type RoomLayout, type RoomSide } from '../../shared/room-layout';

export type { RoomLayout, RoomSide } from '../../shared/room-layout';

/**
 * Room three-region layout widths (left People+Voice rail, right Chat), persisted
 * per-install so the user's dragged splitter positions survive reloads. The center
 * Stage takes the remaining space. Clamped on load so a stale/garbage value can't
 * squeeze a region to nothing.
 */
export const ROOM_LAYOUT_KEY = 'roomLayout';

export type RoomColumns = Record<RoomSide, { width: number; compact: boolean }>;

export const ROOM_STACK_WIDTH = 720;
export const ROOM_COMPACT_WIDTH = 52;
const STAGE_MIN = 360;
const SPLITTER_WIDTH = 8;

export const ROOM_SIDE = {
  left: { key: 'railW', min: ROOM_LEFT_MIN, direction: 1 },
  right: { key: 'chatW', min: ROOM_RIGHT_MIN, direction: -1 },
} as const;

export const otherRoomSide = (side: RoomSide): RoomSide => side === 'left' ? 'right' : 'left';

export function resolveRoomColumns(
  width: number,
  layout: RoomLayout,
  present: Record<RoomSide | 'centre', boolean>,
  compact: Partial<Record<RoomSide, boolean>>,
  preferred: RoomSide,
  pairWidth?: { side: RoomSide; width: number },
): RoomColumns {
  const other = otherRoomSide(preferred);
  const widths: RoomColumns = {
    left: { width: present.left ? layout.railW : 0, compact: false },
    right: { width: present.right ? layout.chatW : 0, compact: false },
  };
  if (width <= ROOM_STACK_WIDTH) return widths;

  for (const side of ['left', 'right'] as const) {
    widths[side].compact = present[side] && !!compact[side];
  }
  const minimum = (side: RoomSide) => !present[side] ? 0 : widths[side].compact ? ROOM_COMPACT_WIDTH : ROOM_SIDE[side].min;
  const roomForSides = width - (Number(present.left) + Number(present.right)) * SPLITTER_WIDTH;

  if (!present.centre) {
    // With no stage, keep at least one panel expanded and share its space between the sides.
    if (!present.left || !present.right) {
      const only = present.left ? 'left' : 'right';
      widths[only] = { width: present[only] ? width : 0, compact: false };
    } else {
      if (widths.left.compact && widths.right.compact) widths[preferred].compact = false;
      const fixed = widths.left.compact ? 'left' : widths.right.compact ? 'right' : pairWidth?.side ?? layout.preferredSide ?? 'left';
      const flex = otherRoomSide(fixed);
      const desired = pairWidth?.side === fixed ? pairWidth.width : widths[fixed].width;
      widths[fixed].width = widths[fixed].compact
        ? ROOM_COMPACT_WIDTH
        : Math.min(roomForSides - minimum(flex), Math.max(minimum(fixed), desired));
      widths[flex].width = roomForSides - widths[fixed].width;
    }
    return widths;
  }

  const budget = roomForSides - STAGE_MIN;
  // A narrow room temporarily tucks away the less recently used side.
  for (const side of [other, preferred]) {
    if (present[side] && minimum('left') + minimum('right') > budget) widths[side].compact = true;
  }
  for (const side of [preferred, other]) {
    if (widths[side].compact) widths[side].width = ROOM_COMPACT_WIDTH;
    else if (present[side]) {
      const reserved = side === preferred ? minimum(other) : widths[preferred].width;
      widths[side].width = Math.min(widths[side].width, budget - reserved);
    }
  }
  return widths;
}

/**
 * The arrangement a fresh install (and "Reset layout") gets. Readonly because it is
 * shared: callers must spread it rather than hand the singleton to setState and then
 * mutate it. Deliberately NOT versioned — stored blobs carry no schema stamp, so a
 * discard-on-mismatch rule would wipe every existing user's dragged widths.
 */
export const DEFAULT_ROOM_LAYOUT: Readonly<RoomLayout> = { railW: 240, chatW: 340 };

const clamp = (v: unknown, min: number, max: number, dflt: number): number => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.max(min, Math.min(max, Math.round(n))) : dflt;
};

export function loadRoomLayout(): RoomLayout {
  let p: Record<string, unknown> = {};
  try {
    const parsed = JSON.parse(localStorage.getItem(ROOM_LAYOUT_KEY) || '{}');
    // JSON.parse succeeds on scalars/null/arrays too — only trust a plain object,
    // else the property reads below would throw on null.
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) p = parsed;
  } catch { /* defaults */ }
  return {
    railW: clamp(p.railW, ROOM_LEFT_MIN, ROOM_WIDTH_LIMIT, DEFAULT_ROOM_LAYOUT.railW),
    chatW: clamp(p.chatW, ROOM_RIGHT_MIN, ROOM_WIDTH_LIMIT, DEFAULT_ROOM_LAYOUT.chatW),
    ...(isRoomSide(p.preferredSide) ? { preferredSide: p.preferredSide } : {}),
  };
}

export function saveRoomLayout(l: RoomLayout): void {
  try { localStorage.setItem(ROOM_LAYOUT_KEY, JSON.stringify(l)); } catch { /* ignore */ }
}
