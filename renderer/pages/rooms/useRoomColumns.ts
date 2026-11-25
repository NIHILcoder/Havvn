import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import type { HTMLAttributes, KeyboardEvent, PointerEvent } from 'react';
import { ROOM_WIDTH_LIMIT } from '../../../shared/room-layout';
import {
  DEFAULT_ROOM_LAYOUT, loadRoomLayout, otherRoomSide, resolveRoomColumns, ROOM_COMPACT_WIDTH,
  ROOM_SIDE, ROOM_STACK_WIDTH, saveRoomLayout, type RoomLayout, type RoomSide,
} from '../../utils/roomLayout';

const SNAP_DISTANCE = 32;
const KEY_STEP = 16;

type SideSize = { side: RoomSide; width: number };
type Preview = SideSize & { compact: boolean; oppositeWidth?: number };
type Drag = { side: RoomSide; pointerId: number; startX: number; startWidth: number; wasCompact: boolean; oppositeWidth?: number };

export function useRoomColumns(present: Record<RoomSide | 'centre', boolean>, theater: boolean) {
  const gridRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<Drag | null>(null);
  const [width, setWidth] = useState(0);
  const [layout, setLayout] = useState(loadRoomLayout);
  const [compact, setCompact] = useState<Partial<Record<RoomSide, boolean>>>({});
  const [preferred, setPreferred] = useState<RoomSide>(layout.preferredSide ?? 'right');
  const [pairWidth, setPairWidth] = useState<SideSize>();
  const [preview, setPreview] = useState<Preview>();

  useLayoutEffect(() => {
    const grid = gridRef.current;
    if (!grid) return;
    setWidth(grid.getBoundingClientRect().width);
    const observer = new ResizeObserver(() => setWidth(grid.getBoundingClientRect().width));
    observer.observe(grid);
    return () => observer.disconnect();
  }, []);

  const resolve = (draft?: Preview) => {
    if (!draft) return resolveRoomColumns(width, layout, present, compact, preferred, pairWidth);
    const { side, width: draftWidth, compact: fold } = draft;
    const opposite = otherRoomSide(side);
    const flags = { ...compact, [side]: fold };
    const widths = { ...layout, [ROOM_SIDE[side].key]: draftWidth };
    // Start from the visible pair so a panel pushed aside by a previous drag doesn't reclaim space.
    if (!fold && draft.oppositeWidth !== undefined) widths[ROOM_SIDE[opposite].key] = draft.oppositeWidth;
    return resolveRoomColumns(width, widths, present, flags, fold ? opposite : side, draft);
  };

  const canResize = (side: RoomSide) => width > ROOM_STACK_WIDTH
    && !theater && present[side] && (present.centre || present[otherRoomSide(side)]);

  const columns = resolve(preview && canResize(preview.side) ? preview : undefined);

  const expand = useCallback((side: RoomSide) => {
    setCompact((value) => value[side] ? { ...value, [side]: false } : value);
    setPreferred(side);
  }, []);

  const setFold = (side: RoomSide, fold: boolean) => {
    if (!fold) { expand(side); return; }
    setCompact((value) => ({ ...value, [side]: true }));
    setPreferred(otherRoomSide(side));
  };

  const reset = (next: Readonly<RoomLayout> = DEFAULT_ROOM_LAYOUT) => {
    dragRef.current = null;
    setPreview(undefined);
    setCompact({});
    setPreferred(next.preferredSide ?? 'right');
    setPairWidth(undefined);
    setLayout(next);
    saveRoomLayout(next);
  };

  const commitSize = (draft: Preview, startWidth: number) => {
    const nextColumns = resolve(draft);
    const next = nextColumns[draft.side];
    if (next.compact) { setFold(draft.side, true); return; }
    if (next.width === startWidth) return;
    const { key, min } = ROOM_SIDE[draft.side];
    expand(draft.side);
    if (!present.centre) setPairWidth({ side: draft.side, width: next.width });
    const newLayout = { ...layout, [key]: Math.round(Math.max(min, Math.min(ROOM_WIDTH_LIMIT, next.width))), preferredSide: draft.side };
    const opposite = otherRoomSide(draft.side);
    if (present.centre && present[opposite] && draft.oppositeWidth !== undefined && !nextColumns[opposite].compact) {
      newLayout[ROOM_SIDE[opposite].key] = Math.round(nextColumns[opposite].width);
    }
    setLayout(newLayout);
    saveRoomLayout(newLayout);
  };

  const fromPointer = (drag: Drag, clientX: number): Preview => {
    const { side, startX, startWidth, wasCompact, oppositeWidth } = drag;
    const { min, direction } = ROOM_SIDE[side];
    const desired = startWidth + (clientX - startX) * direction;
    return {
      side,
      width: Math.max(min, Math.min(width, ROOM_WIDTH_LIMIT, desired)),
      compact: desired <= (wasCompact ? ROOM_COMPACT_WIDTH + SNAP_DISTANCE : min - SNAP_DISTANCE),
      oppositeWidth,
    };
  };

  const splitter = (side: RoomSide, label: string, hint: string, collapsedLabel: string): HTMLAttributes<HTMLDivElement> => {
    const current = columns[side];
    const opposite = columns[otherRoomSide(side)];
    const oppositeWidth = present.centre && !opposite.compact && opposite.width > 0 ? opposite.width : undefined;
    const { min, direction } = ROOM_SIDE[side];
    const available = canResize(side);
    const upperWidth = Math.min(width, ROOM_WIDTH_LIMIT);
    const usableMax = available ? resolve({ side, width: upperWidth, compact: false })[side].width : min;
    const toggle = () => { if (available) setFold(side, !current.compact); };
    const stopDrag = (event: PointerEvent<HTMLDivElement>) => {
      if (dragRef.current?.pointerId !== event.pointerId) return;
      dragRef.current = null;
      setPreview(undefined);
    };
    return {
      role: 'separator',
      tabIndex: available ? 0 : -1,
      'aria-hidden': !available || undefined,
      'aria-orientation': 'vertical',
      'aria-label': label,
      'aria-controls': `dock-${side}`,
      'aria-valuemin': ROOM_COMPACT_WIDTH,
      'aria-valuemax': Math.round(Math.max(usableMax, current.width)),
      'aria-valuenow': available ? Math.round(current.width) : undefined,
      'aria-valuetext': current.compact ? collapsedLabel : undefined,
      title: hint,
      onDoubleClick: toggle,
      onPointerDown: (event) => {
        if (!available || event.button !== 0 || dragRef.current) return;
        event.preventDefault();
        const divider = event.currentTarget;
        const column = side === 'left' ? divider.previousElementSibling : divider.nextElementSibling;
        const startWidth = column?.getBoundingClientRect().width ?? current.width;
        event.currentTarget.setPointerCapture(event.pointerId);
        dragRef.current = { side, pointerId: event.pointerId, startX: event.clientX, startWidth, wasCompact: current.compact, oppositeWidth };
      },
      onPointerMove: (event) => {
        const drag = dragRef.current;
        if (drag?.pointerId !== event.pointerId) return;
        setPreview(event.clientX === drag.startX ? undefined : fromPointer(drag, event.clientX));
      },
      onPointerUp: (event) => {
        const drag = dragRef.current;
        if (drag?.pointerId !== event.pointerId) return;
        stopDrag(event);
        if (canResize(drag.side) && event.clientX !== drag.startX) commitSize(fromPointer(drag, event.clientX), drag.startWidth);
      },
      onPointerCancel: stopDrag,
      onLostPointerCapture: stopDrag,
      onKeyDown: (event: KeyboardEvent<HTMLDivElement>) => {
        if (!available || event.altKey || event.ctrlKey || event.metaKey) return;
        const key = event.key;
        if (!['Enter', ' ', 'Home', 'End', 'ArrowLeft', 'ArrowRight'].includes(key)) return;
        event.preventDefault();
        if (key === 'Enter' || key === ' ') { if (!event.repeat) toggle(); return; }
        if (key === 'Home') { setFold(side, true); return; }
        const grow = key === 'End' || (key === 'ArrowRight' ? direction > 0 : direction < 0);
        if (current.compact && key !== 'End') { if (grow) expand(side); return; }
        const nextWidth = key === 'End' ? upperWidth : current.width + (grow ? KEY_STEP : -KEY_STEP);
        if (!grow && current.width <= min) { setFold(side, true); return; }
        commitSize({ side, width: Math.max(min, Math.min(upperWidth, nextWidth)), compact: false, oppositeWidth }, current.width);
      },
    };
  };

  return { gridRef, layout, columns, splitter, expand, reset, sideHidden: theater && width > ROOM_STACK_WIDTH };
}
