import React, { useEffect, useRef, useState } from 'react';
import { PICK_ROOM_PUBLICATION } from '../../shared/room-publications';
import type { PublicShare } from '../../shared/public-shares';
import { Button } from '../components/Button';
import { DropdownMenu, type DropdownMenuItem } from '../components/DropdownMenu';
import { Icon } from '../components/Icon';
import { formatBytes } from '../utils/format-helpers';
import { useTranslation } from '../utils/i18nContext';
import { useHostToast } from '../utils/hostToast';
import './PublicSharesPanel.css';

const api = () => window.api.publicShares;

function ShareActions({ items, busy }: { items: DropdownMenuItem[]; busy: boolean }) {
  const { t } = useTranslation();
  return <DropdownMenu portal items={items} renderTrigger={({ open, toggle }) => (
    <Button type="button" size="sm" variant="ghost" iconOnly
      icon={<Icon name="more-horizontal" size={16} />} disabled={busy}
      aria-haspopup="menu" aria-expanded={open} aria-label={t('publicShares.actions')}
      title={t('publicShares.actions')} onClick={toggle} />
  )} />;
}

function Availability({ share, busy, onDownload, onExport, actions }: {
  share: PublicShare;
  busy: string | null;
  onDownload(): void;
  onExport(): void;
  actions: DropdownMenuItem[];
}) {
  const { t, language } = useTranslation();
  const [health, setHealth] = useState(share.health);
  const [checking, setChecking] = useState(true);
  const refresh = useRef<() => void>(() => {});

  useEffect(() => {
    let active = true;
    let pending = false;
    refresh.current = () => {
      if (pending || document.hidden) return;
      pending = true;
      setChecking(true);
      void api().refresh(share.id).then(result => {
        if (active) setHealth(result.health);
      }).catch(() => {
        if (active) setHealth({ status: 'unknown', availableBytes: 0, responding: 0, total: 0 });
      }).finally(() => {
        pending = false;
        if (active) setChecking(false);
      });
    };
    refresh.current();
    const timer = window.setInterval(() => refresh.current(), 15_000);
    document.addEventListener('visibilitychange', refresh.current);
    const listener = refresh.current;
    return () => {
      active = false;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', listener);
    };
  }, [share.id]);

  const available = health.status === 'protected' || health.status === 'available';
  const percentage = share.size ? Math.floor(1000 * health.availableBytes / share.size) / 10 : 0;
  const status = checking && health.status === 'unknown'
    ? t('publicShares.checking')
    : t(`publicShares.status.${health.status}`).replace('{percent}', new Intl.NumberFormat(language).format(percentage));
  return (
    <div className="public-shares-item" data-public-share-id={share.id}>
      <div className="public-shares-details">
        <h2 className="public-shares-name" title={share.name}>{share.name}</h2>
        <div className="public-shares-meta">
          <span>{formatBytes(share.size)}</span>
          <span role="status" className="public-shares-status" data-state={health.status}>{status}</span>
        </div>
      </div>
      <div className="public-shares-actions">
        <Button type="button" size="sm" variant="primary" icon={<Icon name="download" size={15} />}
          disabled={!!busy || !available} loading={busy === 'download'} onClick={onDownload}>
          {t(busy === 'download' ? 'publicShares.downloading' : 'rooms.publications.download')}
        </Button>
        <ShareActions busy={!!busy} items={[
          { key: 'save', label: t('publicShares.saveManifest'), onSelect: onExport },
          { key: 'refresh', label: t('publicShares.refresh'), disabled: checking, onSelect: () => refresh.current() },
          ...actions,
        ]} />
      </div>
    </div>
  );
}

export function PublicSharesPanel({ share, onShare, onClose }: {
  share: PublicShare | null;
  onShare(share: PublicShare): void;
  onClose(): void;
}) {
  const { t } = useTranslation();
  const toast = useHostToast();
  const [capabilities, setCapabilities] = useState<{ enabled: boolean; canPublish: boolean }>();
  const [busy, setBusy] = useState<'publish' | 'download' | 'export' | null>(null);

  useEffect(() => {
    let active = true;
    void api()?.capabilities().then(value => { if (active) setCapabilities(value); })
      .catch(() => { if (active) setCapabilities({ enabled: false, canPublish: false }); });
    return () => { active = false; };
  }, []);

  async function act(action: 'publish' | 'download' | 'export') {
    if (busy) return;
    setBusy(action);
    try {
      if (action === 'publish') {
        const result = await api().publish();
        if (result) {
          onShare(result.share);
          if (result.saved) toast.success(t('publicShares.published'));
          else toast.error(t('publicShares.manifestNotSaved'));
        }
      } else if (share && await api()[action](share.id)) {
        toast.success(t('rooms.publications.saved'));
      }
    } catch { toast.error(t(action === 'publish' ? 'publicShares.publishError' : 'publicShares.saveError')); }
    finally { setBusy(null); }
  }

  const open = { key: 'open', label: t('publicShares.open'), onSelect: () => window.dispatchEvent(new Event(PICK_ROOM_PUBLICATION)) };
  const close = { key: 'close', label: t('publicShares.close'), onSelect: onClose };

  return (
    <section className="public-shares-panel" aria-label={t(share ? 'publicShares.publicShare' : 'publicShares.title')}>
      {share ? (
        <Availability key={share.id} share={share} busy={busy} actions={[open, close]}
          onDownload={() => void act('download')} onExport={() => void act('export')} />
      ) : (
        <div className="public-shares-empty">
          {capabilities && <p>{t(capabilities.enabled
            ? capabilities.canPublish ? 'publicShares.publishHelp' : 'publicShares.openHelp'
            : 'rooms.publications.openError.publicDisabled')}</p>}
          <div className="public-shares-actions">
            {capabilities?.canPublish ? (
              <Button type="button" size="sm" variant="primary" loading={busy === 'publish'}
                icon={<Icon name="upload" size={15} />} onClick={() => void act('publish')}>
                {t(busy === 'publish' ? 'publicShares.publishing' : 'publicShares.publish')}
              </Button>
            ) : (
              <Button type="button" size="sm" variant="secondary" onClick={open.onSelect}>{open.label}</Button>
            )}
            <ShareActions busy={!!busy} items={capabilities?.canPublish ? [open, close] : [close]} />
          </div>
        </div>
      )}
    </section>
  );
}
