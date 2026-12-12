import type { TorrentFile } from '../../shared/types';
import { classifyMediaKind, isImage } from '../../shared/media';
import type { IconName } from '../components/Icon';

export function torrentFileIcon(name: string): IconName {
  const kind = classifyMediaKind(name);
  if (kind === 'video') return 'film';
  if (kind === 'audio') return 'music';
  if (isImage(name)) return 'image';
  if (/\.(zip|rar|7z|tar|gz|bz2|xz)$/i.test(name)) return 'archive';
  if (/\.(pdf|docx?|txt|rtf|odt|srt|vtt|ass|nfo)$/i.test(name)) return 'file-text';
  return 'file';
}

export const torrentFileKey = (file: TorrentFile, position: number) => file.index ?? position;

/** Some engines omit indices. Capture the original position before filtering. */
export function filterTorrentFiles(files: TorrentFile[], query: string): TorrentFile[] {
  const term = query.trim().toLowerCase();
  if (!term) return files;
  const matches: TorrentFile[] = [];
  files.forEach((file, index) => {
    if (file.path.toLowerCase().includes(term) || file.name.toLowerCase().includes(term)) {
      matches.push(file.index == null ? { ...file, index } : file);
    }
  });
  return matches;
}

/** Identical polls should not invalidate the list and its size measurements. */
export function reconcileTorrentFiles(previous: TorrentFile[], incoming: TorrentFile[]): TorrentFile[] {
  let changed = previous.length !== incoming.length;
  const next = incoming.map((file, index) => {
    const old = previous[index];
    if (old && old.index === file.index && old.name === file.name && old.path === file.path
      && old.length === file.length && old.downloaded === file.downloaded
      && old.progress === file.progress && old.priority === file.priority) return old;
    changed = true;
    return file;
  });
  return changed ? next : previous;
}
