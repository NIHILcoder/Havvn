import React, { useId, useLayoutEffect, useRef } from 'react';
import './FieldPicker.css';

interface FieldPickerProps {
  trigger: React.ReactNode;
  label: string;
  className?: string;
  panelClassName?: string;
  id?: string;
  disabled?: boolean;
  onOpen?: () => void;
  onOpenChange?: (open: boolean) => void;
  children: (close: () => void) => React.ReactNode;
}

/** A styled top-layer popup that can leave a scrolling panel or detached dock. */
export function FieldPicker({ trigger, label, className, panelClassName, id, disabled, onOpen, onOpenChange, children }: FieldPickerProps) {
  const popupId = useId();
  const buttonRef = useRef<HTMLButtonElement>(null);
  const popupRef = useRef<HTMLDivElement>(null);
  const close = () => {
    const panel = popupRef.current;
    if (panel?.matches(':popover-open')) panel.hidePopover();
    buttonRef.current?.focus({ preventScroll: true });
  };

  useLayoutEffect(() => {
    const button = buttonRef.current;
    const panel = popupRef.current;
    const win = button?.ownerDocument.defaultView;
    if (!button || !panel || !win) return;
    const position = (event?: Event) => {
      if (!panel.matches(':popover-open')) return;
      const anchor = button.getBoundingClientRect();
      const scroller = event?.target as HTMLElement | undefined;
      const clip = scroller?.contains?.(button) ? scroller.getBoundingClientRect?.() : undefined;
      if (anchor.bottom <= (clip?.top ?? 0) || anchor.top >= (clip?.bottom ?? win.innerHeight)) {
        panel.hidePopover();
        return;
      }
      const margin = 12;
      const gap = 6;
      const below = win.innerHeight - anchor.bottom - margin - gap;
      const above = anchor.top - margin - gap;
      panel.style.maxHeight = `${Math.max(0, Math.max(above, below))}px`;
      const { width, height } = panel.getBoundingClientRect();
      const left = Math.min(anchor.left, win.innerWidth - width - margin);
      const top = below >= height || below >= above ? anchor.bottom + gap : anchor.top - height - gap;
      panel.style.left = `${Math.max(margin, left)}px`;
      panel.style.top = `${Math.max(margin, top)}px`;
    };
    const onToggle = () => {
      const open = panel.matches(':popover-open');
      if (open) {
        position();
        panel.dataset.positioned = '';
        panel.querySelector<HTMLElement>('[data-picker-focus]')?.focus({ preventScroll: true });
        win.addEventListener('resize', position);
        win.addEventListener('scroll', position, true);
      } else {
        delete panel.dataset.positioned;
        win.removeEventListener('resize', position);
        win.removeEventListener('scroll', position, true);
      }
      onOpenChange?.(panel.matches(':popover-open'));
    };
    panel.addEventListener('toggle', onToggle);
    return () => {
      panel.removeEventListener('toggle', onToggle);
      win.removeEventListener('resize', position);
      win.removeEventListener('scroll', position, true);
      if (panel.matches(':popover-open')) onOpenChange?.(false);
    };
  }, [onOpenChange]);

  return <>
    <button ref={buttonRef} type="button" id={id} className={className} aria-label={label} title={label} disabled={disabled}
      {...{ popovertarget: popupId }} onClick={() => { if (!popupRef.current?.matches(':popover-open')) onOpen?.(); }}>
      {trigger}
    </button>
    <div ref={popupRef} id={popupId} {...{ popover: 'auto' }} role="group" aria-label={label}
      className={`field-picker${panelClassName ? ` ${panelClassName}` : ''}`}
      onKeyDown={event => {
        if (event.key !== 'Escape') return;
        event.preventDefault();
        event.stopPropagation();
        close();
      }}>
      {children(close)}
    </div>
  </>;
}
