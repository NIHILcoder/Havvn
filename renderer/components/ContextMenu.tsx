/**
 * Context Menu Component
 *
 * Right-click (and ⋯) menu for downloads and room file rows. The menu is always
 * portaled to the host window's <body>: `.page-container` / `.main-content`
 * overflow:hidden clips position:fixed descendants in Chromium, which is why
 * the ⋯ menu on a compact download row used to show only its left strip.
 *
 * Clamp lives in React state (not a DOM write after paint). Writing
 * `el.style.left` used to lose on the next parent render — Downloads ticks
 * stats ~1/s, React reapplied the original click coords, and the menu jumped
 * back off the right edge.
 *
 * Every DOM global resolves from the menu's own document, with the host-window
 * context as fallback before the ref exists. A room file row can live in a
 * detached panel; mixing realms is worse here than elsewhere because the clamp
 * is viewport math.
 */

import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { GlassRefraction } from './GlassRefraction';
import { Icon, IconName } from './Icon';
import { useHostWindow } from '../utils/hostWindow';
import { useLensMenuReveal } from '../utils/useLensMenuReveal';
import './ContextMenu.css';

export interface ContextMenuItem {
  label: string;
  icon?: IconName;
  onClick: () => void;
  disabled?: boolean;
  danger?: boolean;
  divider?: boolean;
}

export type ContextMenuAnchor = { x: number; y: number } | { trigger: HTMLElement };

interface ContextMenuProps {
  /** Keep the anchor for one opening. A new click may reuse the same coordinates. */
  anchor: ContextMenuAnchor;
  items: ContextMenuItem[];
  onClose: () => void;
  portalTarget?: HTMLElement | null;
  autoFocus?: boolean;
  className?: string;
  label?: string;
  refract?: boolean;
}

const PAD = 8;
const TRIGGER_GAP = 12;
const NO_MENU_REVEAL = { current: null };

/**
 * Keep a point-anchored menu inside the given viewport. Pure so the geometry
 * is testable without createPortal (which react-dom/server throws on).
 */
export function clampContextMenuPos(
  x: number,
  y: number,
  menuW: number,
  menuH: number,
  viewportW: number,
  viewportH: number,
): { x: number; y: number; maxHeight: number } {
  const maxHeight = Math.max(120, viewportH - PAD * 2);
  const h = Math.min(menuH, maxHeight);
  let nx = x + menuW + PAD > viewportW ? viewportW - menuW - PAD : x;
  let ny = y + h + PAD > viewportH ? viewportH - h - PAD : y;
  nx = Math.max(PAD, nx);
  ny = Math.max(PAD, ny);
  return { x: nx, y: ny, maxHeight };
}

/** Fit a button menu on one side of the control, with scrollable content when space runs out. */
export function placeContextMenuByTrigger(
  trigger: Pick<DOMRect, 'top' | 'bottom' | 'right'>,
  menuW: number,
  menuH: number,
  viewportW: number,
  viewportH: number,
): ReturnType<typeof clampContextMenuPos> {
  const belowTop = trigger.bottom + TRIGGER_GAP;
  const aboveBottom = trigger.top - TRIGGER_GAP;
  const below = viewportH - PAD - belowTop;
  const above = aboveBottom - PAD;
  const opensUp = menuH > below && above > below;
  const maxHeight = Math.floor(opensUp ? above : below);
  if (maxHeight < 1) return clampContextMenuPos(trigger.right - menuW, trigger.bottom, menuW, menuH, viewportW, viewportH);
  return {
    x: Math.max(PAD, Math.min(trigger.right, viewportW - PAD) - menuW),
    y: opensUp ? aboveBottom - Math.min(menuH, maxHeight) : belowTop,
    maxHeight,
  };
}

export const ContextMenu: React.FC<ContextMenuProps> = ({
  anchor, items, onClose, portalTarget, autoFocus = false, className = '', label, refract = true,
}) => {
  const menuRef = useRef<HTMLDivElement>(null);
  const host = useHostWindow();
  const [pos, setPos] = useState<(ReturnType<typeof clampContextMenuPos> & { anchor: ContextMenuProps['anchor'] }) | null>(null);
  const positioned = pos?.anchor === anchor;
  const [closingAnchor, setClosingAnchor] = useState<ContextMenuProps['anchor'] | null>(null);
  const notified = useRef<ContextMenuProps['anchor'] | null>(null);
  const closing = closingAnchor === anchor;
  const trigger = 'trigger' in anchor ? anchor.trigger : null;
  const dismiss = React.useCallback(() => setClosingAnchor(anchor), [anchor]);

  useEffect(() => {
    const menu = menuRef.current;
    if (!autoFocus || !positioned || closing || !menu) return;
    const doc = menu.ownerDocument;
    const previous = trigger ?? doc.activeElement as HTMLElement | null;
    menu.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus({ preventScroll: true });
    return () => {
      const current = doc.activeElement;
      if (previous?.isConnected && (!current || current === doc.body || menu.contains(current))) {
        previous.focus({ preventScroll: true });
      }
    };
  }, [trigger, autoFocus, closing, positioned]);

  useEffect(() => {
    const doc = menuRef.current?.ownerDocument ?? host.document;
    if (!doc || closing) return;
    const handleClickOutside = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        dismiss();
      }
    };

    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        dismiss();
      }
    };

    doc.addEventListener('mousedown', handleClickOutside);
    doc.addEventListener('keydown', handleEscape);

    return () => {
      doc.removeEventListener('mousedown', handleClickOutside);
      doc.removeEventListener('keydown', handleEscape);
    };
  }, [closing, dismiss, host]);

  useLayoutEffect(() => {
    const el = menuRef.current;
    if (!el || closing) return;
    const win = el.ownerDocument.defaultView ?? host.window;
    const place = () => {
      if (trigger && !trigger.isConnected) { dismiss(); return; }
      // Include the rim and any scrollbar in the bounds, even at fractional zoom.
      const rect = el.getBoundingClientRect();
      const ink = el.querySelector<HTMLElement>(':scope > .glass-menu-ink');
      const height = Math.max(Math.ceil(rect.height), el.scrollHeight + el.offsetHeight - el.clientHeight,
        ink ? el.offsetHeight + ink.scrollHeight - ink.offsetHeight : 0);
      const viewport = [win.innerWidth, win.innerHeight] as const;
      const bounds = 'trigger' in anchor
        ? placeContextMenuByTrigger(anchor.trigger.getBoundingClientRect(), rect.width, height, ...viewport)
        : clampContextMenuPos(anchor.x, anchor.y, rect.width, height, ...viewport);
      setPos(current => current?.anchor === anchor && current.x === bounds.x && current.y === bounds.y &&
        current.maxHeight === bounds.maxHeight ? current : { ...bounds, anchor });
    };
    place();
    const onScroll = (event: Event) => {
      // When a list recycles its row, do not leave a menu attached to the old position.
      if (!el.contains(event.target as Node)) dismiss();
    };
    win.addEventListener('resize', place);
    if (trigger) el.ownerDocument.addEventListener('scroll', onScroll, true);
    return () => {
      win.removeEventListener('resize', place);
      if (trigger) el.ownerDocument.removeEventListener('scroll', onScroll, true);
    };
  }, [anchor, items.length, host, closing, trigger, dismiss]);
  const present = useLensMenuReveal(menuRef, refract ? anchor : NO_MENU_REVEAL, !closing, positioned);
  useLayoutEffect(() => {
    if (closing && !present && notified.current !== anchor) {
      notified.current = anchor;
      onClose();
    }
  }, [anchor, closing, onClose, present]);

  if (!present) return null;

  const node = (
    <>
      {!closing && <div className="context-menu-backdrop" onClick={dismiss} />}
      <div
        ref={menuRef}
        className={['context-menu', refract && 'glass-lens-menu', className].filter(Boolean).join(' ')}
        role="menu"
        data-menu-trigger={trigger ? '' : undefined}
        aria-label={label}
        onKeyDown={event => {
          const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'));
          const index = buttons.indexOf(event.target as HTMLButtonElement);
          const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1
            : event.key === 'ArrowDown' ? (index + 1) % buttons.length
              : event.key === 'ArrowUp' ? (index - 1 + buttons.length) % buttons.length : -1;
          if (next >= 0) { event.preventDefault(); buttons[next]?.focus(); }
        }}
        style={{
          left: pos?.x ?? -9999,
          top: pos?.y ?? -9999,
          '--context-menu-height': pos ? `${pos.maxHeight}px` : undefined,
          visibility: positioned ? 'visible' : 'hidden',
          backdropFilter: refract ? undefined : 'none',
        } as React.CSSProperties}
      >
        {refract && <GlassRefraction strength={1.1} animatedStrength />}
        <div className="glass-menu-ink">
          {items.map((item, index) => (
            item.divider ? (
              <div key={index} className="context-menu-divider" role="separator" />
            ) : (
              <button
                type="button"
                key={index}
                role="menuitem"
                className={`context-menu-item ${item.disabled ? 'context-menu-item-disabled' : ''} ${item.danger ? 'context-menu-item-danger' : ''}`}
                onClick={() => {
                  if (!item.disabled) {
                    item.onClick();
                    dismiss();
                  }
                }}
                disabled={item.disabled}
              >
                {item.icon && <Icon name={item.icon} size={16} />}
                <span>{item.label}</span>
              </button>
            )
          ))}
        </div>
      </div>
    </>
  );

  const body = portalTarget ?? trigger?.ownerDocument.body ?? host.document?.body;
  return body ? createPortal(node, body) : node;
};
