import React, { useEffect, useId, useRef, useState } from 'react';
import type { SeedCallAction, SeedCallState } from '../../shared/seed-calls';
import { useTranslation } from '../utils/i18nContext';
import { Button } from './Button';

export function SeedCallControls({ id, mode }: { id: string; mode: 'request' | 'offer' }) {
  const { t, language } = useTranslation();
  const labelId = useId();
  const roomLabelId = useId();
  const [state, setState] = useState<SeedCallState>();
  const [selected, setSelected] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const operation = useRef({ running: false, generation: 0 }).current;

  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    async function refresh() {
      const current = operation.generation;
      try {
        const next = await window.api.seedCalls.state(id);
        if (active && current === operation.generation && !operation.running) setState(next);
      } catch {
        if (active && current === operation.generation && !operation.running) setState(undefined);
      } finally {
        if (active) timer = setTimeout(() => { void refresh(); }, 5000);
      }
    }
    void refresh();
    return () => { active = false; operation.generation++; clearTimeout(timer); };
  }, [id, operation]);

  if (!state) return null;
  if (mode === 'request' && !state.canRequest && !state.request) return null;
  if (mode === 'offer' && !state.canOffer && !state.roomId) return null;

  const roomId = state.rooms.find(room => room.id === selected)?.id ?? state.rooms[0]?.id ?? '';
  const request = mode === 'request' ? state.request : undefined;
  const enabled = mode === 'offer' ? state.roomId : undefined;
  const activeRoom = request?.roomId ?? enabled;
  const activeName = state.rooms.find(room => room.id === activeRoom)?.name;
  const needsRoom = !activeRoom;

  async function act(kind: SeedCallAction, target: string) {
    if (operation.running) return;
    operation.running = true;
    const current = ++operation.generation;
    setBusy(true);
    setError('');
    try {
      const failure = await window.api.seedCalls.act(id, target, kind);
      if (current !== operation.generation) return;
      if (failure) setError(t(`seedCalls.error.${failure}`));
      const next = await window.api.seedCalls.state(id);
      if (current === operation.generation) setState(next);
    } catch {
      if (current === operation.generation) setError(t('seedCalls.error.generic'));
    } finally {
      operation.running = false;
      if (current === operation.generation) setBusy(false);
    }
  }

  const expiry = request && new Date(request.expiresAt).toLocaleString(language, {
    day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit',
  });
  return (
    <section className="tcm-seed-call" aria-labelledby={labelId}>
      <div className="tcm-field-info">
        <h3 className="tcm-field-label" id={labelId}>{t(mode === 'request' ? 'seedCalls.requestTitle' : 'seedCalls.offerTitle')}</h3>
        <p className="tcm-field-desc">{t(mode === 'request' ? 'seedCalls.requestHelp' : 'seedCalls.offerHelp')}</p>
        {activeRoom && <p className="tcm-seed-call-status" role="status">
          {t(request
            ? request.cancelled ? 'seedCalls.cancelling' : !request.published ? 'seedCalls.pending' : request.ready ? 'seedCalls.ready' : 'seedCalls.waiting'
            : state.seeding ? 'seedCalls.seeding' : 'seedCalls.enabled')}
          {activeName && <> · <span>{activeName}</span></>}
          {expiry && <span className="tcm-field-desc">{t('seedCalls.expires').replace('{date}', expiry)}</span>}
        </p>}
      </div>
      {needsRoom && !roomId && <p className="tcm-field-desc">{t('seedCalls.noRoom')}</p>}
      {(!needsRoom || roomId) && <div className="tcm-seed-call-actions">
        {needsRoom && <label className="tcm-seed-call-room" htmlFor={roomLabelId}>
          <span>{t('seedCalls.room')}</span>
          <select id={roomLabelId} value={roomId} disabled={busy} onChange={event => setSelected(event.target.value)}>
            {state.rooms.map(room => <option key={room.id} value={room.id}>{room.name}</option>)}
          </select>
        </label>}
        {request && !request.cancelled ? (
          <Button size="sm" variant="secondary" loading={busy} onClick={() => void act('cancel', request.roomId)}>{t('seedCalls.cancel')}</Button>
        ) : request ? null : enabled ? (
          <Button size="sm" variant="secondary" loading={busy} onClick={() => void act('disable', enabled)}>{t('seedCalls.disable')}</Button>
        ) : (
          <Button size="sm" variant="secondary" loading={busy} onClick={() => void act(mode === 'request' ? 'request' : 'enable', roomId)}>
            {t(mode === 'request' ? 'seedCalls.request' : 'seedCalls.enable')}
          </Button>
        )}
      </div>}
      {error && <p className="tcm-error" role="alert">{error}</p>}
    </section>
  );
}
