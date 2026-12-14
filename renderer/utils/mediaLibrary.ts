import { MEDIA_LIBRARY_BYTES, MEDIA_LIBRARY_LIMIT, MEDIA_LIBRARY_SOURCE_LIMIT, libraryKey, mergeMediaLibrary, normalizeMediaLibraryItem, normalizeMediaClassification,
  type MediaLibraryItem, type MediaLibrarySource, type MediaClassification } from '../../shared/media-library';
import type { Download } from '../../shared/types';
import type { WatchEntry } from '../../shared/watch-history';
import type { HistoryLibraryFiles } from '../../shared/history-playback';

export const MEDIA_LIBRARY_KEY = 'havvn.mediaLibrary.v1';
const EVENT = 'havvn:mediaLibrary';
export function readMediaLibrary(): { items: MediaLibraryItem[]; excluded: Set<string>; hidden: string[]; failed: boolean } {
  try {
    const text = localStorage.getItem(MEDIA_LIBRARY_KEY); if (!text) return { items: [], excluded: new Set(), hidden: [], failed: false };
    if (text.length * 2 > MEDIA_LIBRARY_BYTES) throw Error('Index limit');
    const raw = JSON.parse(text);
    if (raw.version !== 1 || !Array.isArray(raw.items) || raw.items.length > MEDIA_LIBRARY_LIMIT) throw Error('Invalid index');
    const items = raw.items.map(normalizeMediaLibraryItem);
    if (items.some((item: MediaLibraryItem | null) => !item) || new Set(items.map(libraryKey)).size !== items.length) throw Error('Invalid item');
    const keys: unknown = raw.excluded === undefined ? [] : raw.excluded;
    if (!Array.isArray(keys) || keys.some(key => typeof key !== 'string' || !key)) throw Error('Invalid exclusions');
    const excluded = new Set<string>(keys);
    const hidden = raw.hidden ?? [];
    if (!Array.isArray(hidden) || hidden.length > MEDIA_LIBRARY_LIMIT || hidden.some(key => typeof key !== 'string' || key.length > 9000)) throw Error('Invalid hidden media');
    return { items, excluded, hidden: [...new Set<string>(hidden)], failed: false };
  } catch { return { items: [], excluded: new Set(), hidden: [], failed: true }; }
}
function write(items: MediaLibraryItem[], excluded: ReadonlySet<string>, hidden: string[]): boolean {
  if (readMediaLibrary().failed) return false;
  const text = JSON.stringify({ version: 1, items, ...(excluded.size ? { excluded: [...excluded] } : {}), ...(hidden.length ? { hidden } : {}) });
  if (items.length > MEDIA_LIBRARY_LIMIT || text.length * 2 > MEDIA_LIBRARY_BYTES) return false;
  try { if (localStorage.getItem(MEDIA_LIBRARY_KEY) !== text) { localStorage.setItem(MEDIA_LIBRARY_KEY, text); window.dispatchEvent(new Event(EVENT)); } return true; } catch { return false; }
}
export function rememberMediaLibrary(sources: MediaLibrarySource[], history: WatchEntry[], now = Date.now()): boolean {
  const current = readMediaLibrary(); if (current.failed) return false;
  return write(mergeMediaLibrary(current.items, sources, history, now, current.excluded), current.excluded, current.hidden);
}
export function classifyLibraryItem(item: MediaLibraryItem, manual: MediaClassification | null): boolean {
  const current = readMediaLibrary(); if (current.failed) return false;
  const key = libraryKey(item);
  if (current.excluded.has(key)) return false;
  const value = manual === null ? null : normalizeMediaClassification(manual); if (manual !== null && !value) return false;
  if (!current.items.some(i => libraryKey(i) === key) && current.items.length >= MEDIA_LIBRARY_LIMIT && current.items.every(i => !!i.manual)) return false;
  const items = current.items.filter(i => libraryKey(i) !== key);
  const updated = { ...item }; delete updated.manual; if (value) updated.manual = value;
  items.unshift(updated); return write(items.slice(0, MEDIA_LIBRARY_LIMIT), current.excluded, current.hidden);
}
/** Remove the card and keep its identity excluded from history and source scans. */
export function removeLibraryItem(item: MediaLibraryItem): MediaLibraryItem | null {
  const current = readMediaLibrary();
  const key = libraryKey(item);
  if (current.failed || current.excluded.has(key)) return null;
  const saved = current.items.find(row => libraryKey(row) === key) ?? item;
  current.excluded.add(key);
  return write(current.items.filter(row => libraryKey(row) !== key), current.excluded, current.hidden) ? saved : null;
}
export function restoreLibraryItem(item: MediaLibraryItem): boolean {
  const current = readMediaLibrary();
  const key = libraryKey(item);
  if (current.failed) return false;
  if (!current.excluded.delete(key)) return true;
  return write([item, ...current.items.filter(row => libraryKey(row) !== key)].slice(0, MEDIA_LIBRARY_LIMIT), current.excluded, current.hidden);
}
export function hideMediaLibraryItem(item: MediaLibraryItem): boolean {
  const current = readMediaLibrary(); if (current.failed) return false;
  const key = libraryKey(item);
  if (current.hidden.includes(key)) return true;
  const items = current.items.length < MEDIA_LIBRARY_LIMIT && !current.items.some(row => libraryKey(row) === key)
    ? [...current.items, item] : current.items;
  return write(items, current.excluded, [key, ...current.hidden].slice(0, MEDIA_LIBRARY_LIMIT));
}
export function restoreHiddenMedia(): boolean {
  const current = readMediaLibrary();
  return !current.failed && write(current.items, current.excluded, []);
}
export function subscribeMediaLibrary(fn: () => void) {
  const storage = (event: StorageEvent) => { if (!event.key || event.key === MEDIA_LIBRARY_KEY) fn(); };
  window.addEventListener(EVENT, fn); window.addEventListener('storage', storage);
  return () => { window.removeEventListener(EVENT, fn); window.removeEventListener('storage', storage); };
}
/** At most three read-only requests at once; no directory walk or download activation. */
export async function scanMediaLibrary(downloads: Download[], history: WatchEntry[], filesFor: (id: string, limit: number) => Promise<HistoryLibraryFiles>, offset = 0, canceled = () => false) {
  const watched = new Set(history.map(entry => entry.identity));
  const candidates = downloads.filter(d => d.status !== 'removed').sort((a, b) => Number(watched.has(b.infoHash || b.id)) - Number(watched.has(a.infoHash || a.id)) || String(a.id).localeCompare(b.id));
  const selected = candidates.slice(offset, offset + MEDIA_LIBRARY_SOURCE_LIMIT), sources: MediaLibrarySource[] = [];
  let cursor = 0, found = 0, failures = 0, truncated = false;
  await Promise.all(Array.from({ length: Math.min(3, selected.length) }, async () => {
    while (cursor < selected.length && found < MEDIA_LIBRARY_LIMIT && !canceled()) {
      const download = selected[cursor++];
      try {
        const page = await filesFor(download.id, MEDIA_LIBRARY_LIMIT);
        const remaining = MEDIA_LIBRARY_LIMIT - found;
        const files = page.files.slice(0, remaining); found += files.length;
        truncated ||= page.truncated || files.length !== page.files.length;
        sources.push({ download, files, truncated: page.truncated || files.length !== page.files.length, checkedAt: Date.now() });
      } catch { failures++; }
    }
  }));
  return { sources, failures, limited: truncated || cursor < selected.length || offset + selected.length < candidates.length, nextOffset: offset + cursor, totalSources: candidates.length };
}
