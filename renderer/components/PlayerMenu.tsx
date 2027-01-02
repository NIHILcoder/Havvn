import React, { useEffect, useRef } from 'react';
import { GlassRefraction } from './GlassRefraction';
import { useLensMenuReveal } from '../utils/useLensMenuReveal';
import { useButtonMenuPosition } from '../utils/buttonMenuPosition';
import { revealListOption } from '../utils/lensMenuHighlight';

interface PlayerMenuProps {
  label: string;
  trigger: React.ReactNode;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  kind: 'tracks' | 'playlist' | 'rate' | 'room-subtitles';
  active?: boolean;
  children: React.ReactNode;
}

/** Keep the menu in the player's document, including pop-outs and fullscreen. */
export function PlayerMenu({ label, trigger, open, onOpenChange, kind, active, children }: PlayerMenuProps) {
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const rate = kind === 'rate';
  const room = kind === 'room-subtitles';
  useButtonMenuPosition(panel, button, open, {
    popover: true, preferAbove: rate, align: rate ? 'center' : 'end',
    within: rate ? '.player-stage, .room-player-cinema' : undefined,
    aboveBoundary: rate ? '.pc-bar' : undefined,
    contentKey: React.Children.count(children),
  });
  const present = useLensMenuReveal(panel, button, open);
  const buttonClass = room ? 'room-player-sync room-sub-btn' : rate ? 'pc-btn pc-rate' : 'player-cast-btn';
  const panelClass = room ? 'room-sub-pop' : rate ? 'pc-menu' : 'player-sub-panel';
  const id = React.useId();
  const change = useRef(onOpenChange);
  change.current = onOpenChange;

  useEffect(() => {
    const menu = panel.current;
    const anchor = button.current;
    if (!open || !menu || !anchor) return;
    const doc = menu.ownerDocument;
    const items = () => Array.from(menu.querySelectorAll<HTMLButtonElement>('button:enabled'));
    const list = menu.querySelector<HTMLElement>('.glass-menu-ink');
    const focusOption = (option: HTMLButtonElement) => {
      option.focus({ preventScroll: true });
      revealListOption(list?.clientHeight ? list : menu, option);
    };
    const initial = menu.querySelector<HTMLButtonElement>('button.active:enabled') || items()[0];
    if (initial) focusOption(initial);
    const outside = (event: Event) => {
      if (!event.composedPath().includes(menu) && !event.composedPath().includes(anchor)) change.current(false);
    };
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        change.current(false);
        anchor.focus({ preventScroll: true });
        return;
      }
      if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
      const options = items();
      if (!options.length) return;
      event.preventDefault();
      event.stopPropagation();
      const at = options.findIndex(item => item === doc.activeElement);
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? options.length - 1 :
        (at + (event.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length;
      focusOption(options[next]);
    };
    doc.addEventListener('keydown', key, true);
    doc.addEventListener('pointerdown', outside, true);
    doc.addEventListener('focusin', outside);
    return () => {
      doc.removeEventListener('keydown', key, true);
      doc.removeEventListener('pointerdown', outside, true);
      doc.removeEventListener('focusin', outside);
    };
  }, [open]);

  return <div className={room ? 'room-sub-wrap' : rate ? 'pc-rate-wrap' : 'player-sub-wrap player-track-menu'}>
    <button ref={button} type="button" className={buttonClass + (open || active ? (room ? ' on' : ' active') : '')}
      aria-expanded={open} aria-controls={present ? id : undefined} title={label} aria-label={label}
      onClick={() => onOpenChange(!open)}>{trigger}</button>
    {present && <div ref={panel} id={id} role="group" aria-label={label} data-button-menu={kind}
      className={'glass-lens-menu ' + panelClass + (kind === 'playlist' ? ' player-playlist' : '')}>
      <GlassRefraction strength={1.1} animatedStrength />
      <div className="glass-menu-ink">
        {!rate && <div className="player-menu-title">{label}</div>}
        {children}
      </div>
    </div>}
  </div>;
}
