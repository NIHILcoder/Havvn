import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { useAnchoredOverlayDismiss } from './useAnchoredOverlayDismiss';

type OverlaySide = 'right' | 'left' | 'below' | 'above';

export function useAnchoredDialog(anchor: HTMLElement, onClose: () => void, initialFocus: RefObject<HTMLElement | null>) {
  const doc = anchor.ownerDocument;
  const win = doc.defaultView ?? window;
  const ref = useRef<HTMLDivElement>(null);
  const latestClose = useRef(onClose);
  latestClose.current = onClose;
  const close = useCallback(() => latestClose.current(), []);
  const [pos, setPos] = useState<{ x: number; y: number; side: OverlaySide } | null>(null);
  const placed = pos !== null;

  useAnchoredOverlayDismiss(anchor, ref, true, close);
  const dismiss = useCallback(() => {
    anchor.focus({ preventScroll: true });
    close();
  }, [anchor, close]);

  useLayoutEffect(() => {
    const card = ref.current;
    if (!card) return;
    const place = () => {
      const gap = 8;
      const row = anchor.getBoundingClientRect();
      const { offsetWidth: width, offsetHeight: height } = card;
      const maxX = win.innerWidth - width - gap;
      const maxY = win.innerHeight - height - gap;
      let x = row.left;
      let y = row.top;
      let side: OverlaySide;
      if (row.right + gap <= maxX) {
        x = row.right + gap;
        side = 'right';
      } else if (row.left >= width + gap * 2) {
        x = row.left - width - gap;
        side = 'left';
      } else {
        const spaceBelow = win.innerHeight - row.bottom - gap * 2;
        const spaceAbove = row.top - gap * 2;
        side = height <= spaceBelow || spaceBelow >= spaceAbove ? 'below' : 'above';
        y = side === 'below' ? row.bottom + gap : row.top - height - gap;
      }
      x = Math.max(gap, Math.min(x, maxX));
      y = Math.max(gap, Math.min(y, maxY));
      setPos(current => current?.x === x && current.y === y && current.side === side ? current : { x, y, side });
    };
    place();
    const observer = new (win as Window & typeof globalThis).ResizeObserver(place);
    observer.observe(card);
    observer.observe(anchor);
    if (anchor.parentElement) observer.observe(anchor.parentElement);
    return () => observer.disconnect();
  }, [anchor, win]);

  useLayoutEffect(() => {
    if (placed) initialFocus.current?.focus({ preventScroll: true });
  }, [anchor, initialFocus, placed]);

  useEffect(() => {
    const onOutside = (event: Event) => {
      const target = event.target as Node | null;
      if (target && !ref.current?.contains(target) && !anchor.contains(target)) close();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      const target = doc.activeElement;
      if (!ref.current?.contains(target) && !anchor.contains(target)) return;
      event.preventDefault();
      event.stopPropagation();
      dismiss();
    };
    doc.addEventListener('pointerdown', onOutside);
    doc.addEventListener('focusin', onOutside);
    doc.addEventListener('keydown', onKey);
    return () => {
      doc.removeEventListener('pointerdown', onOutside);
      doc.removeEventListener('focusin', onOutside);
      doc.removeEventListener('keydown', onKey);
    };
  }, [doc, anchor, close, dismiss]);

  return {
    doc, ref, dismiss, side: pos?.side,
    style: { left: pos?.x ?? 0, top: pos?.y ?? 0, visibility: placed ? 'visible' : 'hidden' } as const,
  };
}
