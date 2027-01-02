import { useLayoutEffect, useRef, type KeyboardEvent } from 'react';
import { Icon, type IconName } from '../../components/Icon';
import { LensSelection } from '../../components/LensSelection';
import { useTranslation } from '../../utils/i18nContext';
import './RoomContentTabs.css';

type ContentTab<Id extends string> = {
  id: Id;
  label: string;
  icon: IconName;
  iconOnly?: boolean;
  badge?: number;
  panelId?: string;
  onClose?: () => void;
};

export function roomContentTabId(prefix: string, id: string) {
  return `${prefix}-tab-${encodeURIComponent(id)}`;
}

export function RoomContentTabs<Id extends string>({
  id, label, tabs, active, onSelect, wrap = false, className = '', itemClassName = '',
}: {
  id: string;
  label: string;
  tabs: readonly ContentTab<Id>[];
  active: Id | null;
  onSelect: (id: Id) => void;
  wrap?: boolean;
  className?: string;
  itemClassName?: string;
}) {
  const { t } = useTranslation();
  const list = useRef<HTMLDivElement>(null);
  const activeItem = useRef<HTMLDivElement>(null);
  const focusable = tabs.some(tab => tab.id === active) ? active : tabs[0]?.id;

  useLayoutEffect(() => {
    const strip = list.current;
    const item = activeItem.current;
    if (wrap || !strip || !item) return;
    const reveal = () => {
      if (strip.scrollWidth <= strip.clientWidth) return;
      const viewport = strip.getBoundingClientRect();
      const target = item.getBoundingClientRect();
      const start = target.left - viewport.left - 6;
      const end = target.right - viewport.left - strip.clientWidth + 6;
      if (start < 0) strip.scrollLeft += start;
      else if (end > 0) strip.scrollLeft += end;
    };
    reveal();
    const Observer = strip.ownerDocument.defaultView?.ResizeObserver;
    if (!Observer) return;
    const observer = new Observer(reveal);
    observer.observe(strip);
    return () => observer.disconnect();
  }, [active, wrap]);

  const navigate = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key) || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]'));
    const current = buttons.findIndex(button => button === event.target);
    if (current < 0) return;

    const direction = event.key === 'ArrowLeft' ? -1 : 1;
    const next = event.key === 'Home' ? 0
      : event.key === 'End' ? buttons.length - 1
      : (current + direction + buttons.length) % buttons.length;
    event.preventDefault();
    buttons[next].focus({ preventScroll: true });
    buttons[next].click();
  };

  return (
    <div ref={list} className={`room-content-tabs ${className}`} data-layout={wrap ? 'wrap' : 'scroll'}
      role="tablist" aria-label={label} onKeyDown={navigate}>
      {tabs.map(tab => (
        <div key={tab.id} ref={tab.id === active ? activeItem : undefined} role="presentation"
          className={`room-content-tab ${itemClassName}`} data-active={tab.id === active}>
          <button type="button" className="room-content-tab-select" role="tab" id={roomContentTabId(id, tab.id)}
            aria-selected={tab.id === active} aria-controls={tab.panelId} aria-label={tab.iconOnly ? tab.label : undefined}
            tabIndex={tab.id === focusable ? 0 : -1} title={tab.label} onClick={() => onSelect(tab.id)}>
            <Icon name={tab.icon} size={15} />
            {!tab.iconOnly && <span className="room-content-tab-label">{tab.label}</span>}
            {!!tab.badge && <span className="room-content-tab-badge" aria-hidden="true">{tab.badge}</span>}
          </button>
          {tab.onClose && <button type="button" className="room-content-tab-close"
            aria-label={`${t('common.close')} ${tab.label}`} onClick={tab.onClose}><Icon name="x" size={14} /></button>}
        </div>
      ))}
      {tabs.length > 1 && <LensSelection value={active} tabOrder={JSON.stringify(tabs.map(tab => tab.id))} />}
    </div>
  );
}
