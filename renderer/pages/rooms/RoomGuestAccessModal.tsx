import React, { useEffect, useId, useState } from 'react';
import type { RoomGuestGrant, RoomGuestPermissions } from '../../../shared/room-guest-access';
import { Button, Modal } from '../../components';
import { DirectShareModal } from '../../components/DirectShareModal';
import { SelectionCheckbox } from '../../components/SelectionCheckbox';
import { useTranslation } from '../../utils/i18nContext';
import { useClipboardCopy } from '../../utils/useClipboardCopy';
import './RoomGuestAccessModal.css';

const readOnly: RoomGuestPermissions = { download: false, chat: false };
type GuestAccessError = 'rooms.guestAccess.unavailable' | 'rooms.guestAccess.directRequired' | 'common.copyFailed';

export function RoomGuestAccessModal({ roomId, onClose }: { roomId: string; onClose(): void }) {
  const { t, language } = useTranslation();
  const [grants, setGrants] = useState<RoomGuestGrant[]>();
  const [label, setLabel] = useState('');
  const [flags, setFlags] = useState(readOnly);
  const [issued, setIssued] = useState<{ grant: RoomGuestGrant; url: string }>();
  const [setup, setSetup] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<GuestAccessError>();
  const [showSetup, setShowSetup] = useState(false);
  const labelId = useId();
  const clipboard = useClipboardCopy(issued?.url ?? '', { onError: () => setError('common.copyFailed') });

  useEffect(() => {
    let active = true;
    void window.api.roomGuest.list(roomId).then(items => { if (active) setGrants(items); })
      .catch(() => { if (active) setError('rooms.guestAccess.unavailable'); });
    return () => { active = false; };
  }, [roomId]);

  async function run(action: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError(undefined);
    setShowSetup(false);
    try { await action(); }
    catch (err) {
      if (/\b(DIRECT_ACCESS|ROOM_GUEST_DIRECT)\b/.test(String(err))) {
        setShowSetup(true);
        setError('rooms.guestAccess.directRequired');
      } else {
        setError('rooms.guestAccess.unavailable');
        try { setGrants(await window.api.roomGuest.list(roomId)); }
        catch { setGrants(undefined); setIssued(undefined); }
      }
    } finally { setBusy(false); }
  }

  function create(event: React.FormEvent) {
    event.preventDefault();
    if (!label.trim()) return;
    void run(async () => {
      const next = await window.api.roomGuest.create(roomId, label, flags);
      setIssued(next);
      setGrants(items => [...(items ?? []), next.grant]);
      setLabel('');
      setFlags(readOnly);
    });
  }

  function options(value: RoomGuestPermissions, onChange: (value: RoomGuestPermissions) => void) {
    return <div className="room-guest-permissions">
      <label className="direct-check"><SelectionCheckbox disabled={busy} checked={value.download}
        onChange={event => onChange({ download: event.target.checked, chat: value.chat })} /><span>{t('rooms.guestAccess.download')}</span></label>
      <label className="direct-check"><SelectionCheckbox disabled={busy} checked={value.chat}
        onChange={event => onChange({ chat: event.target.checked, download: value.download })} /><span>{t('rooms.guestAccess.chat')}</span></label>
    </div>;
  }

  return <>
    <Modal title={t('rooms.guestAccess.title')} icon="shield" onClose={onClose} busy={busy}
      footer={<Button variant="secondary" onClick={onClose} disabled={busy}>{t('common.done')}</Button>}>
      <div className="room-guest-access">
        <p className="direct-hint">{t('rooms.guestAccess.summary')}</p>
        <form className="room-guest-form" onSubmit={create}>
          <label htmlFor={labelId}>{t('rooms.guestAccess.label')}</label>
          <div className="share-link-row">
            <input id={labelId} data-autofocus className="share-link-input" value={label} maxLength={40} disabled={busy}
              onChange={event => setLabel(event.target.value)} />
            <Button type="submit" variant="primary" disabled={busy || !grants || !label.trim()}>{t('rooms.guestAccess.create')}</Button>
          </div>
          {options(flags, setFlags)}
        </form>
        {error && <p role="alert" className="share-action-error">{t(error)}</p>}
        {showSetup && <div><Button variant="secondary" onClick={() => setSetup(true)}>{t('rooms.guestAccess.setup')}</Button></div>}
        {issued && <div className="room-guest-form room-guest-issued">
          <span>{t('rooms.guestAccess.linkReady')}</span>
          <div className="share-link-row">
            <input aria-label={t('rooms.guestAccess.linkReady')} className="share-link-input" value={issued.url} readOnly
              onFocus={event => event.target.select()} />
            <Button variant="primary" onClick={clipboard.copy} disabled={clipboard.copying}>{t(clipboard.copied ? 'share.copied' : 'share.copy')}</Button>
          </div>
          <p className="direct-hint">{t('rooms.guestAccess.linkHint')}</p>
        </div>}
        {!!grants?.length && <section className="room-guest-list" aria-label={t('rooms.guestAccess.active')}>
          <h3>{t('rooms.guestAccess.active')}</h3>
          {grants.map(grant => <div className="room-guest-grant" key={grant.id}>
            <div className="room-guest-grant-head">
              <div>
                <strong>{grant.label}</strong>
                <p className="direct-hint">{t('rooms.guestAccess.expires').replace('{time}', new Intl.DateTimeFormat(language, {
                  dateStyle: 'short', timeStyle: 'short',
                }).format(grant.expiresAt))}</p>
              </div>
              <Button size="sm" variant="danger" disabled={busy} onClick={() => void run(async () => {
                await window.api.roomGuest.revoke(roomId, grant.id);
                setGrants(items => items?.filter(item => item.id !== grant.id));
                setIssued(current => current?.grant.id === grant.id ? undefined : current);
              })}>{t('rooms.guestAccess.revoke')}</Button>
            </div>
            {options(grant, next => void run(async () => {
              const updated = await window.api.roomGuest.update(roomId, grant.id, next);
              setGrants(items => items?.map(item => item.id === grant.id ? updated : item));
            }))}
          </div>)}
        </section>}
      </div>
    </Modal>
    {setup && <DirectShareModal accessOnly directHostOnly onClose={() => setSetup(false)} onReady={() => {
      setSetup(false); setError(undefined); setShowSetup(false);
    }} />}
  </>;
}
