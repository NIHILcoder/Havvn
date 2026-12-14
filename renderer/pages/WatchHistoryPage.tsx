import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { LensSelection } from '../components/LensSelection';
import { PanelRefraction } from '../components/GlassRefraction';
import { DropdownMenu } from '../components/DropdownMenu';
import { SCENIC_BACKGROUNDS } from '../../shared/appearance';
import toast from 'react-hot-toast';
import { Icon } from '../components/Icon';
import { Button } from '../components/Button';
import { StreamPlayerModal } from '../components/LazyStreamPlayer';
import { ExternalPlayerModal } from '../components/ExternalPlayerModal';
import { useConfirm } from '../components/ConfirmDialog';
import { fmtTime } from '../components/PlayerControls';
import { useTranslation } from '../utils/i18nContext';
import { watchEntries, pendingWatchPositions, subscribeWatchHistory, migrateWatchHistory, changeWatch, clearWatchHistory } from '../utils/watchHistory';
import { watchKey, resumablePosition, type WatchEntry } from '../../shared/watch-history';
import { groupMediaLibrary, inLibraryView, libraryAvailability, libraryKey, mergeMediaLibrary, type MediaLibraryItem, type MediaLibrarySource, type MediaLibraryView } from '../../shared/media-library';
import { readMediaLibrary, rememberMediaLibrary, classifyLibraryItem, removeLibraryItem, restoreLibraryItem, restoreHiddenMedia, scanMediaLibrary, subscribeMediaLibrary } from '../utils/mediaLibrary';
import { useDownloads } from '../state/downloads';
import { MediaLibraryEditor } from './MediaLibraryEditor';
import type { Download } from '../../shared/types';
import './WatchHistoryPage.css';
import { MediaRelocationModal } from '../components/MediaRelocationModal';
import type { MediaRelocationView } from '../../shared/media-relocation';

// Choose from Havvn's bundled artwork without opening a stream or sending file
// names anywhere. Keep the same cover across renames, filtering and sorting.
function coverScene(key: string) {
  let hash = 0;
  for (let i = 0; i < key.length; i++) hash = (Math.imul(hash, 31) + key.charCodeAt(i)) >>> 0;
  return SCENIC_BACKGROUNDS[hash % SCENIC_BACKGROUNDS.length];
}

export default function WatchHistoryPage() {
  const { t, language } = useTranslation(), { confirm } = useConfirm();
  const [entries, setEntries] = useState(watchEntries), [pending, setPending] = useState(pendingWatchPositions);
  const [library, setLibrary] = useState(readMediaLibrary), [storageFailed, setStorageFailed] = useState(false);
  const [downloads, setDownloads] = useState<Download[] | null>(null), [sources, setSources] = useState<MediaLibrarySource[]>([]);
  const [checking, setChecking] = useState(true), [failed, setFailed] = useState(false), [limited, setLimited] = useState(false);
  const [nextOffset, setNextOffset] = useState(0), [totalSources, setTotalSources] = useState(0), [pageOffset, setPageOffset] = useState(0);
  const [view, setView] = useState<MediaLibraryView>('continue'), [query, setQuery] = useState('');
  const searchInput = useRef<HTMLInputElement>(null);
  const viewport = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const page = viewport.current!;
    // Consecutive wheel ticks or keyboard steps may each emit scrollend.
    // Rebuild visible lenses only after the whole burst has settled.
    let timer: number;
    const start = () => {
      if (!page.hasAttribute('data-scrolling')) page.dataset.scrolling = '';
      window.clearTimeout(timer);
      timer = window.setTimeout(() => { delete page.dataset.scrolling; }, 135);
    };
    page.addEventListener('scroll', start, { passive: true });
    return () => {
      page.removeEventListener('scroll', start);
      window.clearTimeout(timer);
    };
  }, []);
  const [editing, setEditing] = useState<MediaLibraryItem | null>(null), [opening, setOpening] = useState('');
  const [player, setPlayer] = useState<{ id: string; title: string; path: string; identity: string } | null>(null);
  const [relocating, setRelocating] = useState<MediaLibraryItem | null>(null), [relocations, setRelocations] = useState<MediaRelocationView[]>([]);
  const [external, setExternal] = useState<{ id: string; path: string; position: number } | null>(null);
  const catalogRevision = useDownloads(state => JSON.stringify(state.downloads.map(download => [
    download.id, download.infoHash, download.name, download.status, download.savePath,
    download.progress >= 1, download.selectedFiles, download.filePriorities,
  ])));
  const openIntent = useRef(0);
  useEffect(() => () => { openIntent.current++; }, []);
  useEffect(() => subscribeWatchHistory(() => { setEntries(watchEntries()); setPending(pendingWatchPositions()); }), []);
  useEffect(() => subscribeMediaLibrary(() => setLibrary(readMediaLibrary())), []);
  useEffect(() => {
    let disposed = false, running = false;
    const refresh = async () => {
      if (running || document.hidden) return; running = true;
      try {
        const [current, bindings] = await Promise.all([window.api.getDownloads(), (window.api.historyPlayback.relocations?.() ?? Promise.resolve([])).catch(() => [])]);
        if (disposed) return;
        setRelocations(bindings);
        await migrateWatchHistory(current, window.api.historyPlayback.files);
        const scan = await scanMediaLibrary(current, watchEntries(), window.api.historyPlayback.libraryFiles, pageOffset, () => disposed);
        const fresh = await window.api.getDownloads();
        if (disposed) return;
        const valid = scan.sources.filter(source => fresh.some(d => d.id === source.download.id && d.status !== 'removed' && d.status === source.download.status && d.savePath === source.download.savePath && (d.infoHash || d.id) === (source.download.infoHash || source.download.id)));
        setStorageFailed(!rememberMediaLibrary(valid, watchEntries())); setLibrary(readMediaLibrary());
        setDownloads(fresh); setSources(valid); setFailed(scan.failures > 0);
        setLimited(scan.limited); setNextOffset(scan.nextOffset); setTotalSources(scan.totalSources);
      } catch { if (!disposed) setFailed(true); }
      finally { running = false; if (!disposed) setChecking(false); }
    };
    setChecking(true); void refresh();
    const timer = setInterval(() => void refresh(), 10000);
    const visible = () => { if (!document.hidden) void refresh(); };
    document.addEventListener('visibilitychange', visible);
    return () => { disposed = true; clearInterval(timer); document.removeEventListener('visibilitychange', visible); };
  }, [catalogRevision, pageOffset]);
  const items = useMemo(() => mergeMediaLibrary(library.items, sources, entries, undefined, library.excluded)
    .filter(item => !library.hidden.includes(libraryKey(item))), [library, sources, entries]);
  const history = useMemo(() => new Map(entries.map(entry => [watchKey(entry), entry])), [entries]);
  const searchTerms = query.trim().toLowerCase();
  const visible = items.filter(item => inLibraryView(history.get(libraryKey(item)), view) &&
    `${(item.manual ?? item.inferred).title} ${item.path} ${item.title}`.toLowerCase().includes(searchTerms));
  const virtualWatch = (item: MediaLibraryItem): WatchEntry => history.get(libraryKey(item)) ?? { identity: item.identity, downloadId: item.downloadId, title: item.title, path: item.path, fileIndex: item.fileIndex,
    position: 0, duration: null, lastOpened: Date.now(), updatedAt: Date.now(), completed: false };
  const cancelOpening = () => { openIntent.current++; setOpening(''); };
  const open = async (item: MediaLibraryItem, path = item.path, { outside = false, restart = false } = {}) => {
    const intent = ++openIntent.current; setOpening(libraryKey(item));
    try {
      const bindings = await (window.api.historyPlayback.relocations?.() ?? Promise.resolve([]));
      if (intent !== openIntent.current) return;
      setRelocations(bindings);
      const rebound = bindings.find(row => row.available && row.target.identity === item.identity && row.target.path === path);
      let id = rebound?.target.downloadId, title = item.title;
      if (!id) {
        const current = await window.api.getDownloads(), download = current.find(d => d.status !== 'removed' && (d.infoHash || d.id) === item.identity);
        const files = download ? await window.api.historyPlayback.files(download.id) : [];
        const file = files.find(file => (file.path || file.name).replace(/\\/g, '/') === path);
        if (intent !== openIntent.current) return;
        if (!download || !file || file.availability !== 'local' && (outside || file.availability !== 'stream')) {
          setDownloads(current);
          if (download) setSources(old => old.filter(source => source.download.id !== download.id));
          toast.error(t('history.unavailable')); return;
        }
        id = download.id;
        title = download.name;
      }
      if (restart && !changeWatch(virtualWatch(item), 'start')) {
        toast.error(t('history.storageFailed')); return;
      }
      if (outside) setExternal({ id, path, position: resumablePosition(history.get(libraryKey(item))) });
      else setPlayer({ id, title, path, identity: item.identity });
    } catch { if (intent === openIntent.current) toast.error(t('history.unavailable')); }
    finally { if (intent === openIntent.current) setOpening(''); }
  };
  const closePlayer = useCallback(() => setPlayer(null), []);
  const removeFromLibrary = (item: MediaLibraryItem) => {
    const removed = removeLibraryItem(item);
    if (!removed) { toast.error(t('library.storageFailed')); return; }
    searchInput.current?.focus({ preventScroll: true });
    toast(notice => <div className="media-library-removal-toast">
      <span>{t('library.removed').replace('{name}', removed.path.split('/').pop() || removed.title)}</span>
      <Button variant="secondary" size="sm" onClick={() => {
        if (restoreLibraryItem(removed)) toast.dismiss(notice.id);
        else toast.error(t('library.storageFailed'));
      }}>{t('undo.action')}</Button>
    </div>, { duration: 10000 });
  };
  return <div className="watch-history-page" ref={viewport}>
    <div className="media-library-tools">
      <PanelRefraction />
      <header className="watch-history-header">
        <div><h1><Icon name="film" size={22} />{t('library.title')}</h1><p>{t('library.description')}</p></div>
        <Button variant="secondary" disabled={!entries.length && !pending} onClick={async () => {
          if (await confirm({ message: t('history.clearConfirm'), danger: true })) clearWatchHistory();
        }}><Icon name="trash" size={14} />{t('history.clear')}</Button>
      </header>
      <div className="watch-history-tabs" role="tablist" aria-label={t('library.title')} onKeyDown={event => {
        const tabs = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[role=tab]'));
        const index = tabs.indexOf(event.target as HTMLButtonElement);
        const next = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 :
          event.key === 'ArrowRight' ? (index + 1) % tabs.length :
          event.key === 'ArrowLeft' ? (index + tabs.length - 1) % tabs.length : -1;
        if (next >= 0) { event.preventDefault(); tabs[next].focus(); tabs[next].click(); }
      }}>
        {(['continue', 'all', 'watching', 'completed'] as const).map(id => <button key={id} type="button" data-library-view={id} role="tab" tabIndex={view === id ? 0 : -1} aria-selected={view === id} className={view === id ? 'active' : ''} onClick={() => { setView(id); setPageOffset(0); }}>
          {t(`library.view.${id}`)} <span>{items.filter(item => inLibraryView(history.get(libraryKey(item)), id)).length}</span>
        </button>)}
        <LensSelection value={view} />
      </div>
      <div className="media-library-search"><label><Icon name="search" size={16} /><input ref={searchInput} type="search" aria-label={t('library.search')} placeholder={t('library.search')} value={query} onChange={event => setQuery(event.target.value)} /></label>
        {view === 'all' && library.hidden.length > 0 && <Button variant="secondary" onClick={() => {
          if (!restoreHiddenMedia()) toast.error(t('library.storageFailed'));
        }}>{t('library.restoreHidden')} ({library.hidden.length})</Button>}
        {nextOffset > 0 && nextOffset < totalSources && <Button variant="secondary" disabled={checking} onClick={() => setPageOffset(nextOffset)}>{t('library.moreSources')}</Button>}
      </div>
    </div>
    {(library.failed || storageFailed) && <p className="watch-history-unavailable" role="alert">{t('library.storageFailed')}</p>}
    {failed && <p role="alert">{t('history.checkFailed')}</p>}
    {limited && <p className="watch-history-unavailable">{t('library.limit')}</p>}
    {!!pending && <p className="watch-history-unavailable">{t('history.pending')} {pending}</p>}
    {!visible.length && <div className="watch-history-empty">
      {checking ? <p role="status">{t('common.loading')}</p> : <>
        <Icon name={searchTerms ? 'search' : 'film'} size={36} />
        <h2>{t(searchTerms ? 'library.noMatches' : 'history.empty')}</h2>
        {searchTerms
          ? <Button variant="secondary" onClick={() => { setQuery(''); searchInput.current?.focus(); }}>{t('library.clearSearch')}</Button>
          : <p>{t(view === 'all' ? library.hidden.length ? 'library.emptyHidden' : 'library.empty' : 'library.emptyView')}</p>}
      </>}
    </div>}
    {groupMediaLibrary(visible).map(group => <section key={group.key} className="media-library-group">
      {group.classification && <h2>{group.classification.title}{group.classification.season !== undefined ? ` · ${t('library.season')} ${group.classification.season}` : ''}</h2>}
      <div className="watch-history-grid">{group.items.map(item => {
        const key = libraryKey(item), entry = history.get(key), classification = item.manual ?? item.inferred;
        const original = libraryAvailability(item, downloads ?? [], sources), rebound = relocations.find(row => row.available && row.target.identity === item.identity && row.target.path === item.path);
        const state = rebound ? { ...original, state: 'ready' as const, playable: true, file: { name: item.path.split('/').at(-1)!, path: item.path, index: item.fileIndex, length: rebound.target.length, downloaded: rebound.target.length, progress: 1, availability: 'local' as const } } : original;
        const percent = entry?.completed ? 100 : entry?.duration ? Math.min(100, Math.round(100 * entry.position / entry.duration)) : 0;
        const playLabel = t(state.state === 'unverified' ? 'library.checkOpen' : entry?.completed ? 'history.replay' :
          resumablePosition(entry) > 0 ? 'history.resume' : 'library.play');
        const canPlay = state.playable || (state.state === 'unverified' && !!state.download);
        const episode = classification.episode;
        const format = classification.kind === 'unknown' && item.path.match(/\.([a-z0-9]{2,6})$/i)?.[1];
        return <article className="watch-history-card" key={key} data-media-key={key} data-completed={entry?.completed || undefined}>
          <div className="media-cover" data-scene={coverScene(key)}>
            <span className="media-library-classification">
              <Icon name={classification.kind === 'audio' ? 'music' : 'film'} size={13} />
              {format ? format.toUpperCase() : t(`library.kind.${classification.kind}`)}{episode !== undefined && ` · ${t('library.episode')} ${episode}`}
              {item.manual && ` · ${t('library.manual')}`}
            </span>
            <div className="media-cover-controls">
              <button type="button" className="media-play" disabled={!canPlay || !!opening}
                aria-label={`${playLabel} · ${item.path.split('/').pop()}`} onClick={() => { void open(item); }}>
                <PanelRefraction thumb />
                <Icon name={entry?.completed ? 'rotate-ccw' : 'play'} className={entry?.completed ? undefined : 'media-play-icon'} size={16} />
                <span>{playLabel}</span>
              </button>
              <span className="watch-history-meta">{entry?.completed ? t('history.watched') :
                entry ? `${fmtTime(entry.position)}${entry.duration ? ' / ' + fmtTime(entry.duration) : ''}` : t('library.notStarted')}</span>
            </div>
            <div className="watch-history-progress" role="progressbar" aria-label={t('history.progress')}
              aria-valuemin={0} aria-valuemax={100} aria-valuenow={entry && !entry.duration && !entry.completed ? undefined : percent}>
              <span style={{ width: `${percent}%` }} />
            </div>
          </div>
          <div className="watch-history-card-top">
            <div className="media-caption">
              <h2 title={classification.title}>{classification.title}</h2>
              <p className="watch-history-path" title={item.path}>{item.path}</p>
            </div>
            <DropdownMenu portal renderTrigger={({ open: expanded, toggle }) =>
              <button type="button" className="media-more" aria-haspopup="menu" aria-expanded={expanded}
                title={t('library.actions')} aria-label={`${t('library.actions')} · ${item.path.split('/').pop()}`} onClick={toggle}>
                <Icon name="more-horizontal" size={18} />
              </button>}
              items={[
                ...(entry?.position ? [{ key: 'start', label: t('history.start'), icon: <Icon name="rotate-ccw" size={15} />,
                  disabled: !canPlay || !!opening, onSelect: () => { void open(item, item.path, { restart: true }); } }] : []),
                ...(!entry?.completed ? [{ key: 'watched', label: t('history.markWatched'), icon: <Icon name="check" size={15} />,
                  onSelect: () => changeWatch(virtualWatch(item), 'watched') }] : []),
                { key: 'edit', label: t('library.edit'), icon: <Icon name="edit-2" size={15} />, onSelect: () => setEditing(item) },
                ...(entry ? [{ key: 'forget', label: t('history.remove'), icon: <Icon name="clock" size={15} />,
                  onSelect: () => changeWatch(entry, 'remove') }] : []),
                { key: 'remove', label: t('library.remove'), icon: <Icon name="x" size={15} />, danger: true, onSelect: () => removeFromLibrary(item) },
              ]} />
          </div>
          <div className="media-file-state">
            <span data-media-availability={state.state}>{checking ? t('history.checking') : t(`library.availability.${state.state}`)}</span>
            {entry && <time dateTime={new Date(entry.lastOpened).toISOString()}>{new Date(entry.lastOpened).toLocaleDateString(language)}</time>}
          </div>
          <div className="watch-history-actions">
            <button type="button" disabled={state.file?.availability !== 'local' || !!opening} title={t('external.title')}
              onClick={() => { void open(item, item.path, { outside: true }); }}><Icon name="external-link" size={14} />{t('external.short')}</button>
            {entry?.nextPath && <button type="button" disabled={!!opening} onClick={() => { void open(item, entry.nextPath); }}>{t('history.next')}</button>}
            {(state.state === 'missing' || state.state === 'stopped' || state.state === 'unverified' || rebound) &&
              <button type="button" data-relocate-media onClick={() => setRelocating(item)}>{t('library.relocate.title')}</button>}
          </div>
        </article>;
      })}</div>
    </section>)}
    {editing && <MediaLibraryEditor key={libraryKey(editing)} item={editing} onClose={() => setEditing(null)} onSave={value => classifyLibraryItem(editing, value)} />}
    {relocating && <MediaRelocationModal key={libraryKey(relocating)} target={relocating} onClose={() => setRelocating(null)} onLinked={value => { setRelocations(old => [...old.filter(row => row.target.identity !== value.target.identity || row.target.path !== value.target.path), value]); setPlayer({ id: value.target.downloadId, title: value.target.title, path: value.target.path, identity: value.target.identity }); setRelocating(null); }} />}
    {player && <StreamPlayerModal downloadId={player.id} downloadName={player.title} initialFilePath={player.path} historyIdentity={player.identity} historyPlayback onClose={closePlayer} />}
    {external && <ExternalPlayerModal downloadId={external.id} relativePath={external.path} position={external.position} onClose={() => setExternal(null)} />}
  </div>;
}
