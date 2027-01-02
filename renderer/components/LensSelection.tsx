import React, { useLayoutEffect, useRef } from 'react';
import { PanelRefraction } from './GlassRefraction';
import { revealListOption } from '../utils/lensMenuHighlight';

const tabBox = (node: HTMLElement) => ({ x: node.offsetLeft, y: node.offsetTop, width: node.offsetWidth, height: node.offsetHeight });

/** Place last in a group with one active button or listbox option. CSS anchors own the resting
 * geometry, including wrapping, scrolling, RTL and changes to badge widths. */
export function LensSelection({ value, reveal = false, settings = false, listbox = false, tabOrder }: {
  value: string | number | null;
  reveal?: boolean;
  settings?: boolean;
  listbox?: boolean;
  tabOrder?: string;
}) {
  const plate = useRef<HTMLSpanElement>(null);
  const previous = useRef<HTMLElement | null>(null);
  const previousTab = useRef<{ order: string; box: ReturnType<typeof tabBox> } | null>(null);
  const flight = useRef<Animation | null>(null);
  const velocity = useRef<(progress: number) => [number, number]>(() => [0, 0]);

  useLayoutEffect(() => {
    const node = plate.current;
    const group = node?.parentElement;
    if (!node || !group) return;
    const from = previous.current;
    const to = group.querySelector<HTMLElement>(tabOrder !== undefined
      ? ':scope > :is([role="tab"][aria-selected="true"], .room-content-tab[data-active="true"])'
      : settings ? '.stg-nav-item[aria-current="page"]'
        : ':scope > :is(button.active, button.on, [role="option"][aria-selected="true"])');
    const oldTab = previousTab.current;
    const reordered = !!oldTab && oldTab.order !== tabOrder;
    previous.current = to;
    previousTab.current = tabOrder !== undefined && to ? { order: tabOrder, box: tabBox(to) } : null;
    // Reveal keyboard choices even in plain/reduced-motion mode. Measure the
    // actual scroll in this commit only, never wheel travel between choices.
    const scrollBefore = reveal ? group.scrollTop : 0;
    const leftBefore = reveal ? group.scrollLeft : 0;
    const listScrolled = !!to && listbox && reveal && revealListOption(group, to);
    if (reveal && !listbox) to?.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
    const scrollDelta = reveal ? group.scrollTop - scrollBefore : 0;
    const leftDelta = reveal ? group.scrollLeft - leftBefore : 0;
    const motion = flight.current;
    // Sample an interrupted flight before cancelling it. All distances are
    // relative to the group, independent of the window's scroll position.
    const host = node.ownerDocument.defaultView;
    const transform = motion && host?.getComputedStyle(node).transform;
    const matrix = transform && transform !== 'none' ? new DOMMatrixReadOnly(transform) : null;
    const progress = motion?.effect?.getComputedTiming().progress;
    const [vx, vy] = progress == null ? [0, 0] : velocity.current(progress);
    motion?.cancel();
    flight.current = null;
    delete node.dataset.travelling;
    if (!host || !from || !to || (!reordered && (from === to || !group.contains(from))) ||
        host.getComputedStyle(node).getPropertyValue('--ap-travel').trim() !== '1' || !node.offsetWidth) return;
    // React has already moved keyed tabs at this point. Only a reorder needs
    // the previous layout, ordinary selections can measure both live buttons.
    const start = reordered && oldTab ? oldTab.box : tabBox(from);
    const end = tabBox(to);
    const { width: w, height: h } = end;
    if (!w || !h || !start.width || !start.height) return;
    const x = start.x - end.x + (start.width - w) / 2 + leftDelta + (matrix?.e ?? 0);
    const rowDelta = start.y - end.y + (start.height - h) / 2;
    const y = rowDelta + scrollDelta + (matrix?.f ?? 0);
    const sx = start.width * (matrix?.a ?? 1) / w;
    const sy = start.height * (matrix?.d ?? 1) / h;
    const horizontal = Math.abs(x) > Math.abs(y);
    const duration = listbox ? (listScrolled ? 105 : 132) : settings ? 265 : 245;
    // Bound the old momentum so a rapid reversal cannot pull the lens
    // far beyond its track. Carry is zero at both endpoints.
    const limit = listScrolled ? 0 : Math.min(1, .32 * Math.hypot(x, y) / Math.max(1, duration * Math.hypot(vx, vy)));
    const carryX = vx * duration * limit;
    const carryY = vy * duration * limit;
    const at = (remaining: number, stretch: number, squeeze: number, carry: number) => {
      const width = (1 + (sx - 1) * remaining) * (horizontal ? stretch : squeeze);
      const height = (1 + (sy - 1) * remaining) * (horizontal ? squeeze : stretch);
      return `translate(${x * remaining + carryX * carry}px, ${y * remaining + carryY * carry}px) scale(${width}, ${height})`;
    };
    // Rapid input can leave the old plate several rows behind. Fade at the
    // destination for long jumps, and brake continuously on short moves.
    const jump = settings ? Math.abs(rowDelta) > h * 5 || Math.abs(x) > w * 3
      : listbox && Math.max(Math.abs(rowDelta), Math.abs(y)) > h * 1.65;
    // At the scroll boundary the next row can land exactly under the plate.
    // Keep the glass still and skip mounting its temporary SVG filter.
    if ((listbox || settings || tabOrder !== undefined) && !jump && Math.abs(x) < 1 && Math.abs(y) < 1 &&
        Math.abs((sx - 1) * w) < 1 && Math.abs((sy - 1) * h) < 1) return;
    // Sample the cubic once per selection. Its derivative supplies the initial
    // velocity if a new destination interrupts the compositor animation.
    velocity.current = jump ? () => [0, 0] : t => {
      const travel = -6 * t * (1 - t);
      const carry = (1 - t) * (1 - 3 * t);
      return [(x * travel + carryX * carry) / duration, (y * travel + carryY * carry) / duration];
    };
    const travel = Math.min(1, Math.hypot(x, y) / (horizontal ? w : h));
    const stretch = listbox ? 0 : settings ? .13 : .18;
    const frames = jump ? [{ opacity: listbox ? .76 : .35 }, { opacity: 1 }] : Array.from({ length: 17 }, (_, index) => {
      const t = index / 16;
      const remaining = (1 - t) ** 2 * (1 + 2 * t);
      const carry = t * (1 - t) ** 2;
      const flex = travel * stretch * Math.sin(Math.PI * t) * Math.sin(2 * Math.PI * t) * (1.55 - 1.4 * t);
      return { transform: at(remaining, 1 + flex, 1 - flex * .42, carry) };
    });
    const animation = node.animate(frames, {
      id: 'lens-selection',
      duration: jump ? (listbox ? 80 : 115) : duration,
    });
    flight.current = animation;
    // A stationary fade does not need to mount a backdrop filter.
    if (jump || settings) delete node.dataset.travelling;
    else node.dataset.travelling = '';
    animation.onfinish = animation.oncancel = () => {
      if (flight.current !== animation) return;
      flight.current = null;
      delete node.dataset.travelling;
    };
  }, [value, reveal, settings, listbox, tabOrder]);

  useLayoutEffect(() => () => flight.current?.cancel(), []);

  return <span ref={plate} hidden className={settings ? 'lens-selection stg-nav-selection stg-glass' : 'lens-selection'} aria-hidden="true">
    {!listbox && <PanelRefraction thumb={!settings} />}
  </span>;
}
