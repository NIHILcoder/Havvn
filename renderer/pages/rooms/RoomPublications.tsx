import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { PICK_ROOM_PUBLICATION, type RoomPublication, type RoomPublicationOpenRequest } from '../../../shared/room-publications';
import { Button } from '../../components/Button';
import { Icon } from '../../components/Icon';
import { Modal } from '../../components/Modal';
import { formatBytes } from '../../utils/format-helpers';
import { portalTargetFor, useHostWindow } from '../../utils/hostWindow';
import { useTranslation } from '../../utils/i18nContext';
import { useVisibleWork } from '../../utils/visible-work';
import './RoomPublications.css';

const statusLabels = {
  protected: 'rooms.publications.protected',
  available: 'rooms.publications.available',
  unavailable: 'rooms.publications.unavailable',
} as const;

export function RoomPublications({ roomId, openRequest, onOpenHandled }: {
  roomId: string;
  openRequest?: RoomPublicationOpenRequest;
  onOpenHandled?: (requestId: number) => void;
}) {
  const { t } = useTranslation();
  const host = useHostWindow();
  const visible = useVisibleWork();
  const anchor = useRef<HTMLSpanElement>(null);
  const targetRow = useRef<HTMLLIElement>(null);
  const opened = useRef(0);
  const dialogOpen = useRef(false);
  const api = window.api?.rooms?.publications;
  const [open, setOpen] = useState(false);
  const [target, setTarget] = useState<RoomPublication>();
  const [items, setItems] = useState<RoomPublication[] | null>(null);
  const [offline, setOffline] = useState(false);
  const [busy, setBusy] = useState<string>();
  const [feedback, setFeedback] = useState<{ failed: boolean; action: 'publish' | 'save' }>();
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    if (!api || (!visible && !open)) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    async function refresh() {
      try {
        const current = await api.list(roomId);
        if (!active) return;
        setItems(current);
        setOffline(false);
        if (!current) return;
      } catch {
        if (!active) return;
        setOffline(true);
      }
      timer = setTimeout(refresh, 3000);
    }
    void refresh();
    return () => { active = false; clearTimeout(timer); };
  }, [api, roomId, revision, visible, open]);

  useEffect(() => {
    if (!openRequest || openRequest.roomId !== roomId || !visible || opened.current === openRequest.requestId) return;
    opened.current = openRequest.requestId;
    setTarget(openRequest.publication);
    setItems(current => current && [...current.filter(item => item.id !== openRequest.publication.id), openRequest.publication]);
    setFeedback(undefined);
    setOpen(true);
    setRevision(value => value + 1);
    onOpenHandled?.(openRequest.requestId);
  }, [openRequest, roomId, visible, onOpenHandled]);

  useEffect(() => {
    if (open && target) targetRow.current?.querySelector<HTMLButtonElement>('[data-autofocus]:not(:disabled)')?.focus({ preventScroll: true });
  }, [open, target]);

  async function act(key: string, operation: () => Promise<boolean>, action: 'publish' | 'save') {
    if (dialogOpen.current) return;
    dialogOpen.current = true;
    setBusy(key);
    setFeedback(undefined);
    try { if (await operation()) setFeedback({ failed: false, action }); }
    catch { setFeedback({ failed: true, action }); }
    finally {
      dialogOpen.current = false;
      setBusy(undefined);
      setRevision(value => value + 1);
    }
  }

  if (!api || (!items && !offline && !target)) return null;
  const title = t('rooms.publications.title');
  const count = items?.length ?? 0;
  const hint = offline ? t('rooms.publications.offline') : undefined;
  const selected = target && (items ? items.find(item => item.id === target.id) : target);
  const shown = target ? (selected ? [selected] : []) : items ?? [];

  return <span className="room-publications-entry" ref={anchor}>
    <Button type="button" size="sm" variant="ghost" className="room-publications-trigger"
      icon={<Icon name="share-2" size={14} />} aria-haspopup="dialog" aria-expanded={open}
      aria-label={hint ? `${title}. ${hint}` : undefined} title={hint}
      onClick={event => { event.currentTarget.focus(); setOpen(true); }}>
      {title}
      {count > 0 && <span className="room-publications-count">{count}</span>}
      {offline && <Icon name="alert-circle" size={13} />}
    </Button>
    {open && createPortal(<Modal className="room-publications" title={title} size="md"
      onClose={() => { setOpen(false); setTarget(undefined); }} footer={target ? (
        <Button type="button" size="sm" variant="secondary" onClick={() => { setTarget(undefined); setFeedback(undefined); }}>
          {t('rooms.publications.all')}
        </Button>
      ) : <>
        <Button type="button" size="sm" variant="secondary" disabled={!!busy}
          onClick={() => window.dispatchEvent(new Event(PICK_ROOM_PUBLICATION))}>{t('rooms.publications.openFile')}</Button>
        <Button type="button" size="sm" variant="primary" icon={<Icon name="upload" size={14} />}
          disabled={offline || !!busy} loading={busy === 'publish'}
          onClick={() => void act('publish', () => api.publish(roomId), 'publish')}>
          {t(busy === 'publish' ? 'rooms.publications.publishing' : 'rooms.publications.publish')}
        </Button>
      </>}>
      {offline && <p className="room-publications-feedback" role="status">{t('rooms.publications.offline')}</p>}
      {!offline && !shown.length && <p className="room-publications-empty">
        {t(target ? 'rooms.publications.openError.missing' : 'rooms.publications.empty')}
      </p>}
      {!!shown.length && <ul className="room-publications-list">
        {shown.map(item => (
          <li className="room-publications-row" key={item.id} data-room-publication-id={item.id} ref={target ? targetRow : undefined}>
            <div className="room-publications-details">
              <span className="room-publications-name" title={item.name}>{item.name}</span>
              <span className="room-publications-meta">
                <span>{formatBytes(item.size)}</span>
                {!offline && <span data-state={item.status}>{t(statusLabels[item.status])}</span>}
              </span>
            </div>
            <div className="room-publications-actions">
              <Button type="button" size="sm" variant={target ? 'primary' : 'ghost'} loading={busy === `${item.id}:file`}
                disabled={offline || !!busy || item.status === 'unavailable'} icon={<Icon name="download" size={14} />}
                data-autofocus={target ? true : undefined}
                aria-label={`${t('rooms.publications.download')} ${item.name}`}
                onClick={() => void act(`${item.id}:file`, () => api.save(roomId, item.id, 'file'), 'save')}>
                {t('rooms.publications.download')}
              </Button>
              <Button type="button" size="sm" variant="ghost" loading={busy === `${item.id}:manifest`} disabled={offline || !!busy}
                aria-label={`${t('rooms.publications.manifest')} ${item.name}`}
                onClick={() => void act(`${item.id}:manifest`, () => api.save(roomId, item.id, 'manifest'), 'save')}>
                {t('rooms.publications.manifest')}
              </Button>
            </div>
          </li>
        ))}
      </ul>}
      {feedback && <p className="room-publications-feedback" data-error={feedback.failed} role={feedback.failed ? 'alert' : 'status'}>
        {feedback.action === 'publish'
          ? t(feedback.failed ? 'rooms.publications.publishError' : 'rooms.publications.published')
          : t(feedback.failed ? 'rooms.publications.saveError' : 'rooms.publications.saved')}
      </p>}
    </Modal>, portalTargetFor(anchor.current, host))}
  </span>;
}
