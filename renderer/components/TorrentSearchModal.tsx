import { ErrorMessage } from './ErrorMessage';
/**
 * Search torrents from the moment of adding one.
 *
 * The search page is a page: to use it you leave whatever you were doing, search
 * there, and the result lands in Downloads. But the moment you actually want to
 * search is the moment you press "Add" — so this puts a compact search right
 * there.
 *
 * Deliberately not a copy of the search page. It reuses the same IPC flow and
 * the same deduplication, and shows the best-seeded results with one action;
 * sorting, filters, chips and per-row menus stay on the page that has room for
 * them.
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AddDownloadRequest, SearchProgress, type Download } from '../../shared/types';
import { MergedResult, mergeResults } from '../../shared/search-dedupe';
import { Button } from './Button';
import { Icon } from './Icon';
import { Modal } from './Modal';
import { CategorySelect } from './CategorySelect';
import { DownloadDefaultsPreview } from './DownloadDefaultsPreview';
import { ReleaseDetailsModal } from './ReleaseDetailsModal';
import { SearchDownloadNotice } from './SearchDownloadNotice';
import { useTranslation } from '../utils/i18nContext';
import './TorrentSearchModal.css';

/** Rows shown at once — this is a shortcut, not a browser. */
const MAX_ROWS = 40;

const formatBytes = (bytes: number): string => {
  if (!bytes) return '—';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return `${parseFloat((bytes / Math.pow(k, i)).toFixed(1))} ${sizes[i]}`;
};

const rowKey = (r: MergedResult): string =>
  r.deferredSource || r.infoHash || r.magnetUri || r.torrentUrl || `${r.title}:${r.size}`;

interface TorrentSearchModalProps {
  onClose: () => void;
  /** Add a torrent. Returns once the add has been accepted (or thrown). */
  onAdd: (request: AddDownloadRequest) => Promise<Download>;
  onShowDownload?: (id: string) => void;
}

export const TorrentSearchModal: React.FC<TorrentSearchModalProps> = ({ onClose, onAdd, onShowDownload }) => {
  const { t } = useTranslation();
  const [query, setQuery] = useState('');
  const [rows, setRows] = useState<MergedResult[]>([]);
  const [loading, setLoading] = useState(false);
  const [searched, setSearched] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const [added, setAdded] = useState<Map<string, string>>(new Map());
  const [lastAddedId, setLastAddedId] = useState<string | null>(null);
  const adding = useRef(false);
  const [detailResult, setDetailResult] = useState<MergedResult | null>(null);
  const [categoryId, setCategoryId] = useState('');

  const searchIdRef = useRef<string | null>(null);
  const starting = useRef(false), version = useRef(0);
  const early = useRef<SearchProgress[]>([]);
  const receive = useCallback((progress: SearchProgress) => {
    if (progress.searchId !== searchIdRef.current) {
      if (starting.current && early.current.length < 100) early.current.push(progress);
      return;
    }
    if (progress.results?.length) setRows(prev => mergeResults(prev, progress.results!));
    if (progress.done) { searchIdRef.current = null; setLoading(false); }
  }, []);

  // One subscription; messages from a superseded search are dropped by id.
  useEffect(() => {
    return window.api.search.onProgress(receive);
  }, [receive]);

  // Abandon an in-flight search when the modal closes, so its providers stop
  // working on results nobody will see.
  useEffect(() => {
    return () => {
      ++version.current; starting.current = false;
      if (searchIdRef.current) {
        window.api.search.cancel(searchIdRef.current).catch(() => { /* best effort */ });
      }
    };
  }, []);

  const runSearch = useCallback(async (e?: React.FormEvent) => {
    e?.preventDefault();
    const term = query.trim();
    if (!term) return;

    if (searchIdRef.current) {
      window.api.search.cancel(searchIdRef.current).catch(() => { /* best effort */ });
    }

    setLoading(true);
    setSearched(true);
    searchIdRef.current = null;
    setError(null);
    setRows([]);
    const current = ++version.current; starting.current = true; early.current = [];

    try {
      const { searchId, providers } = await window.api.search.start(term);
      if (current !== version.current) { void window.api.search.cancel(searchId); return; }
      searchIdRef.current = searchId;
      starting.current = false;
      const pending = early.current; early.current = [];
      pending.forEach(receive);
      if (providers.length === 0) {
        setLoading(false);
        setError(t('search.hint.desc'));
      }
    } catch (err: any) {
      if (current !== version.current) return;
      starting.current = false;
      setError(err?.message || t('search.failed'));
      setLoading(false);
    }
  }, [query, t, receive]);

  const handleAdd = async (result: MergedResult) => {
    const key = rowKey(result);
    if (adding.current || added.has(key)) return false;

    adding.current = true;
    setPending(key);
    setError(null);
    try {
      const resolved = result.sourceRefs?.length ? await window.api.search.resolveSource(result.sourceRefs) : null;
      const uri = resolved?.sourceUri || result.magnetUri || result.torrentUrl;
      if (!uri) throw new Error(t('search.noLink'));
      const download = await onAdd({
        sourceType: resolved?.sourceType ?? (result.magnetUri ? 'magnet' : 'torrent_file'),
        sourceUri: uri,
        name: result.title,
        categoryId: categoryId || undefined,
        searchSourceRefs: result.sourceRefs,
      });
      setAdded(prev => new Map(prev).set(key, download.id));
      setLastAddedId(download.id);
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      return false;
    } finally {
      adding.current = false;
      setPending(null);
    }
  };

  // Best-seeded first: with no sorting controls here, the order has to be the
  // one that puts the likely answer on top.
  const visible = [...rows].sort((a, b) => b.seeds - a.seeds).slice(0, MAX_ROWS);
  const detailAddedId = detailResult && added.get(rowKey(detailResult));

  return (
    <><Modal onClose={onClose} title={t('downloads.searchTorrents')} icon="search" size="lg"
      footer={onShowDownload && lastAddedId ? <SearchDownloadNotice id={lastAddedId} onShow={onShowDownload} onDismiss={() => setLastAddedId(null)} /> : undefined}>
      <form className="tsm-form" onSubmit={runSearch}>
        <div className="tsm-input-wrap">
          <Icon name="search" size={16} />
          <input
            type="text"
            className="tsm-input"
            aria-label={t('search.input')}
            placeholder={t('search.input')}
            value={query}
            onChange={e => setQuery(e.target.value)}
            autoFocus
          />
        </div>
        <Button variant="primary" type="submit" loading={loading} disabled={!query.trim()}>
          {t('search.btn')}
        </Button>
      </form>

      <div className="tsm-options">
        <span className="tsm-options-label">{t('search.addTo')}</span>
        <CategorySelect value={categoryId} onChange={setCategoryId} className="tsm-category" />
      </div>
      <DownloadDefaultsPreview compact categoryId={categoryId} />

      {error && (
        <div className="tsm-error">
          <Icon name="alert-circle" size={14} />
          <ErrorMessage error={error} />
        </div>
      )}

      {searched && !loading && rows.length === 0 && !error && (
        <div className="tsm-empty">{t('search.noResults.title')}</div>
      )}

      {visible.length > 0 && (
        <div className="tsm-results">
          {visible.map(r => {
            const key = rowKey(r);
            const addedId = added.get(key);
            return (
              <div key={key} className={`tsm-row ${added.has(key) ? 'added' : ''}`}>
                <div className="tsm-row-main">
                  <button type="button" className="tsm-title tsm-title-button" title={r.title} aria-label={`${t('search.preview.title')}: ${r.title}`} onClick={() => setDetailResult(r)}>{r.title}</button>
                  <div className="tsm-meta">
                    <span>{formatBytes(r.size)}</span>
                    <span className="tsm-seeds">{r.seeds}</span>
                    <span className="tsm-provider">{r.indexers[0] || r.providers[0]}</span>
                  </div>
                </div>
                {addedId && onShowDownload ? (
                  <Button variant="secondary" size="sm" onClick={() => onShowDownload(addedId)} title={t('search.added.show')}
                    aria-label={`${t('search.added.show')} · ${r.title}`} icon={<Icon name="download" size={14} />}>
                    {t('search.state.inDownloads')}
                  </Button>
                ) : added.has(key) ? (
                  <span className="tsm-added"><Icon name="check" size={14} /></span>
                ) : (
                  <Button
                    variant="primary"
                    size="sm"
                    loading={pending === key}
                    disabled={!!pending || (!r.magnetUri && !r.torrentUrl && !r.sourceRefs?.length)}
                    onClick={() => handleAdd(r)}
                    icon={<Icon name="plus" size={13} />}
                  >
                    {t('downloads.addTorrent')}
                  </Button>
                )}
              </div>
            );
          })}
        </div>
      )}
    </Modal>
      {detailResult && <ReleaseDetailsModal key={rowKey(detailResult)} result={detailResult} onClose={() => setDetailResult(null)} busy={!!pending} added={added.has(rowKey(detailResult))}
        showDownload={detailAddedId && onShowDownload ? () => onShowDownload(detailAddedId) : undefined}
        onDownload={async ref => { if (!await handleAdd(ref ? { ...detailResult, sourceRefs: [ref] } : detailResult)) throw new Error('Download failed'); }} />}
    </>
  );
};
