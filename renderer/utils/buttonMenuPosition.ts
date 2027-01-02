import { useLayoutEffect, type RefObject } from 'react';
import { menuTrigger } from './useLensMenuReveal';

const EDGE = 8;

/** Leave the trigger visible even when the list cannot fit at its natural height. */
export function fitButtonMenu(trigger: Pick<DOMRect, 'top' | 'bottom' | 'right'>, width: number, height: number,
  viewportWidth: number, viewportHeight: number, gap = 8, preferAbove = false) {
  const belowTop = trigger.bottom + gap;
  const aboveBottom = trigger.top - gap;
  const below = viewportHeight - EDGE - belowTop;
  const above = aboveBottom - EDGE;
  const preferred = preferAbove ? above : below;
  const opposite = preferAbove ? below : above;
  const opensUp = preferred >= height || preferred >= opposite ? preferAbove : !preferAbove;
  const maxHeight = Math.max(0, Math.floor(opensUp ? above : below));
  return {
    x: Math.max(EDGE, Math.min(trigger.right, viewportWidth - EDGE) - width),
    y: Math.max(EDGE, opensUp ? aboveBottom - Math.min(height, maxHeight) : belowTop),
    maxHeight, opensUp,
  };
}

/** Run before the reveal effect so its first keyframe uses the fitted box. */
export function useButtonMenuPosition(menuRef: RefObject<HTMLElement>, anchorRef: RefObject<HTMLElement>,
  open: boolean, { popover = false, preferAbove = false, align = 'end', within, aboveBoundary, contentKey = 0 }: {
    popover?: boolean; preferAbove?: boolean; align?: 'center' | 'end'; within?: string; aboveBoundary?: string; contentKey?: number;
  } = {}) {
  useLayoutEffect(() => {
    const menu = menuRef.current;
    const anchor = anchorRef.current;
    const host = anchor?.ownerDocument.defaultView;
    if (!open || !menu || !anchor || !host) return;
    const trigger = menuTrigger(anchor);
    const region = within ? trigger.closest(within) : null;
    const boundary = aboveBoundary ? region?.querySelector(aboveBoundary) : null;
    if (popover) {
      menu.setAttribute('popover', 'manual');
      if (!menu.matches(':popover-open')) menu.showPopover();
    }

    const place = () => {
      const rect = trigger.getBoundingClientRect();
      const ink = menu.querySelector<HTMLElement>(':scope > .glass-menu-ink');
      const width = menu.offsetWidth;
      const naturalHeight = Math.max(menu.offsetHeight, menu.scrollHeight,
        ink ? menu.offsetHeight + ink.scrollHeight - ink.offsetHeight : 0);
      const bounds = region?.getBoundingClientRect();
      const obstruction = boundary?.getBoundingClientRect();
      const aboveTop = obstruction?.height ? Math.min(rect.top, obstruction.top) : rect.top;
      const regionTop = Math.max(0, bounds?.top ?? 0);
      const regionBottom = Math.min(host.innerHeight, bounds?.bottom ?? host.innerHeight);
      // Use the video area if it leaves room to show several options at once.
      const fitRegion = Math.max(aboveTop - regionTop, regionBottom - rect.bottom) >= 128;
      const topEdge = fitRegion ? regionTop : 0;
      const bottomEdge = fitRegion ? regionBottom : host.innerHeight;
      const position = (plateWidth: number, plateHeight: number, above: boolean) => fitButtonMenu({
        top: aboveTop - topEdge, bottom: rect.bottom - topEdge,
        right: align === 'center' ? rect.left + (rect.width + plateWidth) / 2 : rect.right,
      }, plateWidth, plateHeight, host.innerWidth, bottomEdge - topEdge, 8, above);
      const pos = position(width, naturalHeight, preferAbove);
      menu.style.left = `${pos.x}px`;
      menu.style.top = `${pos.y + topEdge}px`;
      menu.style.right = 'auto';
      menu.style.bottom = 'auto';
      menu.style.setProperty('--ap-anchored-menu-height', `${pos.maxHeight}px`);
      const style = host.getComputedStyle(menu);
      const padding = parseFloat(style.paddingTop) + parseFloat(style.paddingBottom);
      const borders = menu.offsetHeight - menu.clientHeight;
      menu.style.setProperty('--ap-anchored-ink-height', `${Math.max(0, pos.maxHeight - padding - borders)}px`);
      // The list can have its own height cap in addition to the available space.
      // Position the visible plate after applying both limits.
      const plateWidth = menu.offsetWidth;
      const plateHeight = menu.offsetHeight;
      const settled = position(plateWidth, plateHeight, pos.opensUp);
      menu.style.left = `${settled.x}px`;
      menu.style.top = `${settled.y + topEdge}px`;
      if (popover) {
        menu.style.setProperty('--ap-popup-left', menu.style.left);
        menu.style.setProperty('--ap-popup-top', menu.style.top);
        menu.style.setProperty('--ap-popup-width', `${plateWidth}px`);
        menu.style.setProperty('--ap-popup-height', `${plateHeight}px`);
      }
      menu.dataset.menuPositioned = '';
    };
    place();
    let frame = 0;
    const schedulePlace = () => {
      if (frame) return;
      frame = host.requestAnimationFrame(() => {
        frame = 0;
        place();
      });
    };
    // Applying a height cap can resize the menu. Defer that write out of the
    // observer and measure only once when several controls change together.
    schedulePlace();
    // The trigger can resize on wrap, zoom or locale changes. Scrolling the
    // menu itself doesn't require moving its plate.
    const observer = new (host as Window & typeof globalThis).ResizeObserver(schedulePlace);
    observer.observe(trigger);
    observer.observe(menu);
    if (region) observer.observe(region);
    if (boundary) observer.observe(boundary);
    const scroll = (event: Event) => { if (!menu.contains(event.target as Node)) place(); };
    host.addEventListener('resize', place);
    menu.ownerDocument.addEventListener('scroll', scroll, true);
    return () => {
      host.cancelAnimationFrame(frame);
      observer.disconnect();
      host.removeEventListener('resize', place);
      menu.ownerDocument.removeEventListener('scroll', scroll, true);
    };
  }, [menuRef, anchorRef, open, popover, preferAbove, align, within, aboveBoundary, contentKey]);
}
