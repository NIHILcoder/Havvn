import type { Download } from '../../shared/types';
import { downloadIdentity, downloadUndoError, DownloadUndoFailure, type DownloadRemovalSnapshot, type DownloadUndoWarning } from '../../shared/download-removal';
import type { ArchivedSeed, SeedRestoreMode, SeedRestoreResult, SeedingLibraryState } from '../../shared/seeding-library';
import { prepareArchivedSeed } from '../torrent/download-removal';

interface StoredSeed extends ArchivedSeed {
  hash: string;
  protectedSnapshot: string;
}

export interface SeedingLibraryData {
  hiddenIds: string[];
  archived: StoredSeed[];
}

export interface SeedingLibraryStorage {
  read(): SeedingLibraryData;
  write(data: SeedingLibraryData): void;
  protect(plain: string): string;
  unprotect(cipher: string): string;
}

const MAX_ARCHIVE_BYTES = 64 * 1024 * 1024;
const MAX_ARCHIVES = 500;

export class SeedingLibrary {
  private restores = new Map<string, Promise<SeedRestoreResult>>();

  constructor(
    private storage: SeedingLibraryStorage,
    private downloads: () => Promise<Download[]>,
    private restoreSnapshot: (snapshot: DownloadRemovalSnapshot, keepPaused?: boolean) => Promise<{ warnings: DownloadUndoWarning[] }>,
    private changed: () => void,
  ) {}

  async state(): Promise<SeedingLibraryState> {
    const downloads = (await this.downloads()).filter(download => download.status !== 'removed');
    const liveIds = new Set(downloads.map(download => download.id));
    const liveHashes = new Set(downloads.map(downloadIdentity));
    const { hiddenIds, archived } = this.storage.read();
    return {
      hiddenIds: hiddenIds.filter(id => liveIds.has(id)),
      archived: archived.filter(item => !liveIds.has(item.id) && !liveHashes.has(item.hash))
        .map(({ id, name, removedAt, totalSize }) => ({ id, name, removedAt, totalSize })),
    };
  }

  async setHidden(id: string, hidden: boolean): Promise<void> {
    if (hidden && !(await this.downloads()).some(download => download.id === id && download.status === 'seeding')) {
      throw new DownloadUndoFailure('conflict');
    }
    const data = this.storage.read();
    const ids = new Set(data.hiddenIds);
    if (hidden) ids.add(id);
    else ids.delete(id);
    this.commit({ ...data, hiddenIds: [...ids] });
  }

  /** Write before removal. A staged snapshot is invisible while the torrent is still active. */
  stage(snapshot: DownloadRemovalSnapshot): (() => void) | undefined {
    const { download, metadata, files } = snapshot;
    const hash = downloadIdentity(download);
    if (!metadata || !hash || !files.length || download.progress < 1) return;
    const protectedSnapshot = this.storage.protect(JSON.stringify(snapshot));
    const data = this.storage.read();
    const old = data.archived.find(item => item.id === download.id || item.hash === hash);
    const entry = {
      id: download.id, name: download.name.slice(0, 240), removedAt: Date.now(), totalSize: download.totalSize,
      hash, protectedSnapshot,
    };
    const archived = [entry, ...data.archived.filter(item => item !== old)];
    if (archived.length > MAX_ARCHIVES || archived.reduce((sum, item) => sum + item.protectedSnapshot.length, 0) > MAX_ARCHIVE_BYTES) {
      throw new DownloadUndoFailure('too-large');
    }
    this.storage.write({ ...data, archived });
    return () => {
      const current = this.storage.read();
      const remaining = current.archived.filter(item => item.id !== entry.id);
      this.storage.write({ ...current, archived: old ? [old, ...remaining] : remaining });
    };
  }

  async hashOf(id: string): Promise<string | null> {
    const active = (await this.downloads()).find(download => download.id === id && download.status !== 'removed');
    return active ? downloadIdentity(active) : null;
  }

  removed(id: string, deleteFiles: boolean, hash: string | null): void {
    const current = this.storage.read();
    const hiddenIds = current.hiddenIds.filter(hiddenId => hiddenId !== id);
    const archived = deleteFiles ? current.archived.filter(item => item.id !== id && item.hash !== hash) : current.archived;
    if (hiddenIds.length !== current.hiddenIds.length || archived.length !== current.archived.length) {
      this.commit({ hiddenIds, archived });
    } else this.changed();
  }

  forget(id: string): void {
    if (this.restores.has(id)) throw new DownloadUndoFailure('conflict');
    this.dropEntry(id);
  }

  restore(id: string, mode: SeedRestoreMode, chooseDirectory: (original: string) => Promise<string | null>): Promise<SeedRestoreResult> {
    const ongoing = this.restores.get(id);
    if (ongoing) return ongoing;
    const work = this.performRestore(id, mode, chooseDirectory).finally(() => this.restores.delete(id));
    this.restores.set(id, work);
    return work;
  }

  private async performRestore(id: string, mode: SeedRestoreMode, chooseDirectory: (original: string) => Promise<string | null>): Promise<SeedRestoreResult> {
    try {
      const entry = this.storage.read().archived.find(item => item.id === id);
      if (!entry) return { kind: 'error', error: 'expired' };
      const active = await this.downloads();
      if (active.some(download => download.status !== 'removed' && (download.id === id || downloadIdentity(download) === entry.hash))) {
        return { kind: 'error', error: 'conflict' };
      }
      let snapshot: DownloadRemovalSnapshot;
      try { snapshot = JSON.parse(this.storage.unprotect(entry.protectedSnapshot)); }
      catch { throw new DownloadUndoFailure('storage'); }
      // Time spent in the archive should not consume the configured seed limit.
      if (snapshot.download.seedingStartedAt) {
        snapshot.download.seedingStartedAt += Math.max(0, Date.now() - entry.removedAt);
      } else snapshot.download.seedingStartedAt = Date.now();
      let directory = snapshot.download.savePath;
      if (mode === 'locate') {
        const selected = await chooseDirectory(directory);
        if (!selected) return { kind: 'cancelled' };
        directory = selected;
      }
      const inspected = await prepareArchivedSeed(snapshot, directory);
      if (!this.storage.read().archived.some(item => item.id === id && item.protectedSnapshot === entry.protectedSnapshot)) {
        return { kind: 'error', error: 'expired' };
      }
      if (inspected.missing.count && (mode !== 'paused' || !inspected.missing.canPause)) return { kind: 'missing', ...inspected.missing };
      const keepPaused = mode === 'paused';
      const { warnings } = await this.restoreSnapshot(inspected.snapshot, keepPaused);
      // The download record has committed. A failed archive cleanup can be retried
      // without duplicating the download, and active identities hide this entry.
      try { this.dropEntry(id); } catch { this.changed(); }
      const live = (await this.downloads().catch(() => [])).find(download => download.id === id);
      return { kind: 'restored', downloadId: id, warnings, paused: live?.status !== 'seeding' };
    } catch (error) {
      return { kind: 'error', error: downloadUndoError(error) };
    }
  }

  private dropEntry(id: string): void {
    const data = this.storage.read();
    this.commit({ ...data, archived: data.archived.filter(item => item.id !== id) });
  }

  private commit(data: SeedingLibraryData): void {
    this.storage.write(data);
    this.changed();
  }
}
