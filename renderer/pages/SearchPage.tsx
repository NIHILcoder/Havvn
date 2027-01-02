import { ErrorMessage } from '../components/ErrorMessage';
import { RecoveryError } from '../components/RecoveryError';
import { downloadsModel, useDownloads } from '../state/downloads';
/**
 * Search Page
 * Plugin-based torrent search using Jackett/Torznab/Custom providers.
 */

import React, { useState, useCallback, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';
import { usePortalTarget } from '../utils/hostWindow';
import { searchSession, type SearchSession } from '../state/search-session';
import { useVirtualizer } from '@tanstack/react-virtual';
import { SearchProvider, PythonStatus, ProviderStat, PluginManifest, SearchProgress, type AddDownloadRequest } from '../../shared/types';
import { RUTRACKER_URL } from '../../shared/rutracker';
import { downloadSearchState } from '../../shared/search-download-state';
import { indexSearchDownloadHistory, matchSearchDownload, type SearchDownloadHistoryEntry, type SearchDownloadMatch } from '../../shared/search-download-history';
import { ProviderConnectionSettings } from '../components/ProviderConnectionSettings';
import { CODECS, RESOLUTIONS, VOICES, DEFAULT_RELEASE_FILTERS, matchesReleaseFilters, releaseChips, sanitizeReleaseFilters } from '../../shared/release-metadata';
import { releaseComparison } from '../../shared/release-comparison';
import { ReleaseComparison } from '../components/ReleaseComparison';
import { ReleaseDetailsModal } from '../components/ReleaseDetailsModal';
import { SearchDownloadNotice } from '../components/SearchDownloadNotice';
import { firstSteps } from '../utils/first-steps';
import { MergedResult, mergeResults } from '../../shared/search-dedupe';
import { groupReleases, type ReleaseGroup } from '../../shared/release-groups';
import { DEFAULT_SEARCH_PREFERENCES, evaluateSearchPreferences, sanitizeSearchPreferences } from '../../shared/search-preferences';
import { SearchPreferencesPanel } from '../components/SearchPreferencesPanel';
import { SearchQueryInput } from '../components/SearchQueryInput';
import { GlassRefraction } from '../components/GlassRefraction';
import { NumberInput } from '../components/NumberInput';
import { Select } from '../components/Select';
import { DownloadDefaultsPreview, InheritedBooleanSelect } from '../components/DownloadDefaultsPreview';
import {
  Button,
  Icon,
  CategorySelect,
  DropdownMenu,
  TorrentFileSelector,
  useConfirm,
} from '../components';
import { cleanError } from '../utils/format-helpers';
import { Modal } from '../components/Modal';
import { readableError } from '../utils/error-messages';
import { useTranslation } from '../utils/i18nContext';
import './SearchPage.css';
import { writeClipboardText } from '../utils/clipboard';

const formatBytes = (bytes: number): string => {
  if (!bytes || bytes === 0) return '—';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + ' ' + sizes[i];
};

/**
 * Relative age of a release in whole days, or null when the indexer didn't say.
 * Rendering is the caller's job — it holds the translated unit labels.
 */
const ageInDays = (iso: string | undefined): number | null => {
  if (!iso) return null;
  const ms = Date.now() - Date.parse(iso);
  if (!Number.isFinite(ms) || ms < 0) return null;
  return Math.floor(ms / 86400000);
};

/**
 * Stable identity for a merged row. Rows are sorted and filtered, so the
 * position in the array can't be the key the way it was when the list was a
 * fixed dump of everything every provider returned.
 */
const rowKey = (r: MergedResult): string =>
  r.deferredSource || r.infoHash || r.magnetUri || r.torrentUrl || `${r.title}:${r.size}`;

/** Recent queries, kept per window like the other UI preferences. */
const HISTORY_KEY = 'searchHistory';
const HISTORY_MAX = 10;

const loadHistory = (): string[] => {
  try {
    const raw = JSON.parse(localStorage.getItem(HISTORY_KEY) || '[]');
    return Array.isArray(raw) ? raw.filter((q): q is string => typeof q === 'string') : [];
  } catch {
    return [];
  }
};

const rememberQuery = (history: string[], query: string): string[] => {
  const next = [query, ...history.filter(q => q !== query)].slice(0, HISTORY_MAX);
  try {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(next));
  } catch {
    // Storage full or unavailable — history is a convenience, not a feature.
  }
  return next;
};

type SortKey = 'seeds' | 'size' | 'date' | 'name';

const RELEASE_FILTERS_KEY = 'havvn.search.releaseFilters.v1';
const GROUP_RESULTS_KEY = 'havvn.search.groupResults.v1';
const PREFERENCES_KEY = 'havvn.search.preferences.v1';
type DisplayRow = { key: string; group: ReleaseGroup } | { key: string; release: MergedResult; nested: boolean };
type ResolvedReleaseSource = Awaited<ReturnType<Window['api']['search']['resolveSource']>>;

const SearchPage: React.FC<{ onShowDownload?: (id: string) => void }> = ({ onShowDownload }) => {
  const { t } = useTranslation();
  const releasePortal = usePortalTarget();
  const { confirm, alert } = useConfirm();
  /** Release age as a short label — needs `t`, so it lives with it. */
  const formatAge = useCallback((iso: string | undefined): string => {
    const days = ageInDays(iso);
    if (days === null) return '—';
    if (days === 0) return t('search.age.today');
    if (days < 30) return `${days}${t('search.age.days')}`;
    if (days < 365) return `${Math.floor(days / 30)}${t('search.age.months')}`;
    return `${Math.floor(days / 365)}${t('search.age.years')}`;
  }, [t]);

  const [restored] = useState(() => searchSession.read());
  const [sessionNotice, setSessionNotice] = useState(!!restored?.hasSearched);
  const [query, setQuery] = useState(restored?.query ?? '');
  const [rows, setRows] = useState<MergedResult[]>(restored?.rows ?? []);
  const [loading, setLoading] = useState(false);
  const [searchCancelled, setSearchCancelled] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hasSearched, setHasSearched] = useState(restored?.hasSearched ?? false);
  const [downloading, setDownloading] = useState<Set<string>>(new Set());
  const pendingAdds = useRef(new Set<string>());
  const downloads = useDownloads(s => s.downloads);
  const setDownloads = downloadsModel.updateDownloads;
  const [downloadHistory, setDownloadHistory] = useState<SearchDownloadHistoryEntry[]>([]);
  const [clearingDownloadHistory, setClearingDownloadHistory] = useState(false);
  const historyRevision = useRef(0);
  const [addedIds, setAddedIds] = useState<Map<string, string>>(new Map());
  const [lastAddedId, setLastAddedId] = useState<string | null>(null);
  const downloadIndex = useMemo(() => indexSearchDownloadHistory(downloads, downloadHistory), [downloads, downloadHistory]);
  const downloadsById = useDownloads(s => s.byId);
  const showDownloadFor = (result: MergedResult) => {
    const id = addedIds.get(rowKey(result));
    return onShowDownload && id && downloadsById.has(id) ? () => onShowDownload(id) : undefined;
  };
  const resultDownloadState = (result: MergedResult): SearchDownloadMatch | null => {
    const known = matchSearchDownload(result, downloadIndex);
    if (known?.state === 'inDownloads' || known?.state === 'downloaded') return known;
    // A successful add within this search has a direct returned download id.
    const id = addedIds.get(rowKey(result));
    const record = id ? downloadsById.get(id) : undefined;
    const state = record ? downloadSearchState(record) : null;
    return state ? { state } : known;
  };
  useEffect(() => {
    const release = downloadsModel.retain();
    let disposed = false;
    let pending = false;
    const refresh = async () => {
      if (pending || disposed) return;
      pending = true;
      const revision = historyRevision.current;
      try {
        const [, history] = await Promise.all([
          downloadsModel.refresh(), window.api.search.getDownloadHistory(),
        ]);
        if (!disposed && revision === historyRevision.current) {
          setDownloadHistory(history);
        }
      } catch { /* Keep search usable when the engine is temporarily unavailable. */ }
      finally { pending = false; }
    };
    void refresh();
    const onFocus = () => { void refresh(); };
    window.addEventListener('focus', onFocus);
    const timer = setInterval(() => { if (!document.hidden) void refresh(); }, 10000);
    return () => { disposed = true; clearInterval(timer); window.removeEventListener('focus', onFocus); release(); };
  }, []);
  const clearDownloadHistory = async () => {
    if (clearingDownloadHistory || !(await confirm({
      title: t('search.downloadHistory.clear'), message: t('search.downloadHistory.clearConfirm'), danger: true,
    }))) return;
    setClearingDownloadHistory(true);
    historyRevision.current += 1;
    try {
      await window.api.search.clearDownloadHistory();
      historyRevision.current += 1;
      setDownloadHistory([]);
    } catch (err) {
      await alert({ title: t('search.failedTitle'), message: <ErrorMessage error={err} details /> });
    } finally { setClearingDownloadHistory(false); }
  };
  // Where the Download button on a result row files the torrent, and whether it
  // starts. Kept for the whole result list rather than per row — the choice is
  // almost always the same for everything a single search turned up.
  const [addCategoryId, setAddCategoryId] = useState(restored?.addCategoryId ?? '');
  const [addPaused, setAddPaused] = useState<boolean | undefined>(restored?.addPaused);

  // In-flight search: providers report one at a time, so the id identifies which
  // run a progress message belongs to and lets a stale run be ignored.
  const searchIdRef = useRef<string | null>(null);
  const lastSearch = useRef<{ term: string }>({ term: restored?.term ?? '' });
  const [providerStats, setProviderStats] = useState<ProviderStat[]>(() => (restored?.providerStats ?? []).map(stat => stat.state === 'pending' ? { ...stat, state: 'failed', error: t('search.session.interrupted') } : stat));

  // Result filtering and ordering — all client-side over what has arrived so far.
  const [sortKey, setSortKey] = useState<SortKey>(restored?.sortKey ?? 'seeds');
  const [sortDesc, setSortDesc] = useState(restored?.sortDesc ?? true);
  const [preferenceSettings, setPreferenceSettings] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(PREFERENCES_KEY) || 'null');
      return { preferences: sanitizeSearchPreferences(saved?.preferences), ranked: saved?.ranked === true };
    } catch { return { preferences: { ...DEFAULT_SEARCH_PREFERENCES }, ranked: false }; }
  });
  const preferencesActive = Object.values(preferenceSettings.preferences).some(Boolean);
  useEffect(() => {
    try { localStorage.setItem(PREFERENCES_KEY, JSON.stringify({ ...preferenceSettings, preferences: sanitizeSearchPreferences(preferenceSettings.preferences) })); }
    catch { /* Remain usable without persistent storage. */ }
  }, [preferenceSettings]);
  const [refine, setRefine] = useState(restored?.refine ?? '');
  const [minSeeds, setMinSeeds] = useState(restored?.minSeeds ?? 0);
  const [hideDead, setHideDead] = useState(restored?.hideDead ?? false);
  const [providerFilter, setProviderFilter] = useState<string | null>(restored?.providerFilter ?? null);
  const [groupResults, setGroupResults] = useState(() => {
    try { return localStorage.getItem(GROUP_RESULTS_KEY) !== 'false'; } catch { return true; }
  });
  const [expandedGroups, setExpandedGroups] = useState<Set<string>>(() => new Set(restored?.expandedGroups));
  const [comparisonKey, setComparisonKey] = useState<string | null>(null);
  const [detailResult, setDetailResult] = useState<MergedResult | null>(null);
  useEffect(() => {
    try { localStorage.setItem(GROUP_RESULTS_KEY, String(groupResults)); } catch { /* Keep usable without storage. */ }
  }, [groupResults]);
  const [releaseFilters, setReleaseFilters] = useState(() => {
    try { return sanitizeReleaseFilters(JSON.parse(localStorage.getItem(RELEASE_FILTERS_KEY) || 'null')); }
    catch { return { ...DEFAULT_RELEASE_FILTERS }; }
  });
  useEffect(() => {
    try { localStorage.setItem(RELEASE_FILTERS_KEY, JSON.stringify(sanitizeReleaseFilters(releaseFilters))); }
    catch { /* Storage can be unavailable; keep filters usable in memory. */ }
  }, [releaseFilters]);
  const releaseMetadata = useMemo(() => new Map(rows.map(r => [r, releaseComparison(r).metadata])), [rows]);
  const preferenceMatches = useMemo(() => new Map(rows.map(r => [r, evaluateSearchPreferences(r, releaseMetadata.get(r)!, sanitizeSearchPreferences(preferenceSettings.preferences))])), [rows, releaseMetadata, preferenceSettings.preferences]);
  const activeReleaseFilters = !!(releaseFilters.resolution || releaseFilters.codec || releaseFilters.voice || Number(releaseFilters.maxGiB) > 0);

  // Files-before-adding preview, opened from a row's menu.
  const [previewTarget, setPreviewTarget] = useState<{ row: MergedResult; source: ResolvedReleaseSource } | null>(null);
  const [showDownloadOptions, setShowDownloadOptions] = useState(false);

  const [history, setHistory] = useState<string[]>(loadHistory);

  const searchContentRef = useRef<HTMLDivElement>(null);
  const refineInput = useRef<HTMLInputElement>(null);
  const scrollParentRef = useRef<HTMLDivElement>(null);
  const scrollPosition = useRef(restored?.scrollTop ?? 0);
  const latestSession = useRef<SearchSession>(null!);
  latestSession.current = { query, term: lastSearch.current.term, rows, hasSearched, interrupted: loading,
    providerStats, sortKey, sortDesc, refine, minSeeds, hideDead, providerFilter,
    expandedGroups: [...expandedGroups], addCategoryId, addPaused, scrollTop: scrollPosition.current, capturedAt: Date.now() };
  useEffect(() => () => { searchSession.save({ ...latestSession.current, scrollTop: scrollPosition.current }); }, []);

  // Providers tab state
  const [showProviders, setShowProviders] = useState(false);
  const [providers, setProviders] = useState<SearchProvider[]>([]);
  const [providerListStatus, setProviderListStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [updatingProvider, setUpdatingProvider] = useState<string | null>(null);
  const [newProvider, setNewProvider] = useState({
    name: '', url: '', apiKey: '', username: '', password: '',
    type: 'jackett' as 'jackett' | 'torznab' | 'custom' | 'script', enabled: true
  });
  const [savingProvider, setSavingProvider] = useState(false);
  const [testingId, setTestingId] = useState<string | null>(null);
  const [testResult, setTestResult] = useState<{ id: string; success: boolean; message: string } | null>(null);
  const [recoverSource, setRecoverSource] = useState<string | null>(null), [sourceReturn, setSourceReturn] = useState<string | null>(null);
  useEffect(() => {
    if (!showProviders || !sourceReturn) return;
    const card = Array.from(document.querySelectorAll<HTMLElement>('[data-provider-card]')).find(el => el.dataset.providerCard === sourceReturn);
    card?.scrollIntoView({ block: 'nearest' }); card?.focus();
  }, [showProviders, sourceReturn, providers]);
  const [pythonStatus, setPythonStatus] = useState<PythonStatus | null>(null);
  const [checkingPython, setCheckingPython] = useState(false);
  // What the chosen script says about itself, when it says anything.
  const [manifest, setManifest] = useState<PluginManifest | null>(null);

  const checkPython = useCallback(async (force = false) => {
    setCheckingPython(true);
    try {
      setPythonStatus(await window.api.search.checkPython(force));
    } catch {
      setPythonStatus({ found: false });
    } finally {
      setCheckingPython(false);
    }
  }, []);

  const loadProviders = useCallback(async () => {
    setProviderListStatus(current => current === 'error' ? 'loading' : current);
    try {
      const list = await window.api.search.getProviders();
      setProviders(list);
      setProviderListStatus('ready');
    } catch (err) {
      setProviderListStatus('error');
      console.error('Failed to load providers:', err);
    }
  }, []);

  // Load providers on mount so the empty-state hint reflects whether any
  // provider is configured yet (no network — just reads the local store).
  useEffect(() => {
    loadProviders();
  }, [loadProviders]);

  const hasEnabledProvider = providers.some(p => p.enabled);
  const failedProviders = providerStats.filter(p => p.state === 'failed').length;
  const finishedWithoutResults = hasSearched && !loading && !rows.length && !error && !searchCancelled;
  const startingSearch = useRef(false);
  const earlyProgress = useRef<SearchProgress[]>([]);
  const requestVersion = useRef(0);
  const appendingPage = useRef(false);
  const acceptProgress = useCallback((progress: SearchProgress) => {
    if (progress.searchId !== searchIdRef.current) {
      if (startingSearch.current && earlyProgress.current.length < 100) earlyProgress.current.push(progress);
      return;
    }
    if (progress.stat) {
      const stat = progress.stat;
      const append = appendingPage.current;
      setProviderStats(prev => prev.map(s => (stat.providerId ? s.providerId === stat.providerId || (!s.providerId && s.name === stat.name) : s.name === stat.name) ? {
        ...stat, ...(append ? { count: s.count + stat.count, nextPage: stat.state === 'failed' ? s.nextPage : stat.nextPage } : {}),
      } : s));
    }
    if (progress.results?.length) setRows(prev => mergeResults(prev, progress.results!));
    if (progress.done) { searchIdRef.current = null; setLoading(false); }
  }, []);
  const attachSearch = (version: number, id: string) => {
    if (version !== requestVersion.current) { void window.api.search.cancel(id); return false; }
    startingSearch.current = false;
    searchIdRef.current = id;
    const pending = earlyProgress.current; earlyProgress.current = [];
    for (const progress of pending) acceptProgress(progress);
    return true;
  };

  // One subscription for the page's lifetime; messages for a superseded search
  // are dropped by id. Providers push as they finish rather than the whole
  // search waiting on its slowest member.
  useEffect(() => {
    return window.api.search.onProgress(acceptProgress);
  }, [acceptProgress]);

  const runSearch = async (refresh: boolean) => {
    const term = query.trim();
    if (!term) return;

    // Supersede anything still running, so its results can't land in this list.
    if (searchIdRef.current) {
      window.api.search.cancel(searchIdRef.current).catch(() => { /* best effort */ });
    }

    setLoading(true);
    setSearchCancelled(false);
    setSessionNotice(false); scrollPosition.current = 0; scrollParentRef.current?.scrollTo({ top: 0 });
    setError(null);
    setHasSearched(true);
    searchIdRef.current = null;
    setRows([]);
    setExpandedGroups(new Set());
    setComparisonKey(null);
    setProviderFilter(null);
    setProviderStats([]);
    setHistory(h => rememberQuery(h, term));
    lastSearch.current = { term };
    const version = ++requestVersion.current;
    startingSearch.current = true; earlyProgress.current = []; appendingPage.current = false;

    try {
      const { searchId, providers: names, providerIds } = await window.api.search.start(
        term,
        undefined,
        refresh
      );
      if (version !== requestVersion.current) { void window.api.search.cancel(searchId); return; }
      // Seed a pending row per provider so the strip shows who is still out.
      setProviderStats(names.map((name, index) => ({ name, providerId: providerIds?.[index], count: 0, ms: 0, state: 'pending' as const })));
      attachSearch(version, searchId);
      if (names.length === 0) setLoading(false);
    } catch (err: any) {
      if (version !== requestVersion.current) return;
      startingSearch.current = false;
      setError(err?.message || t('search.failed'));
      setLoading(false);
    }
  };

  const retryProvider = async (stat: ProviderStat) => {
    if (loading || !stat.providerId) return;
    setLoading(true);
    setSearchCancelled(false);
    setError(null);
    const version = ++requestVersion.current;
    startingSearch.current = true; earlyProgress.current = []; appendingPage.current = false;
    setProviderStats(prev => prev.map(s => s.providerId === stat.providerId ? { ...s, state: 'pending', error: undefined } : s));
    try {
      const result = await window.api.search.start(lastSearch.current.term, undefined, true, stat.providerId);
      if (!attachSearch(version, result.searchId)) return;
      if (!result.providers.length) setLoading(false);
    } catch (e) { if (version === requestVersion.current) { startingSearch.current = false; setLoading(false); setError(cleanError(e)); setProviderStats(prev => prev.map(s => s.providerId === stat.providerId ? { ...s, state: 'failed', error: cleanError(e) } : s)); } }
  };

  const loadMore = async (stat: ProviderStat) => {
    if (loading || !stat.nextPage) return;
    const version = ++requestVersion.current;
    startingSearch.current = true; earlyProgress.current = []; appendingPage.current = true;
    setLoading(true); setError(null);
    setSearchCancelled(false);
    try {
      const result = await window.api.search.more(stat.nextPage);
      if (!attachSearch(version, result.searchId)) return;
      if (!result.providers.length) setLoading(false);
    } catch (e) { if (version === requestVersion.current) { startingSearch.current = false; setLoading(false); setError(cleanError(e)); } }
  };
  const signInSource = async (id: string) => {
    setTestingId(id);
    try {
      const result = await window.api.search.login(id);
      setTestResult({ id, ...result });
      if (result.success && lastSearch.current.term && !loading) {
        const stat = providerStats.find(s => s.providerId === id);
        if (stat) await retryProvider(stat);
      }
    } catch (e) { setTestResult({ id, success: false, message: cleanError(e) }); await alert({ title: t('search.failedTitle'), message: <ErrorMessage error={e} details /> }); }
    finally { setTestingId(null); }
  };
  const connectRuTracker = async () => {
    setSavingProvider(true);
    try {
      const provider = await window.api.search.addProvider({ name: 'RuTracker', url: RUTRACKER_URL, type: 'rutracker', enabled: true });
      await loadProviders(); await signInSource(provider.id);
    } catch (e) { await alert({ title: t('search.failedTitle'), message: <ErrorMessage error={e} details /> }); }
    finally { setSavingProvider(false); }
  };

  const handleSearch = (e?: React.FormEvent) => {
    e?.preventDefault();
    runSearch(false);
  };

  const handleCancelSearch = () => {
    ++requestVersion.current; startingSearch.current = false; earlyProgress.current = [];
    const id = searchIdRef.current;
    if (id) window.api.search.cancel(id).catch(() => { /* best effort */ });
    searchIdRef.current = null;
    setLoading(false);
    setSearchCancelled(true);
    if (!rows.length) setHasSearched(false);
    setProviderStats(prev => prev.filter(s => s.state !== 'pending'));
  };

  // Abandon an in-flight search when the page goes away, so its providers (and
  // any python plugin among them) stop working on results nobody will see.
  useEffect(() => {
    return () => {
      ++requestVersion.current; startingSearch.current = false;
      if (searchIdRef.current) {
        window.api.search.cancel(searchIdRef.current).catch(() => { /* best effort */ });
      }
    };
  }, []);

  const handleDownload = async (result: MergedResult, selection?: {
    source: ResolvedReleaseSource;
    files: number[];
    options: Pick<AddDownloadRequest, 'categoryId' | 'paused' | 'savePath'>;
  }) => {
    const key = rowKey(result);
    if (pendingAdds.current.has(key)) return;
    pendingAdds.current.add(key);
    setDownloading(prev => new Set(prev).add(key));

    try {
      const source = selection?.source ?? await resolveReleaseSource(result);

      const added = await window.api.addDownload({
        ...source,
        name: result.title,
        ...(selection?.options ?? { categoryId: addCategoryId || undefined, paused: addPaused }),
        selectedFiles: selection?.files,
        searchSourceRefs: result.sourceRefs,
      });

      setDownloads(prev => [...prev.filter(d => d.id !== added.id), added]);
      setAddedIds(prev => new Map(prev).set(key, added.id));
      setLastAddedId(added.id);
      firstSteps.downloadAdded(added.id);
      const revision = ++historyRevision.current;
      void window.api.search.getDownloadHistory().then(history => {
        if (revision === historyRevision.current) setDownloadHistory(history);
      }).catch(() => { /* The download succeeded even if refreshing its history failed. */ });
    } catch (err) {
      if (selection) throw err;
      await alert({ title: t('search.failedTitle'), message: <ErrorMessage error={err} details /> });
    } finally {
      pendingAdds.current.delete(key);
      setDownloading(prev => {
        const next = new Set(prev);
        next.delete(key);
        return next;
      });
    }
  };

  const resolveReleaseSource = async (row: MergedResult): Promise<ResolvedReleaseSource> => {
    if (row.sourceRefs?.length) {
      const resolved = await window.api.search.resolveSource(row.sourceRefs);
      if (resolved?.sourceUri) return resolved;
    }
    if (row.magnetUri) return { sourceType: 'magnet', sourceUri: row.magnetUri };
    if (row.torrentUrl) return { sourceType: 'torrent_file', sourceUri: row.torrentUrl };
    throw new Error(t('search.noLink'));
  };
  const openReleaseFiles = async (row: MergedResult) => {
    const source = await resolveReleaseSource(row);
    setPreviewTarget({ row, source });
  };

  const handleCopyMagnet = async (result: MergedResult) => {
    const uri = result.magnetUri
      || (result.infoHash ? `magnet:?xt=urn:btih:${result.infoHash}&dn=${encodeURIComponent(result.title)}` : '');
    if (!uri) {
      await alert({ title: t('search.failedTitle'), message: t('search.noMagnet') });
      return;
    }
    try { await writeClipboardText(uri); }
    catch { await alert({ title: t('search.failedTitle'), message: t('common.copyFailed') }); }
  };

  /** Confirm out of the file picker: add with just the files that stayed ticked. */
  const handlePreviewConfirm = async (selectedIndices: number[], savePath?: string, options?: Pick<AddDownloadRequest, 'categoryId' | 'paused'>) => {
    if (!previewTarget) return;
    const { row, source } = previewTarget;
    await handleDownload(row, { source, files: selectedIndices, options: { categoryId: options?.categoryId, paused: options?.paused, savePath } });
    setPreviewTarget(null);
  };

  const rowMenuItems = (r: MergedResult) => {
    const items = [
      { key: 'preview', label: t('search.preview.title'), icon: <Icon name="file" size={14} />, onSelect: () => setDetailResult(r) },
      {
        key: 'compare', label: t('search.compare.details'), icon: <Icon name="list" size={14} />,
        onSelect: () => setComparisonKey(releaseGroups.find(group => group.releases.includes(r))?.key ?? null),
      },
      {
        key: 'files',
        label: t('search.row.selectFiles'),
        icon: <Icon name="list" size={14} />,
        onSelect: () => {
          void openReleaseFiles(r).catch(err => alert({ title: t('search.failedTitle'), message: <ErrorMessage error={err} details /> }));
        },
      },
      {
        key: 'magnet',
        label: t('search.row.copyMagnet'),
        icon: <Icon name="copy" size={14} />,
        onSelect: () => { void handleCopyMagnet(r); },
      },
    ];
    // The details URL comes from the indexer, so check the scheme here rather
    // than trusting it: main's window-open handler only shells out http(s), but
    // nothing untrusted should reach window.open in the first place.
    if (r.detailsUrl && /^https?:\/\//i.test(r.detailsUrl)) {
      items.push({
        key: 'details',
        label: t('search.row.openPage'),
        icon: <Icon name="external-link" size={14} />,
        // Opening a new window is intercepted in main and handed to the OS
        // browser — the same path the About page's GitHub link takes.
        onSelect: () => { window.open(r.detailsUrl, '_blank', 'noopener,noreferrer'); },
      });
    }
    return items;
  };

  /** Everything the toolbar controls, applied to the rows collected so far. */
  const visibleRows = useMemo(() => {
    const needle = refine.trim().toLowerCase();
    const filtered = rows.filter(r => {
      if (needle && !r.title.toLowerCase().includes(needle)) return false;
      if (hideDead && r.seeds === 0) return false;
      if (minSeeds > 0 && r.seeds < minSeeds) return false;
      if (providerFilter && !r.providers.includes(providerFilter)) return false;
      if (!matchesReleaseFilters(releaseMetadata.get(r)!, r.size, releaseFilters)) return false;
      return true;
    });

    const dir = sortDesc ? -1 : 1;
    return filtered.sort((a, b) => {
      if (preferenceSettings.ranked && preferencesActive) {
        const difference = preferenceMatches.get(b)!.score - preferenceMatches.get(a)!.score;
        if (difference) return difference;
      }
      switch (sortKey) {
        case 'size': return (a.size - b.size) * dir;
        case 'name': return a.title.localeCompare(b.title) * dir;
        case 'date': {
          const at = a.publishDate ? Date.parse(a.publishDate) : 0;
          const bt = b.publishDate ? Date.parse(b.publishDate) : 0;
          return ((at || 0) - (bt || 0)) * dir;
        }
        default: return (a.seeds - b.seeds) * dir;
      }
    });
  }, [rows, refine, hideDead, minSeeds, providerFilter, sortKey, sortDesc, releaseMetadata, releaseFilters, preferenceSettings.ranked, preferencesActive, preferenceMatches]);

  // Filter releases before grouping: a collapsed card cannot conceal a
  // release excluded by the user's filters. Keys survive progressive results.
  const releaseGroups = useMemo(() => groupReleases(visibleRows), [visibleRows]);
  const comparisonGroup = releaseGroups.find(group => group.key === comparisonKey);
  useEffect(() => { if (comparisonKey && !comparisonGroup) setComparisonKey(null); }, [comparisonKey, comparisonGroup]);
  const displayRows = useMemo<DisplayRow[]>(() => {
    if (!groupResults) return visibleRows.map(release => ({ key: rowKey(release), release, nested: false }));
    return releaseGroups.flatMap<DisplayRow>(group => {
      if (group.releases.length === 1) return [{ key: rowKey(group.releases[0]), release: group.releases[0], nested: false }];
      const header: DisplayRow = { key: group.key, group };
      return [header, ...(expandedGroups.has(group.key) ? group.releases.map(release => ({ key: rowKey(release), release, nested: true })) : [])];
    });
  }, [visibleRows, releaseGroups, groupResults, expandedGroups]);

  const toggleGroup = (key: string) => setExpandedGroups(previous => {
    const next = new Set(previous);
    if (next.has(key)) next.delete(key); else next.add(key);
    return next;
  });

  const toggleSort = (key: SortKey) => {
    setPreferenceSettings(previous => ({ ...previous, ranked: false }));
    if (key === sortKey) {
      setSortDesc(d => !d);
    } else {
      setSortKey(key);
      // Seeds, size and date read best largest-first; names read A→Z.
      setSortDesc(key !== 'name');
    }
  };

  // Only the rows in view are mounted — a broad query across several indexers
  // easily runs to a few thousand.
  const rowVirtualizer = useVirtualizer({
    count: displayRows.length,
    getScrollElement: () => scrollParentRef.current,
    estimateSize: () => 52,
    getItemKey: index => displayRows[index].key,
    overscan: 10,
    initialOffset: restored?.scrollTop ?? 0,
  });
  useLayoutEffect(() => { if (scrollParentRef.current) scrollParentRef.current.scrollTop = restored?.scrollTop ?? 0; }, [restored]);

  const handleAddProvider = async () => {
    if (!newProvider.name || !newProvider.url) return;
    setSavingProvider(true);
    try {
      await window.api.search.addProvider(newProvider);
      setNewProvider({ name: '', url: '', apiKey: '', username: '', password: '', type: 'jackett', enabled: true });
      await loadProviders();
    } catch (err: any) {
      await alert({ title: t('search.failedTitle'), message: <ErrorMessage error={err} details /> });
    } finally {
      setSavingProvider(false);
    }
  };

  const handleDeleteProvider = async (id: string) => {
    if (!(await confirm({ message: t('search.provider.removeConfirm'), danger: true }))) return;
    try {
      await window.api.search.removeProvider(id);
      await loadProviders();
    } catch (err: any) {
      await alert({ title: t('search.failedTitle'), message: <ErrorMessage error={err} details /> });
    }
  };

  const handleToggleProvider = async (id: string, enabled: boolean) => {
    if (updatingProvider) return;
    setUpdatingProvider(id);
    try {
      await window.api.search.updateProvider(id, { enabled });
      await loadProviders();
    } catch (err: any) {
      await alert({ title: t('search.failedTitle'), message: <ErrorMessage error={err} details /> });
    } finally {
      setUpdatingProvider(null);
    }
  };

  const handleBrowseScript = async () => {
    try {
      const res = await window.api.dialog.showOpenDialog({
        title: t('search.browse'),
        properties: ['openFile'],
        filters: [{ name: 'Python', extensions: ['py'] }],
      });
      if (!res.canceled && res.filePaths[0]) {
        const scriptPath = res.filePaths[0];
        setNewProvider(p => ({ ...p, url: scriptPath }));
        if (!pythonStatus) checkPython();

        // A plugin can describe itself; use it to fill the name and to say up
        // front which credentials it needs, instead of finding out when a
        // search fails.
        const found = await window.api.search.readManifest(scriptPath);
        setManifest(found);
        if (found?.name) setNewProvider(p => ({ ...p, name: p.name || found.name! }));
      }
    } catch (err) {
      console.error('Browse failed:', err);
    }
  };

  const handleTestProvider = async (id: string) => {
    setTestingId(id);
    setTestResult(null);
    try {
      const result = await window.api.search.testProvider(id);
      setTestResult({ id, ...result });
    } catch (err: any) {
      setTestResult({ id, success: false, message: err?.message || t('search.testFailed') });
    } finally {
      setTestingId(null);
    }
  };

  const filePicker = previewTarget && <TorrentFileSelector
    magnetUri={previewTarget.source.sourceType === 'magnet' ? previewTarget.source.sourceUri : undefined}
    torrentPath={previewTarget.source.sourceType === 'torrent_file' ? previewTarget.source.sourceUri : undefined}
    backdropClassName="release-file-picker-backdrop"
    allowCategory
    onConfirm={handlePreviewConfirm}
    downloadOptions={{ categoryId: addCategoryId, paused: addPaused }}
    onCancel={() => setPreviewTarget(null)}
  />;

  return (
    <div className="search-page">
      {recoverSource && <Modal title={t('search.recovery.title')} icon="settings" size="md" onClose={() => setRecoverSource(null)}>
        <p>{t('search.recovery.query')}: <strong>{lastSearch.current.term}</strong></p>
        <p>{t('search.recovery.keepResults')}</p>
        <RecoveryError key={recoverSource} error={providerStats.find(p => p.providerId === recoverSource)?.error}
          summary={providerStats.find(p => p.providerId === recoverSource)?.errorCode === 'auth' ? t('search.recovery.authCause') : providerStats.find(p => p.providerId === recoverSource)?.errorCode === 'captcha' ? t('search.recovery.captchaCause') : undefined} context={{
          object: providers.find(p => p.id === recoverSource)?.name ?? providerStats.find(p => p.providerId === recoverSource)?.name ?? recoverSource,
          actions: [
            ...(['auth', 'captcha'].includes(providerStats.find(p => p.providerId === recoverSource)?.errorCode ?? '') ? [{ id: 'login', label: t('search.connection.login'), disabled: loading || testingId === recoverSource, run: () => signInSource(recoverSource) }] : []),
            { id: 'test', label: t('search.recovery.test'), disabled: !!testingId, run: () => handleTestProvider(recoverSource) },
            { id: 'settings', label: t('search.recovery.settings'), run: () => { setSourceReturn(recoverSource); setRecoverSource(null); setShowProviders(true); void loadProviders(); } },
            { id: 'retry', label: t('search.recovery.retryOnly'), kind: 'retry', disabled: loading || !!testingId, run: async () => { const stat = providerStats.find(p => p.providerId === recoverSource); if (stat) { setRecoverSource(null); await retryProvider(stat); } } },
          ],
        }} />
        {testResult?.id === recoverSource && <p role="status">{testResult.success ? testResult.message : <ErrorMessage error={testResult.message} />}</p>}
      </Modal>}
      {sessionNotice && <div className="search-session-notice" role="status"><span>{t(restored?.interrupted ? 'search.session.interrupted' : 'search.session.restored')}{restored?.truncated && <> · {t('search.session.limited')}</>}</span><Button size="sm" variant="secondary" disabled={loading || !query.trim()} onClick={() => { void runSearch(true); }}>{t('search.session.refresh')}</Button><Button size="sm" variant="ghost" onClick={() => setSessionNotice(false)} aria-label={t('common.close')}><Icon name="x" size={14} /></Button></div>}
      <div className="page-header">
        <GlassRefraction strength={1.2} scrollBackdrop={searchContentRef} />
        <h1 className="page-title">
          <Icon name="search" size={22} />
          {t('search.title')}
        </h1>
        <div className="search-header-actions">
          {!showProviders && downloadHistory.length > 0 && <Button
            variant="ghost" size="sm" loading={clearingDownloadHistory}
            onClick={clearDownloadHistory} icon={<Icon name="trash" size={14} />}
          >{t('search.downloadHistory.clear')}</Button>}
          <button
            type="button"
            className={`tab-btn ${showProviders ? 'active' : ''}`}
            aria-pressed={showProviders}
            onClick={() => { setShowProviders(!showProviders); if (!showProviders) loadProviders(); }}
          >
            <Icon name="settings" size={16} />
            {t('search.providers')}
          </button>
        </div>
      </div>

      {!showProviders ? (
        <div className="page-content" ref={searchContentRef}>
          {/* Search form */}
          <form className="search-form" onSubmit={handleSearch}>
            <div className="search-input-row">
              <SearchQueryInput value={query} onChange={setQuery} history={history} />
              {loading ? (
                <Button
                  variant="secondary"
                  type="button"
                  onClick={handleCancelSearch}
                  icon={<Icon name="x" size={16} />}
                >
                  {t('search.cancel')}
                </Button>
              ) : (
                <Button
                  variant="primary"
                  type="submit"
                  disabled={!query.trim()}
                  icon={<Icon name="search" size={16} />}
                >
                  {t('search.btn')}
                </Button>
              )}
            </div>
          </form>

          {/* Who answered, who is still out, and who failed — a dead indexer
              used to be indistinguishable from "nothing found". */}
          {providerStats.length > 0 && (
            <div className="search-sources">
            <p className="search-source-summary" role="status">{t('search.recovery.summary').replace('{ok}', String(providerStats.filter(s => s.state === 'ok').length)).replace('{failed}', String(failedProviders)).replace('{pending}', String(providerStats.filter(s => s.state === 'pending').length))}</p>
            <div className="provider-strip">
              {providerStats.map(s => (<div className="provider-status-group" key={s.providerId || s.name}>
                <button
                  key={s.name}
                  type="button"
                  className={`provider-stat ${s.state} ${providerFilter === s.name ? 'filtered' : ''}`}
                  aria-pressed={s.state === 'ok' ? providerFilter === s.name : undefined}
                  title={s.error ? readableError(s.error) : (s.state === 'ok' ? `${s.count} · ${s.ms}ms` : undefined)}
                  disabled={s.state === 'failed' ? loading || !s.providerId : s.state !== 'ok' || s.count === 0}
                  onClick={() => s.state === 'failed' ? void retryProvider(s) : setProviderFilter(f => (f === s.name ? null : s.name))}
                >
                  {s.state === 'pending' && <span className="spinner spinner-xs" />}
                  {s.state === 'ok' && <Icon name="check" size={12} />}
                  {s.state === 'failed' && <><Icon name="refresh" size={12} /><span>{t('search.connection.retry')}</span></>}
                  <span className="provider-stat-name">{s.name}</span>
                  {s.state === 'ok' && <span className="provider-stat-count">{s.count}</span>}
                </button>
                {s.nextPage && <Button variant="secondary" size="sm" disabled={loading} onClick={() => loadMore(s)}>{t('search.more')} · {s.name}</Button>}
                {s.state === 'failed' && ['auth', 'captcha'].includes(s.errorCode ?? '') && s.providerId && <Button variant="secondary" size="sm" disabled={loading || testingId === s.providerId} onClick={() => signInSource(s.providerId!)}>{t('search.connection.login')}</Button>}
                {s.state === 'failed' && s.providerId && <Button variant="secondary" size="sm" onClick={() => { setTestResult(null); setRecoverSource(s.providerId!); }}>{t('search.recovery.open')}</Button>}
              </div>))}
            </div>
            </div>
          )}

          {/* Error */}
          {error && (
            <div className="search-error" role="alert">
              <Icon name="alert-circle" size={16} />
              <ErrorMessage error={error} />
            </div>
          )}

          {loading && rows.length === 0 && <div className="search-state" role="status">
            <span className="search-state-icon"><span className="spinner" aria-hidden="true" /></span>
            <div>
              <h3>{t('search.state.loading.title')}</h3>
              <p>{t('search.state.loading.detail')}</p>
            </div>
          </div>}

          {searchCancelled && <div className="search-state search-state-compact" role="status">
            <span className="search-state-icon"><Icon name="x" size={18} /></span>
            <div><h3>{t('search.cancelled')}</h3><p>{t('search.state.cancelled.detail')}</p></div>
          </div>}

          {!loading && failedProviders > 0 && !searchCancelled && !error &&
            <div className="search-state search-state-warning" role="status">
              <span className="search-state-icon"><Icon name="alert-triangle" size={20} /></span>
              <div>
                <h3>{t(rows.length ? 'search.state.partial.title' : 'search.recovery.incompleteEmpty')}</h3>
                <p>{t(rows.length ? 'search.state.partial.detail' : 'search.state.incomplete.detail')}</p>
              </div>
            </div>
          }

          {/* Empty-state hint: differs depending on whether a provider is ready */}
          {!loading && !hasSearched && !searchCancelled && (
            <div className="search-hint">
              <Icon name={hasEnabledProvider ? 'search' : 'info'} size={40} />
              <h3>{hasEnabledProvider ? t('search.hint.ready.title') : t('search.hint.title')}</h3>
              <p>{hasEnabledProvider ? t('search.hint.ready.desc') : t('search.hint.desc')}</p>
              <Button
                variant={hasEnabledProvider ? 'ghost' : 'primary'}
                onClick={() => { setShowProviders(true); loadProviders(); }}
                icon={<Icon name="settings" size={16} />}
              >
                {hasEnabledProvider ? t('search.hint.ready.open') : t('search.hint.open')}
              </Button>
            </div>
          )}

          {/* Results */}
          {finishedWithoutResults && failedProviders === 0 && <div className="search-state" role="status">
            <span className="search-state-icon"><Icon name="search" size={20} /></span>
            <div>
              <h3>{t(providerStats.length || hasEnabledProvider ? 'search.noResults.title' : 'search.hint.title')}</h3>
              <p>{t(providerStats.length || hasEnabledProvider ? 'search.noResults.desc' : 'search.hint.desc')}</p>
            </div>
            {!providerStats.length && !hasEnabledProvider && <Button variant="secondary" size="sm"
              onClick={() => { setShowProviders(true); void loadProviders(); }}>{t('search.hint.open')}</Button>}
          </div>}

          {rows.length > 0 && (
            <div className="search-results">
              <section className="search-results-tools" aria-label={t('search.controls')}>
              <GlassRefraction variant="panel" strength={.65} />
              <div className="search-results-header">
                <div className="search-results-heading">
                <span className="search-result-count">
                  {visibleRows.length === rows.length
                    ? `${rows.length} ${t('search.results')}`
                    : `${visibleRows.length} / ${rows.length} ${t('search.results')}`}
                  {/* Repeating a query inside the cache window replays the last
                      answer; this asks the indexers again. */}
                  <button
                    type="button"
                    className="results-refresh"
                    title={t('search.refresh')}
                    disabled={loading}
                    onClick={() => runSearch(true)}
                  >
                    <Icon name="refresh-cw" size={13} />
                  </button>
                </span>
                <Button variant="secondary" size="sm" icon={<Icon name="settings" size={14} />}
                  aria-expanded={showDownloadOptions} aria-controls="search-download-options"
                  onClick={() => setShowDownloadOptions(value => !value)}>{t('search.downloadOptions')}</Button>
                </div>
                {/* Governs what the Download button on every row below does. */}
                {showDownloadOptions && <div className="results-add-options" id="search-download-options">
                  <label className="search-add-field"><span title={t('search.addToHint')}>{t('search.addTo')}</span>
                  <CategorySelect
                    value={addCategoryId}
                    onChange={setAddCategoryId}
                    className="add-category-select"
                  />
                  </label>
                  <label className="search-add-field"><span>{t('search.addPaused')}</span>
                  <InheritedBooleanSelect value={addPaused} onChange={setAddPaused} label={t('search.addPaused')}
                    yes={t('category.defaults.paused')} no={t('category.defaults.active')} />
                  </label>
                  <DownloadDefaultsPreview compact categoryId={addCategoryId} paused={addPaused} />
                </div>}
              </div>

              {/* Narrowing the list that arrived, without asking the indexers again. */}
              <div className="results-filters">
                <div className="refine-wrap">
                  <Icon name="filter" size={14} />
                  <input
                    ref={refineInput}
                    type="text"
                    className="refine-input"
                    aria-label={t('search.refine')}
                    placeholder={t('search.refine')}
                    value={refine}
                    onChange={e => setRefine(e.target.value)}
                  />
                  {refine && (
                    <button type="button" className="refine-clear" aria-label={t('downloads.clearSearch')}
                      onClick={() => { setRefine(''); refineInput.current?.focus(); }}>
                      <Icon name="x" size={12} />
                    </button>
                  )}
                </div>
                <label className="min-seeds">
                  {t('search.minSeeds')}
                  <NumberInput
                    min="0"
                    className="min-seeds-input"
                    value={minSeeds || ''}
                    onValueChange={value => setMinSeeds(Math.max(0, parseInt(value) || 0))}
                  />
                </label>
                <button
                  type="button"
                  className={`filter-toggle ${hideDead ? 'active' : ''}`}
                  role="switch"
                  aria-checked={hideDead}
                  onClick={() => setHideDead(v => !v)}
                >
                  {t('search.hideDead')}
                </button>
                <button type="button" className={`filter-toggle ${groupResults ? 'active' : ''}`}
                  aria-pressed={groupResults} aria-label={t('search.group.toggle')} title={t('search.group.hint')} onClick={() => setGroupResults(value => !value)}>
                  {t('search.group.compact')}
                </button>
                {providerFilter && (
                  <button type="button" className="filter-chip-clear" onClick={() => setProviderFilter(null)}>
                    <Icon name="x" size={12} /> {providerFilter}
                  </button>
                )}
              </div>

              <div className="search-extra-filters">
              <SearchPreferencesPanel value={preferenceSettings.preferences} ranked={preferenceSettings.ranked}
                onChange={preferences => setPreferenceSettings(previous => ({ ...previous, preferences }))}
                onRankedChange={ranked => setPreferenceSettings(previous => ({ ...previous, ranked }))} />
              <details className="release-filters" open={activeReleaseFilters || undefined}>
                <summary>{t('search.media.title')}{activeReleaseFilters && <span className="release-filter-status">{t('search.media.active')}</span>}</summary>
                <div className="release-filter-fields">
                  <label>{t('search.media.resolution')}
                    <Select value={releaseFilters.resolution} onChange={value => setReleaseFilters(f => ({...f, resolution:value}))}
                      ariaLabel={t('search.media.resolution')} options={[{ value: '', label: t('search.media.any') }, ...RESOLUTIONS.map(value => ({ value, label: value }))]} />
                  </label>
                  <label>{t('search.media.codec')}
                    <Select value={releaseFilters.codec} onChange={value => setReleaseFilters(f => ({...f, codec:value}))}
                      ariaLabel={t('search.media.codec')} options={[{ value: '', label: t('search.media.any') }, ...CODECS.map(value => ({ value, label: value }))]} />
                  </label>
                  <label>{t('search.media.voice')}
                    <Select value={releaseFilters.voice} onChange={value => setReleaseFilters(f => ({...f, voice:value}))}
                      ariaLabel={t('search.media.voice')} options={[{ value: '', label: t('search.media.any') }, ...VOICES.map(value => ({ value, label: t(`search.media.voice${value}`) }))]} />
                  </label>
                  <label>{t('search.media.maxSize')}
                    <NumberInput className="form-input" min="0" step="0.1" placeholder={t('search.media.unlimited')} value={releaseFilters.maxGiB}
                      onValueChange={value => setReleaseFilters(f => ({...f,maxGiB:value}))} />
                  </label>
                </div>
                <div className="release-filter-footer">
                  <label><input type="checkbox" checked={releaseFilters.includeUnknown} onChange={e => setReleaseFilters(f => ({...f,includeUnknown:e.target.checked}))} />{t('search.media.unknown')}</label>
                  <button className="btn btn-ghost btn-sm" type="button" onClick={() => setReleaseFilters({...DEFAULT_RELEASE_FILTERS})}>{t('search.media.reset')}</button>
                </div>
                <p>{t('search.media.hint')}</p>
              </details>
              </div>
              {groupResults && <p className="release-groups-hint">
                {t('search.group.count')}: {releaseGroups.length} · {t('search.group.hint')}
              </p>}
              </section>

              {visibleRows.length === 0 && !loading ? (
                <div className="search-state search-state-compact" role="status">
                  <span className="search-state-icon"><Icon name="filter" size={18} /></span>
                  <div><h3>{t('search.state.filtered.title')}</h3></div>
                  <Button variant="secondary" size="sm" onClick={() => {
                    setRefine(''); setMinSeeds(0); setHideDead(false); setProviderFilter(null);
                    setReleaseFilters({ ...DEFAULT_RELEASE_FILTERS });
                  }}>{t('views.clearFilters')}</Button>
                </div>
              ) : <div className="results-table">
                <div className="results-thead">
                  <button type="button" className="results-th name-col sortable" onClick={() => toggleSort('name')}>
                    {t('table.name')}
                    {sortKey === 'name' && <Icon name={sortDesc ? 'chevron-down' : 'chevron-up'} size={12} />}
                  </button>
                  <button type="button" className="results-th size-col sortable" onClick={() => toggleSort('size')}>
                    {t('table.size')}
                    {sortKey === 'size' && <Icon name={sortDesc ? 'chevron-down' : 'chevron-up'} size={12} />}
                  </button>
                  <button type="button" className="results-th seeds-col sortable" onClick={() => toggleSort('seeds')}>
                    S/L
                    {sortKey === 'seeds' && <Icon name={sortDesc ? 'chevron-down' : 'chevron-up'} size={12} />}
                  </button>
                  <button type="button" className="results-th age-col sortable" onClick={() => toggleSort('date')}>
                    {t('search.col.age')}
                    {sortKey === 'date' && <Icon name={sortDesc ? 'chevron-down' : 'chevron-up'} size={12} />}
                  </button>
                  <div className="results-th provider-col">{t('search.col.provider')}</div>
                  <div className="results-th action-col"></div>
                </div>

                {/* Only the rows in view are mounted. */}
                <div className="results-scroll" ref={scrollParentRef} onScroll={event => { scrollPosition.current = event.currentTarget.scrollTop; }}>
                  <div className="results-virtual" style={{ height: `${rowVirtualizer.getTotalSize()}px` }}>
                    {rowVirtualizer.getVirtualItems().map(virtualRow => {
                      const item = displayRows[virtualRow.index];
                      if ('group' in item) {
                        const group = item.group;
                        const qualities = RESOLUTIONS.filter(quality => group.releases.some(release => releaseMetadata.get(release)?.resolutions.includes(quality)));
                        const expanded = expandedGroups.has(group.key);
                        return <div key={virtualRow.key} className="release-group-row"
                          style={{ position: 'absolute', top: 0, left: 0, width: '100%', transform: `translateY(${virtualRow.start}px)` }}>
                          <button type="button" className="release-group-toggle" aria-expanded={expanded}
                            aria-label={`${group.title}, ${t('search.group.variants')}: ${group.releases.length}`} onClick={() => toggleGroup(group.key)}>
                          <Icon name={expanded ? 'chevron-down' : 'chevron-right'} size={16} />
                          <span className="release-group-name">
                            <span className="result-title" title={group.title}>{group.title}</span>
                            <span className="release-group-meta">{[group.year, group.episode, ...qualities].filter(Boolean).join(' · ')}</span>
                          </span>
                          <span className="release-group-count" title={`${t('search.group.variants')}: ${group.releases.length}`}>{group.releases.length}</span>
                          </button>
                          <Button className="release-compare-button" size="sm" variant="secondary" onClick={() => setComparisonKey(group.key)}>{t('search.compare.open')}</Button>
                        </div>;
                      }
                      const r = item.release;
                      const key = rowKey(r);
                      const downloadState = resultDownloadState(r);
                      const exactActive = downloadState?.state === 'inDownloads' || downloadState?.state === 'downloaded';
                      const showDownload = exactActive ? showDownloadFor(r) : undefined;
                      const preferenceMatch = preferenceMatches.get(r)!;
                      const preferenceReason = preferenceMatch.matched.map(criterion => ({
                        resolution: `${t('search.media.resolution')}: ${preferenceSettings.preferences.resolution}`,
                        voice: `${t('search.media.voice')}: ${preferenceSettings.preferences.voice}`,
                        language: `${t('search.preferences.language')}: ${t(preferenceSettings.preferences.language === 'ru' ? 'search.preferences.ru' : 'search.preferences.en')}`,
                        maxGiB: `${t('search.media.maxSize')}: ≤ ${preferenceSettings.preferences.maxGiB}`,
                        minSeeds: `${t('search.minSeeds')}: ≥ ${preferenceSettings.preferences.minSeeds}`,
                      })[criterion]).join(' · ');
                      const chips = releaseChips(releaseMetadata.get(r)!);
                      return (
                        <div
                          key={virtualRow.key}
                          className={`results-row ${item.nested ? 'release-variant' : ''} ${exactActive ? 'added' : ''}`}
                          style={{
                            position: 'absolute',
                            top: 0,
                            left: 0,
                            width: '100%',
                            transform: `translateY(${virtualRow.start}px)`,
                          }}
                        >
                          <div className="results-td name-col">
                            <button type="button" className="result-title result-title-button" title={r.title} aria-label={`${t('search.preview.title')}: ${r.title}`} onClick={() => setDetailResult(r)}>{r.title}</button>
                            <span className="result-tags">
                              {downloadState && (downloadState.state === 'removed' || downloadState.state === 'possible') && <span
                                className={`result-chip search-history-badge ${downloadState.state}`}
                                title={t(downloadState.state === 'possible'
                                  ? `search.state.possibleHint.${downloadState.previousState}` : 'search.state.removedHint')}
                              >{t(downloadState.state === 'removed' ? 'search.state.removed' : 'search.state.possible')}</span>}
                              {preferencesActive && preferenceMatch.score > 0 && <span className="result-chip preference-match" title={`${preferenceReason}. ${t('search.preferences.unknown')}: ${preferenceMatch.unknown.length}. ${t('search.preferences.metadataHint')}`}>
                                {t('search.preferences.matches')} {preferenceMatch.score}/{preferenceMatch.total}
                              </span>}
                              {r.freeleech && <span className="result-chip freeleech">FL</span>}
                              {chips.map(chip => (
                                <span key={chip} className="result-chip" title={t('search.media.fromTitle')}>{chip}</span>
                              ))}
                              {r.category && <span className="result-category">{r.category}</span>}
                            </span>
                            <span className="release-mobile-details">
                              {formatBytes(r.size)} · S/L {r.seeds}/{r.leechers} · {r.indexers[0] || r.providers[0]}
                            </span>
                          </div>
                          <div className="results-td size-col">{formatBytes(r.size)}</div>
                          <div className="results-td seeds-col">
                            <span className={`seeds ${r.seeds === 0 ? 'dead' : ''}`}>{r.seeds}</span>
                            <span className="sep">/</span>
                            <span className="leechers">{r.leechers}</span>
                          </div>
                          <div className="results-td age-col">{formatAge(r.publishDate)}</div>
                          <div className="results-td provider-col">
                            {/* The indexer behind an aggregator is what actually
                                identifies the row; the provider is the fallback. */}
                            <span className="provider-badge" title={r.providers.join(', ')}>
                              {r.indexers[0] || r.providers[0]}
                            </span>
                            {r.sourceCount > 1 && (
                              <span className="dupe-badge" title={[...r.providers, ...r.indexers].join(', ')}>
                                +{r.sourceCount - 1}
                              </span>
                            )}
                          </div>
                          <div className="results-td action-col">
                            {showDownload ? (
                              <button type="button" className="added-badge search-show-added" onClick={showDownload}
                                title={t('search.added.show')} aria-label={`${t('search.added.show')} · ${r.title}`}>
                                <Icon name="download" size={14} />{t(downloadState?.state === 'downloaded' ? 'search.state.downloaded' : 'search.state.inDownloads')}
                              </button>
                            ) : exactActive ? (
                              <span className="added-badge" title={t(downloadState?.state === 'downloaded' ? 'search.state.downloadedHint' : 'search.state.inDownloadsHint')}>
                                <Icon name={downloadState?.state === 'downloaded' ? 'check' : 'download'} size={14} />
                                {t(downloadState?.state === 'downloaded' ? 'search.state.downloaded' : 'search.state.inDownloads')}
                              </span>
                            ) : (
                              <>
                                <Button
                                  variant="primary"
                                  size="sm"
                                  loading={downloading.has(key)}
                                  disabled={downloading.has(key) || (!r.magnetUri && !r.torrentUrl && !r.sourceRefs?.length)}
                                  onClick={() => handleDownload(r)}
                                  icon={<Icon name="download" size={14} />}
                                >
                                  {t('search.download')}
                                </Button>
                                <DropdownMenu
                                  items={rowMenuItems(r)}
                                  portal
                                  renderTrigger={({ open, toggle }) => (
                                    <button type="button" className="row-menu-btn" aria-haspopup="menu" aria-expanded={open} onClick={toggle} title={t('search.row.more')}>
                                      <Icon name="more-horizontal" size={14} />
                                    </button>
                                  )}
                                />
                              </>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>}
            </div>
          )}

        </div>
      ) : (
        /* Providers settings panel */
        <div className="page-content providers-panel" ref={searchContentRef}>
          {sourceReturn && <div className="search-source-return"><span>{t('search.recovery.query')}: {lastSearch.current.term}</span><Button variant="primary" disabled={loading} onClick={() => { setShowProviders(false); setSourceReturn(null); }}>{t('search.recovery.return')}</Button><Button variant="secondary" disabled={loading || !!testingId} onClick={() => { const stat = providerStats.find(s => s.providerId === sourceReturn); setShowProviders(false); setSourceReturn(null); if (stat) void retryProvider(stat); }}>{t('search.recovery.returnRetry')}</Button></div>}
          <div className="providers-section">
            <div className="providers-heading">
              <span className="search-state-icon"><Icon name="settings" size={20} /></span>
              <div>
                <h2>{t('search.providers.title')}</h2>
                <p className="providers-desc">{t('search.providers.desc')}</p>
              </div>
            </div>

            <div className="providers-layout">
            <div className="providers-existing">
            {/* Provider list */}
            {providerListStatus === 'error' && <div className="search-state search-state-warning">
              <div role="alert">{t('search.providers.loadFailed')}</div>
              <Button variant="secondary" size="sm" onClick={() => void loadProviders()}>{t('common.retry')}</Button>
            </div>}
            {providerListStatus === 'loading' && <div className="search-state search-state-compact" role="status">
              <span className="spinner spinner-xs" aria-hidden="true" />{t('search.providers.loading')}
            </div>}
            {providerListStatus === 'ready' && providers.length === 0 && (
              <div className="providers-empty">{t('search.providers.empty')}</div>
            )}
            {providers.length > 0 && (
              <div className="providers-list">
                {providers.map(p => (
                  <div key={p.id} tabIndex={-1} data-provider-card={p.id} className={`provider-card ${!p.enabled ? 'disabled' : ''}`}>
                    <div className="provider-info">
                      <h3 className="provider-name">{p.name}</h3>
                      <div className="provider-url" title={p.url}>{p.url}</div>
                      <span className={`provider-type-badge ${p.type}`}>
                        {p.builtIn || p.type === 'rutracker' ? t('search.type.builtIn') :
                          p.type === 'custom' || p.type === 'script' ? t(`search.type.${p.type}`) : p.type}
                      </span>
                    </div>
                    <div className="provider-actions">
                      <button
                        type="button"
                        className={`toggle-btn provider-toggle ${p.enabled ? 'on' : 'off'}`}
                        role="switch"
                        aria-checked={p.enabled}
                        aria-label={p.name}
                        disabled={updatingProvider !== null}
                        onClick={() => handleToggleProvider(p.id, !p.enabled)}
                        title={p.enabled ? t('search.disable') : t('search.enable')}
                      >
                        <Icon name={p.enabled ? 'eye' : 'eye-off'} size={14} />
                        {t(p.enabled ? 'search.provider.enabled' : 'search.provider.disabled')}
                      </button>
                      <Button
                        variant="ghost"
                        size="sm"
                        loading={testingId === p.id}
                        disabled={testingId !== null && testingId !== p.id}
                        onClick={() => handleTestProvider(p.id)}
                        icon={<Icon name="zap" size={14} />}
                      >
                        {t('search.test')}
                      </Button>
                      {!p.builtIn && (
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => handleDeleteProvider(p.id)}
                          aria-label={`${t('common.delete')} · ${p.name}`}
                          icon={<Icon name="trash" size={14} />}
                        />
                      )}
                    </div>
                    {testResult?.id === p.id && (
                      <div role="status" className={`test-result ${testResult.success ? 'success' : 'error'}`}>
                        <Icon name={testResult.success ? 'check-circle' : 'x-circle'} size={14} />
                        {testResult.success ? testResult.message : <ErrorMessage error={testResult.message} />}
                      </div>
                    )}
                    <ProviderConnectionSettings provider={p} onConnectionChange={() => setTestResult(current => current?.id === p.id ? null : current)} />
                  </div>
                ))}
              </div>
            )}

            </div>
            <div className="providers-setup">
            <div className="rutracker-setup">
              <div><h3>RuTracker</h3><p>{t('search.rutracker.description')}</p></div>
              {providers.some(p => p.type === 'rutracker')
                ? <Button variant="secondary" loading={!!testingId} onClick={() => signInSource(providers.find(p => p.type === 'rutracker')!.id)}>{t('search.connection.login')}</Button>
                : <Button variant="primary" loading={savingProvider} onClick={connectRuTracker}>{t('search.rutracker.connect')}</Button>}
            </div>
            {/* Add new provider */}
            <details className="other-search-sources"><summary>{t('search.otherSources')}</summary>
            <div className="add-provider-form">
              <h3>{t('search.addProvider')}</h3>
              <div className="form-row">
                <input
                  type="text"
                  className="form-input"
                  placeholder={t('search.provider.name')}
                  value={newProvider.name}
                  onChange={e => setNewProvider(p => ({ ...p, name: e.target.value }))}
                />
                <Select
                  className="provider-type-select"
                  ariaLabel={t('search.provider.type')}
                  value={newProvider.type}
                  onChange={value => {
                    const type = value as typeof newProvider.type;
                    setNewProvider(p => ({ ...p, type }));
                    if (type === 'script' && !pythonStatus) checkPython();
                  }}
                  options={[
                    { value: 'jackett', label: 'Jackett' },
                    { value: 'torznab', label: 'Torznab (Prowlarr)' },
                    { value: 'custom', label: t('search.type.custom') },
                    { value: 'script', label: t('search.type.script') },
                  ]}
                />
              </div>
              <div className="form-row">
                <input
                  type={newProvider.type === 'script' ? 'text' : 'url'}
                  className="form-input"
                  placeholder={
                    newProvider.type === 'jackett'
                      ? 'http://localhost:9117'
                      : newProvider.type === 'torznab'
                      ? 'http://localhost:9696'
                      : newProvider.type === 'script'
                      ? 'C:\\plugins\\my-indexer.py'
                      : 'https://api.example.com/search?q={query}'
                  }
                  value={newProvider.url}
                  onChange={e => setNewProvider(p => ({ ...p, url: e.target.value }))}
                />
                {newProvider.type === 'script' ? (
                  <Button
                    variant="secondary"
                    type="button"
                    onClick={handleBrowseScript}
                    icon={<Icon name="folder" size={16} />}
                  >
                    {t('search.browse')}
                  </Button>
                ) : (
                  <input
                    type="text"
                    className="form-input api-key-input"
                    placeholder={t('search.provider.apiKey')}
                    value={newProvider.apiKey}
                    onChange={e => setNewProvider(p => ({ ...p, apiKey: e.target.value }))}
                  />
                )}
              </div>

              {/* Optional login for auth'd indexers (e.g. a RuTracker plugin).
                  Passed to script plugins as TH_USERNAME / TH_PASSWORD. */}
              {newProvider.type === 'script' && (
                <div className="form-row">
                  <input
                    type="text"
                    className="form-input"
                    placeholder={t('search.provider.login')}
                    autoComplete="off"
                    value={newProvider.username}
                    onChange={e => setNewProvider(p => ({ ...p, username: e.target.value }))}
                  />
                  <input
                    type="password"
                    className="form-input"
                    placeholder={t('search.provider.password')}
                    autoComplete="off"
                    value={newProvider.password}
                    onChange={e => setNewProvider(p => ({ ...p, password: e.target.value }))}
                  />
                </div>
              )}

              {/* What the plugin says about itself, when it says anything. */}
              {newProvider.type === 'script' && manifest && (
                <div className="plugin-manifest">
                  <Icon name="info" size={14} />
                  <span className="plugin-manifest-name">
                    {manifest.name || t('search.plugin.unnamed')}
                    {manifest.version && <span className="plugin-manifest-version"> v{manifest.version}</span>}
                  </span>
                  {manifest.description && <span className="plugin-manifest-desc">{manifest.description}</span>}
                  {manifest.requires.length > 0 && (
                    <span className="plugin-manifest-requires">
                      {t('search.plugin.requires')} {manifest.requires.join(', ')}
                    </span>
                  )}
                </div>
              )}

              {/* Python status — only relevant for script plugins */}
              {newProvider.type === 'script' && (
                <div className={`python-status ${pythonStatus?.found ? 'ok' : 'missing'}`}>
                  <Icon name={pythonStatus?.found ? 'check-circle' : 'alert-circle'} size={14} />
                  <span>
                    {checkingPython
                      ? t('search.python.checking')
                      : pythonStatus?.found
                      ? `${t('search.python.found')} ${pythonStatus.version || pythonStatus.path || ''}`
                      : t('search.python.missing')}
                  </span>
                  <button
                    type="button"
                    className="python-recheck"
                    disabled={checkingPython}
                    onClick={() => checkPython(true)}
                  >
                    {t('search.python.recheck')}
                  </button>
                </div>
              )}
              <Button
                variant="primary"
                loading={savingProvider}
                disabled={!newProvider.name || !newProvider.url}
                onClick={handleAddProvider}
                icon={<Icon name="plus" size={16} />}
              >
                {t('search.addProvider')}
              </Button>
            </div>

            {/* Help box */}
            <details className="provider-help">
              <summary>{t('search.guide.title')}</summary>
              <ul>
                <li><strong>Jackett:</strong> {t('search.guide.jackett')}</li>
                <li><strong>Prowlarr:</strong> {t('search.guide.prowlarr')}</li>
                <li><strong>{t('search.guide.customLabel')}:</strong> {t('search.guide.custom')}</li>
                <li><strong>{t('search.type.script')}:</strong> {t('search.guide.script')}</li>
              </ul>
            </details>
            </details>
            </div>
            </div>
          </div>
        </div>
      )}
      {lastAddedId && onShowDownload && <SearchDownloadNotice id={lastAddedId} onShow={onShowDownload} onDismiss={() => setLastAddedId(null)} />}
      {comparisonGroup && <ReleaseComparison group={comparisonGroup} onClose={() => setComparisonKey(null)} onDownload={handleDownload}
        onPreview={setDetailResult}
        showDownloadFor={showDownloadFor}
        downloadState={row => { const state = resultDownloadState(row)?.state; return { busy: downloading.has(rowKey(row)), added: state === 'inDownloads' || state === 'downloaded', completed: state === 'downloaded' }; }} />}
      {detailResult && <ReleaseDetailsModal key={rowKey(detailResult)} result={detailResult} onClose={() => setDetailResult(null)}
        busy={downloading.has(rowKey(detailResult))} added={['inDownloads', 'downloaded'].includes(resultDownloadState(detailResult)?.state ?? '')}
        showDownload={showDownloadFor(detailResult)}
        onDownload={async ref => { await handleDownload(ref ? { ...detailResult, sourceRefs: [ref] } : detailResult); }}
        onSelectFiles={ref => openReleaseFiles(ref ? { ...detailResult, sourceRefs: [ref] } : detailResult)}
        onSignIn={id => { setDetailResult(null); void signInSource(id); }} />}
      {filePicker && (releasePortal ? createPortal(filePicker, releasePortal) : filePicker)}
    </div>
  );
};

export default SearchPage;
