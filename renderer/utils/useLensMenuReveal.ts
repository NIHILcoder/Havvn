import { useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { lensCorners } from './lensCorners';

type MenuAnchor = RefObject<HTMLElement> | { trigger: HTMLElement } | { x: number; y: number };
type MenuAnimation = { transition: Animation; trigger: HTMLElement | null; pointX: number | null; pointY: number | null; stopMeasuring?: () => void };
const POINT_ANCHOR_SIZE = 10;

// Wrappers can include baseline space or fill a whole toolbar cell.
// Placement and the collapsed glass must use the same painted control.
export function menuTrigger(element: HTMLElement) {
  if (!element.matches('.dropdown-wrapper, .custom-select-container')) return element;
  return element.querySelector<HTMLElement>(':scope > :is(button, [role="button"], [role="combobox"])') ?? element;
}

function setRevealGeometry(menu: HTMLElement, from: DOMRect, to: DOMRect, corners: CSSStyleDeclaration | null) {
  const width = Math.min(from.width, to.width);
  const height = Math.min(from.height, to.height);
  const x = from.left + (from.width - width) / 2 - to.left;
  const y = from.top + (from.height - height) / 2 - to.top;
  const left = Math.max(0, Math.min(x, to.width - width));
  const top = Math.max(0, Math.min(y, to.height - height));
  const tip = Math.min(width, height) / 2;
  const radii = corners ? lensCorners(corners, width, height) : Array.from({ length: 4 }, () => [tip, tip]);
  menu.style.setProperty('--ap-menu-reveal-top', `${top}px`);
  menu.style.setProperty('--ap-menu-reveal-right', `${to.width - width - left}px`);
  menu.style.setProperty('--ap-menu-reveal-bottom', `${to.height - height - top}px`);
  menu.style.setProperty('--ap-menu-reveal-left', `${left}px`);
  menu.style.setProperty('--ap-menu-reveal-offset-x', `${x - left}px`);
  menu.style.setProperty('--ap-menu-reveal-offset-y', `${y - top}px`);
  ['tl', 'tr', 'br', 'bl'].forEach((corner, i) => {
    menu.style.setProperty(`--ap-menu-radius-${corner}-x`, `${radii[i][0]}px`);
    menu.style.setProperty(`--ap-menu-radius-${corner}-y`, `${radii[i][1]}px`);
  });
}

function cancelReveal(active: MenuAnimation | null) {
  active?.stopMeasuring?.();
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

    const tooltip = menu.matches('[role="tooltip"]');
    // Fit the collapsed menu to the source control. The optical layer moves
    // independently of the settled menu, even when placement flips at an edge.
    menu.dataset.glassReveal = fromPoint || tooltip ? '' : 'button';
    setRevealGeometry(menu, from, to, trigger ? host.getComputedStyle(trigger) : null);
    // Let CSS derive the plate and ink clips from the same clock. Animating
    // the parent transform would isolate the backdrop while the menu moves.
    const initial = thickness || (open ? '.28' : '1');
    const target = open ? '1' : '.28';
    const frames = [
      { '--ap-menu-thickness': initial },
      { '--ap-menu-thickness': target },
    ];
    const entrance = 'cubic-bezier(.28, .22, .29, 1)';
    const entranceDuration = tooltip ? 180 : 275;
    const fullDuration = open ? entranceDuration : (tooltip ? 120 : 175);
    // Keep a few frames for easing even on a very short reversal.
    const remaining = Math.min(1, Math.abs(Number(target) - Number(initial)) / .72);
    const timing: KeyframeAnimationOptions = {
      duration: fromPoint ? (open ? 240 : 155) : Math.max(65, fullDuration * Math.sqrt(remaining)),
      easing: open ? entrance : 'cubic-bezier(.4, 0, .7, 1)',
      fill: open ? 'none' : 'forwards',
    };
    const start = doc.timeline.currentTime;
    const transition = menu.animate(frames, timing);
    if (start !== null) transition.startTime = start;
    const active: MenuAnimation = { transition, trigger, pointX, pointY };
    if (trigger && !fromPoint && !tooltip && host.ResizeObserver) {
      // Fitting a menu can introduce a scrollbar or finish a window resize
      // before its first paint. Refit the origin without restarting the motion.
      const measure = () => {
        const source = trigger.getBoundingClientRect();
        const plate = menu.hasAttribute('data-lens-tone') && !menu.hasAttribute('popover')
          ? menu.querySelector('.glass-refraction') ?? menu : menu;
        const rect = plate.getBoundingClientRect();
        if (!source.width || !source.height || !rect.width || !rect.height) return;
        const translate = host.getComputedStyle(plate).translate;
        const [dx = 0, dy = 0] = translate === 'none' ? [] : translate.split(' ').map(parseFloat);
        const settled = new host.DOMRect(rect.left - dx, rect.top - dy, rect.width, rect.height);
        setRevealGeometry(menu, source, settled, host.getComputedStyle(trigger));
      };
      const observer = new host.ResizeObserver(measure);
      observer.observe(menu);
      observer.observe(trigger);
      const material = new host.MutationObserver(measure);
      material.observe(menu, { attributes: true, attributeFilter: ['data-lens-tone'] });
      const firstLayout = host.requestAnimationFrame(measure);
      host.addEventListener('resize', measure);
      active.stopMeasuring = () => {
        host.cancelAnimationFrame(firstLayout);
        observer.disconnect();
        material.disconnect();
        host.removeEventListener('resize', measure);
      };
    }
    animation.current = active;
    if (open) setRetained(true);
    void transition.finished.then(() => {
      active.stopMeasuring?.();
      if (animation.current === active && !open) setRetained(false);
    }, () => {});
  }, [menuRef, triggerRef, anchorElement, pointX, pointY, open, positioned, present]);

  return present;
}
