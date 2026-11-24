import React, { useEffect, useRef, useState } from 'react';
import { Button, Icon, useConfirm } from '../components';
import type { Download } from '../../shared/types';
import type { SeedRestoreMode, SeedRestoreResult } from '../../shared/seeding-library';
import { useTranslation } from '../utils/i18nContext';
import { formatBytes } from '../utils/format-helpers';
import type { useSeedingLibrary } from '../state/seeding-library';
import './SeedingLibraryPanel.css';

type Missing = Extract<SeedRestoreResult, { kind: 'missing' }>;

export function SeedingLibraryPanel({ library, hidden, onShow, onPause, onResume, onRestored }: {
  library: ReturnType<typeof useSeedingLibrary>;
  hidden: Download[];
  onShow: (id: string) => Promise<void>;
  onPause: (id: string) => void;
  onResume: (id: string) => void;
  onRestored: (result: Extract<SeedRestoreResult, { kind: 'restored' }>) => void;
}) {
  const { t, language } = useTranslation();
  const { confirm } = useConfirm();
  const [working, setWorking] = useState<string | null>(null);
  const [missing, setMissing] = useState<{ id: string; result: Missing } | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const missingDetails = useRef<HTMLDivElement>(null);
  useEffect(() => { missingDetails.current?.scrollIntoView({ block: 'nearest' }); }, [missing]);

  const restore = async (id: string, mode: SeedRestoreMode) => {
    if (working) return;
    setWorking(id);
    setMessage(null);
    try {
      const result = await window.api.seedingLibrary.restore(id, mode);
      if (result.kind === 'missing') setMissing({ id, result });
      if (result.kind === 'error') {
        setMessage(t(result.error === 'expired' ? 'seedArchive.entryMissing' : `undo.error.${result.error}`));
      }
      if (result.kind === 'restored') {
        setMissing(null);
        onRestored(result);
      }
    } catch { setMessage(t('seedArchive.failed')); }
    finally { setWorking(null); }
  };

  const forget = async (id: string) => {
    if (working || !await confirm({ message: t('seedArchive.confirmForget'), danger: true })) return;
    setWorking(id);
    setMessage(null);
    try {
      await window.api.seedingLibrary.forget(id);
      if (missing?.id === id) setMissing(null);
    } catch { setMessage(t('seedArchive.failed')); }
    finally { setWorking(null); }
  };

  if (library.failed) return <div className="seed-library-state" role="alert">
    {t('seedArchive.loadFailed')} <Button size="sm" variant="secondary" onClick={library.retry}>{t('common.retry')}</Button>
  </div>;
  if (!library.state) return <div className="seed-library-state" role="status">{t('seedArchive.loading')}</div>;

  const date = new Intl.DateTimeFormat(language, { dateStyle: 'medium' });
  return <div className="seed-library">
    {message && <p className="seed-library-error" role="alert">{message}</p>}
    <section aria-labelledby="seed-library-hidden">
      <h2 id="seed-library-hidden">{t('seedArchive.hidden')}</h2>
      {hidden.length === 0 && <p className="seed-library-empty">{t('seedArchive.noHidden')}</p>}
      {hidden.length > 0 && <ul className="seed-library-list">
        {hidden.map(download => <li className="seed-library-item" key={download.id}>
          <div className="seed-library-row">
            <div className="seed-library-name">
              <Icon name="upload" size={18} />
              <div><strong>{download.name}</strong>
                <p data-seeding={download.status === 'seeding'}>{t(`status.${download.status}`)} · {formatBytes(download.totalSize)}</p></div>
            </div>
            <div className="seed-library-actions">
              {download.status === 'seeding' && <Button size="sm" variant="ghost" onClick={() => onPause(download.id)}>{t('downloads.pause')}</Button>}
              {(download.status === 'paused' || download.status === 'completed') && (
                <Button size="sm" variant="ghost" onClick={() => onResume(download.id)}>{t('downloads.resumeSeeding')}</Button>
              )}
              <Button size="sm" variant="secondary" onClick={() => { void onShow(download.id); }}>{t('seedArchive.show')}</Button>
            </div>
          </div>
        </li>)}
      </ul>}
    </section>
    <section aria-labelledby="seed-library-archive">
      <h2 id="seed-library-archive">{t('seedArchive.archived')}</h2>
      <p>{t('seedArchive.archiveHint')}</p>
      {library.state.archived.length === 0 && <p className="seed-library-empty">{t('seedArchive.noArchived')}</p>}
      {library.state.archived.length > 0 && <ul className="seed-library-list">
        {library.state.archived.map(entry => <li className="seed-library-item" key={entry.id} aria-busy={working === entry.id}>
          <div className="seed-library-row">
            <div className="seed-library-name">
              <Icon name="archive" size={18} />
              <div><strong>{entry.name}</strong><p>{date.format(entry.removedAt)} · {formatBytes(entry.totalSize)}</p></div>
            </div>
            <div className="seed-library-actions">
              <Button size="sm" variant="secondary" icon={<Icon name="rotate-ccw" size={14} />}
                loading={working === entry.id} disabled={working !== null} onClick={() => { void restore(entry.id, 'original'); }}>
                {t(working === entry.id ? 'seedArchive.restoring' : 'seedArchive.restore')}
              </Button>
              <Button size="sm" variant="ghost" icon={<Icon name="trash" size={15} />} disabled={working !== null}
                aria-label={t('seedArchive.forget')} title={t('seedArchive.forget')} onClick={() => { void forget(entry.id); }} />
            </div>
          </div>
          {missing?.id === entry.id && <div ref={missingDetails} className="seed-library-missing" aria-live="polite">
            <strong>{t('seedArchive.missing').replace('{count}', String(missing.result.count))}</strong>
            <ul>{missing.result.files.map(name => <li key={name}>{name}</li>)}</ul>
            {missing.result.count > missing.result.files.length && (
              <p>{t('seedArchive.moreMissing').replace('{count}', String(missing.result.count - missing.result.files.length))}</p>
            )}
            <div className="seed-library-actions">
              <Button size="sm" variant="primary" icon={<Icon name="folder" size={15} />}
                disabled={working !== null} onClick={() => { void restore(entry.id, 'locate'); }}>{t('seedArchive.locate')}</Button>
              {missing.result.canPause && <Button size="sm" variant="secondary" disabled={working !== null}
                onClick={() => { void restore(entry.id, 'paused'); }}>{t('seedArchive.restorePaused')}</Button>}
            </div>
          </div>}
        </li>)}
      </ul>}
    </section>
  </div>;
}
