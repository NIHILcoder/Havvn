import { useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { lensCorners } from './lensCorners';

type MenuAnchor = RefObject<HTMLElement> | { trigger: HTMLElement } | { x: number; y: number };
type MenuAnimation = { transition: Animation; trigger: HTMLElement | null; pointX: number | null; pointY: number | null; detach?: () => void };
const POINT_ANCHOR_SIZE = 10;

// Wrappers can include baseline space or fill a whole toolbar cell.
// Placement and the collapsed glass must use the same painted control.
export function menuTrigger(element: HTMLElement) {
  if (!element.matches('.dropdown-wrapper, .custom-select-container')) return element;
  return element.querySelector<HTMLElement>(':scope > :is(button, [role="button"], [role="combobox"])') ?? element;
}

// Progress, width and opacity. The neck forms as the near edge clears the
// trigger, then pinches off while the rest of the menu is still expanding.
const JOIN = [
  [0, 0, 0], [.10, .78, .45], [.22, .94, .9], [.31, 1, 1], [.48, 1, 1],
  [.66, .87, 1], [.78, .68, 1], [.86, .45, 1], [.92, .21, .87], [.95, .09, .42], [.975, 0, 0], [1, 0, 0],
];
function bridgeFrames(thickness: number, open: boolean, stretch: number) {
  const start = Math.max(0, Math.min(1, (thickness - .28) / .72));
  const end = open ? 1 : 0;
  const next = JOIN.findIndex(([progress]) => progress >= start);
  const [a, width, opacity] = JOIN[Math.max(0, next - 1)];
  const [b, w, o] = JOIN[next];
  const t = b === a ? 0 : (start - a) / (b - a);
  const rest = open ? JOIN.filter(([p]) => p > start) : JOIN.filter(([p]) => p < start).reverse();
  const reachAt = (p: number) => {
    // Follow the same departure curve as the near edge in appearance.css.
    const depart = Math.min(1, p / .45);
    return depart * depart * (3 - 2 * depart) + stretch * 4 * p * (1 - p);
  };
  // The compositor interpolates the sampled heights between keyframes.
  // Resume from that interpolated height as well as width and opacity.
  const initialReach = reachAt(a) + t * (reachAt(b) - reachAt(a));
  const frames = [[start, width + t * (w - width), opacity + t * (o - opacity), initialReach],
    ...rest.map(([p, scale, alpha]) => [p, scale, alpha, reachAt(p)])];
  return frames.map(([p, scale, alpha, reach]) => ({
    offset: end === start ? 0 : (p - start) / (end - start),
    transform: `scale(${scale}, ${reach})`,
    opacity: alpha,
  }));
}

// The gap is outside the menu clip (and outside the top layer for a Select).
// Use the same measured boxes and thickness curve as the reveal. No frame
// loop, extra backdrop sample or hit target is needed.
function menuJoint(from: DOMRect, to: DOMRect) {
  const above = to.bottom <= from.top;
  const gap = above ? from.top - to.bottom : to.top - from.bottom;
  const left = Math.max(from.left, to.left);
  const right = Math.min(from.right, to.right);
  if (gap < 0 || gap > 18 || right - left < 12) return;
  const width = Math.min(84, from.width * .66, (right - left) * .86);
  const center = Math.max(left + width / 2, Math.min(from.left + from.width / 2, right - width / 2));
  return { above, gap, center, width, edge: above ? from.top : from.bottom };
}

function joinMenu(menu: HTMLElement, joint: NonNullable<ReturnType<typeof menuJoint>>, to: DOMRect,
  initial: number, open: boolean, timing: KeyframeAnimationOptions, start: CSSNumberish | null, onAnchorMoved: () => void) {
  const { above, gap, center, width, edge } = joint;
  const doc = menu.ownerDocument;
  const height = gap + 1;
  // Match the arc of the near rim. Bound the overshoot at the screen edge.
  const room = above ? to.top : (doc.defaultView?.innerHeight ?? to.bottom) - to.bottom;
  const lift = Math.max(0, Math.min(2.5, gap, room));
  menu.dataset.glassFusion = '';
  menu.style.setProperty('--ap-menu-lift', `${above ? -lift : lift}px`);
  // Flush menus already touch the trigger. Keep the same edge-first reveal
  // without painting a separate shape over their shared border.
  if (gap < 1) return;
  const bridge = doc.createElement('span');
  bridge.className = 'glass-menu-bridge';
  bridge.setAttribute('aria-hidden', 'true');
  bridge.style.left = `${center - width / 2}px`;
  bridge.style.top = `${above ? edge - height : edge}px`;
  bridge.style.width = `${width}px`;
  bridge.style.height = `${height}px`;
  bridge.style.transformOrigin = above ? 'center bottom' : 'center top';
  const fullscreen = doc.fullscreenElement;
  (fullscreen?.contains(menu) ? fullscreen : doc.body).append(bridge);
  const motion = bridge.animate(bridgeFrames(initial, open, lift / height), timing);
  if (start !== null) motion.startTime = start;
  const onScroll = (event: Event) => {
    // Scrolling the menu rows doesn't move either end of the bridge.
    if (!menu.contains(event.target as Node)) onAnchorMoved();
  };
  const detach = () => {
    motion.cancel();
    bridge.remove();
    doc.removeEventListener('scroll', onScroll, true);
    doc.defaultView?.removeEventListener('resize', onAnchorMoved);
    doc.removeEventListener('fullscreenchange', onAnchorMoved);
  };
  doc.addEventListener('scroll', onScroll, { capture: true, passive: true });
  doc.defaultView?.addEventListener('resize', onAnchorMoved);
  doc.addEventListener('fullscreenchange', onAnchorMoved);
  return detach;
}

function cancelReveal(active: MenuAnimation | null) {
  active?.detach?.();
  active?.transition.cancel();
}

/** Animate from a trigger or click point and keep the returning menu inert until it disappears. */
export function useLensMenuReveal(
  menuRef: RefObject<HTMLElement>,
  anchor: MenuAnchor,
  open: boolean,
  positioned = true,
): boolean {
  const [retained, setRetained] = useState(false);
  const present = open || retained;
  const animation = useRef<MenuAnimation | null>(null);
  const triggerRef = 'current' in anchor ? anchor : null;
  const anchorElement = 'trigger' in anchor ? anchor.trigger : null;
  const pointX = 'x' in anchor ? anchor.x : null;
  const pointY = 'y' in anchor ? anchor.y : null;

  useLayoutEffect(() => () => {
    cancelReveal(animation.current);
    animation.current = null;
  }, []);

  useLayoutEffect(() => {
    const menu = menuRef.current;
    const element = anchorElement ?? triggerRef?.current;
    const trigger = element?.isConnected ? menuTrigger(element) : null;
    const fromPoint = pointX !== null && pointY !== null;
    if (!present || !menu || (!trigger && !fromPoint)) {
      cancelReveal(animation.current);
      animation.current = null;
      return;
    }
    if (open && !positioned) return;
    const doc = menu.ownerDocument;
    const host = doc.defaultView;
    const root = doc.documentElement;
    if (!host || typeof menu.animate !== 'function' || root.dataset.material !== 'lens' ||
        root.dataset.glassQuality !== 'full' || root.dataset.glassMotion !== 'on' || root.dataset.resourceMode === 'economy' ||
        !root.dataset.glassScopes?.split(' ').includes('menus') || root.hasAttribute('data-reduce-motion') ||
        host.matchMedia('(prefers-reduced-motion: reduce), (prefers-reduced-transparency: reduce), (forced-colors: active)').matches) {
      cancelReveal(animation.current);
      animation.current = null;
      delete menu.dataset.glassReveal;
      delete menu.dataset.glassFusion;
      menu.inert = !open;
      setRetained(false);
      return;
    }

    // Keep an interrupted pose when reversing at the same origin.
    const previous = animation.current;
    const sameOrigin = previous?.trigger === trigger && previous.pointX === pointX && previous.pointY === pointY;
    const currentStyle = sameOrigin && previous &&
      (previous.transition.playState === 'running' || previous.transition.playState === 'paused') ? host.getComputedStyle(menu) : null;
    const thickness = currentStyle?.getPropertyValue('--ap-menu-thickness').trim();
    cancelReveal(previous);
    animation.current = null;
    menu.inert = !open;

    // Measure the settled box instead of the legacy CSS dropdown entrance.
    menu.dataset.glassReveal = '';
    delete menu.dataset.glassFusion;
    const from = fromPoint
      ? new host.DOMRect(pointX - POINT_ANCHOR_SIZE / 2, pointY - POINT_ANCHOR_SIZE / 2, POINT_ANCHOR_SIZE, POINT_ANCHOR_SIZE)
      : trigger?.getBoundingClientRect();
    const to = menu.getBoundingClientRect();
    if (!from?.width || !from.height || !to.width || !to.height ||
        (!open && (from.bottom < 0 || from.top > host.innerHeight || from.right < 0 || from.left > host.innerWidth))) {
      delete menu.dataset.glassReveal;
      setRetained(false);
      return;
    }

    // A joined menu starts on the facing edge, never over the button label.
    const tooltip = menu.matches('[role="tooltip"]');
    const joint = fromPoint || tooltip ? undefined : menuJoint(from, to);
    const width = joint?.width ?? Math.min(from.width, to.width);
    const height = joint ? 0 : Math.min(from.height, to.height);
    // Clamp both axes independently. A viewport-clamped menu can overlap
    // the trigger, even when it nominally opens above it.
    const x = (joint?.center ?? from.left + from.width / 2) - width / 2 - to.left;
    const y = (joint?.edge ?? from.top + (from.height - height) / 2) - to.top;
    const left = Math.max(0, Math.min(x, to.width - width));
    const top = Math.max(0, Math.min(y, to.height - height));
    const dx = x - left;
    const dy = y - top;
    const tip = Math.min(width, height) / 2;
    const corners = trigger ? lensCorners(host.getComputedStyle(trigger), width, joint ? from.height : height)
      : Array.from({ length: 4 }, () => [tip, tip]);
    menu.style.setProperty('--ap-menu-reveal-top', `${top}px`);
    menu.style.setProperty('--ap-menu-reveal-right', `${to.width - width - left}px`);
    menu.style.setProperty('--ap-menu-reveal-bottom', `${to.height - height - top}px`);
    menu.style.setProperty('--ap-menu-reveal-left', `${left}px`);
    menu.style.setProperty('--ap-menu-reveal-offset-x', `${dx}px`);
    menu.style.setProperty('--ap-menu-reveal-offset-y', `${dy}px`);
    const cornerNames = ['tl', 'tr', 'br', 'bl'];
    corners.forEach(([rx, ry], i) => {
      menu.style.setProperty(`--ap-menu-radius-${cornerNames[i]}-x`, `${rx}px`);
      menu.style.setProperty(`--ap-menu-radius-${cornerNames[i]}-y`, `${ry}px`);
    });
    // Let CSS derive the plate and ink clips from the same clock. Animating
    // the parent transform would isolate the backdrop while the menu moves.
    const initial = thickness || (open ? '.28' : '1');
    const target = open ? '1' : '.28';
    const frames = [
      { '--ap-menu-thickness': initial },
      { '--ap-menu-thickness': target },
    ];
    const entrance = 'cubic-bezier(.24, .46, .30, 1)';
    const entranceDuration = tooltip ? 180 : 275 + Math.min(45, Math.max(0, to.height - 150) * .3);
    const fullDuration = open ? entranceDuration : (tooltip ? 120 : 175);
    // On reversal, the plate and bridge share only the remaining travel.
    // Keep a few frames for the easing even on a very short return.
    const remaining = Math.min(1, Math.abs(Number(target) - Number(initial)) / .72);
    const timing: KeyframeAnimationOptions = {
      duration: fromPoint ? (open ? 240 : 155) : Math.max(65, fullDuration * Math.sqrt(remaining)),
      easing: open ? entrance : 'cubic-bezier(.4, 0, .7, 1)',
      fill: open ? 'none' : 'forwards',
    };
    // Start the return on the event's frame. Waiting for the next compositor
    // acknowledgement adds a full frame of latency on a busy backdrop.
    const start = open ? null : doc.timeline.currentTime;
    const transition = menu.animate(frames, timing);
    if (start !== null) transition.startTime = start;
    const active: MenuAnimation = { transition, trigger, pointX, pointY,
      detach: joint ? joinMenu(menu, joint, to, Number(initial), open, timing, start, () => {
        if (transition.playState !== 'idle' && transition.playState !== 'finished') transition.finish();
      }) : undefined };
    animation.current = active;
    if (open) setRetained(true);
    void transition.finished.then(() => {
      active.detach?.();
      active.detach = undefined;
      if (animation.current !== active) return;
      if (open) delete menu.dataset.glassFusion;
      else setRetained(false);
    }, () => { active.detach?.(); });
  }, [menuRef, triggerRef, anchorElement, pointX, pointY, open, positioned, present]);

  return present;
}
