/**
 * Dropdown Menu Component
 *
 * Trigger + anchored list of items with the shared open/close behavior:
 * closes on item select, on Escape, and on clicks outside the wrapper.
 * Visuals stay with the caller — menuClassName/itemClassName pick the skin,
 * so each call site keeps its existing look.
 *
 * HOST WINDOW: every DOM reach here (portal target, viewport clamp, dismiss
 * listeners) goes through the trigger's OWN document/window, not the module-scope
 * globals — a call site can live in a detached panel window, where the main
 * window's body is the wrong container and its innerWidth is the wrong box to
 * clamp against. `resolveHostWindow` falls back to the context, whose default IS
 * the real globals, so in the main window every one of these resolves to
 * `document` / `window` exactly as before.
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { GlassRefraction } from './GlassRefraction';
import { useAnchoredOverlayDismiss } from '../utils/useAnchoredOverlayDismiss';
import { useLensMenuReveal } from '../utils/useLensMenuReveal';
import { useButtonMenuPosition } from '../utils/buttonMenuPosition';
import { useHostWindow, resolveHostWindow, portalTargetFor } from '../utils/hostWindow';

export interface DropdownMenuItem {
  key: string;
  label: React.ReactNode;
  icon?: React.ReactNode;
  /** Destructive action — appends the shared `.danger` item skin. */
  danger?: boolean;
  disabled?: boolean;
  /** Selected state for a mutually exclusive choice in the menu. */
  checked?: boolean;
  onSelect: () => void;
}

interface DropdownMenuProps {
  /** Renders the trigger; wire `toggle` to its onClick. */
  renderTrigger: (ctx: { open: boolean; toggle: () => void }) => React.ReactNode;
  items: DropdownMenuItem[];
  /** Full class list for the menu element (replaces the default, not appended). */
  menuClassName?: string;
  /** Class for item buttons; pass '' for unstyled buttons skinned by the menu class. */
  itemClassName?: string;
  /**
   * Render the menu into the OWNING document's body with fixed positioning
   * instead of as an absolutely-positioned child. Needed when an ancestor clips
   * overflow (e.g. a scroll area or a container-query subtree) — otherwise the
   * menu is cut off. Load-bearing, not cosmetic: dropping it inside a
   * container-typed panel traps the fixed menu in the panel's box.
   */
  portal?: boolean;
}

export const DropdownMenu: React.FC<DropdownMenuProps> = ({
  renderTrigger,
  items,
  menuClassName = 'dropdown-menu',
  itemClassName = 'dropdown-item',
  portal = false,
}) => {
  const [open, setOpen] = useState(false);
  const wrapperRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const host = useHostWindow();

  const close = useCallback(() => setOpen(false), []);
  useAnchoredOverlayDismiss(wrapperRef.current, menuRef, open, close);

  const toggle = useCallback(() => setOpen((o) => !o), []);
  useEffect(() => {
    if (!open) return;
    const doc = resolveHostWindow(wrapperRef.current, host).document;
    const previous = doc.activeElement as HTMLElement | null;
    const menu = menuRef.current;
    menu?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus({ preventScroll: true });
    return () => { if (previous?.isConnected && (!doc.activeElement || doc.activeElement === doc.body || menu?.contains(doc.activeElement))) previous.focus({ preventScroll: true }); };
  }, [open, host]);

  useButtonMenuPosition(menuRef, wrapperRef, open && portal, { contentKey: items.length });
  const menuPresent = useLensMenuReveal(menuRef, wrapperRef, open);

  useEffect(() => {
    if (!open) return;
    const doc = resolveHostWindow(wrapperRef.current, host).document;
    const onMouseDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (wrapperRef.current && !wrapperRef.current.contains(t) && menuRef.current && !menuRef.current.contains(t)) {
        setOpen(false);
      }
    };
    // Listens on the trigger's own document so stopPropagation keeps Escape from
    // also reaching window-level handlers (Modal close, page hotkeys) while the
    // menu is open — that shielding only holds within ONE window, which is why
    // the binding follows the trigger rather than staying on the main document.
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setOpen(false);
      }
    };
    doc.addEventListener('mousedown', onMouseDown);
    doc.addEventListener('keydown', onKeyDown);
    return () => {
      doc.removeEventListener('mousedown', onMouseDown);
      doc.removeEventListener('keydown', onKeyDown);
    };
  }, [open, host]);

  const menu = menuPresent ? (
    <div
      ref={menuRef}
      className={`${menuClassName} glass-lens-menu`}
      data-glass-portal={portal ? '' : undefined}
      role="menu"
      data-dialog-owner={wrapperRef.current?.closest<HTMLElement>('[data-modal-focus-owner]')?.dataset.modalFocusOwner}
      onKeyDown={event => {
        if (event.key === 'Tab') { event.preventDefault(); setOpen(false); wrapperRef.current?.querySelector<HTMLButtonElement>('button')?.focus({ preventScroll: true }); return; }
        const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'));
        if (!buttons.length) return;
        const index = buttons.indexOf(event.target as HTMLButtonElement);
        const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : event.key === 'ArrowDown' ? (index + 1) % buttons.length : event.key === 'ArrowUp' ? (index - 1 + buttons.length) % buttons.length : -1;
        if (next >= 0) { event.preventDefault(); buttons[next]?.focus(); }
      }}
      data-button-menu={portal ? 'dropdown' : undefined}
    >
      <GlassRefraction strength={1.1} animatedStrength />
      <div className="glass-menu-ink">
        {items.map((item) => (
          <button
            key={item.key}
            type="button"
            className={`${itemClassName}${item.danger ? ' danger' : ''}`.trim() || undefined}
            role={item.checked === undefined ? 'menuitem' : 'menuitemradio'}
            aria-checked={item.checked}
            disabled={item.disabled}
            onClick={() => {
              setOpen(false);
              item.onSelect();
            }}
          >
            {item.icon}
            <span>{item.label}</span>
          </button>
        ))}
      </div>
    </div>
  ) : null;

  return (
    <div className="dropdown-wrapper" ref={wrapperRef}>
      {renderTrigger({ open, toggle })}
      {/*
        The wrapper ref is populated by the time a menu can exist (the first
        render is always closed), so it — not the context — decides which body
        receives the portal. An element always beats the context: a trigger can
        itself be portalled into a window its provider knows nothing about.
        Resolved inside the `menu &&` short-circuit so a closed menu never
        dereferences a body (which is `undefined` under the DOM-less test
        renderer, and the WRONG body if it were captured before mount).
      */}
      {portal ? (menu && createPortal(menu, portalTargetFor(wrapperRef.current, host))) : menu}
    </div>
  );
};
