import type { DownloadUndoError, DownloadUndoWarning } from './download-removal';

export interface ArchivedSeed {
  id: string;
  name: string;
  removedAt: number;
  totalSize: number;
}

export interface SeedingLibraryState {
  hiddenIds: string[];
  archived: ArchivedSeed[];
}

export type SeedRestoreMode = 'original' | 'locate' | 'paused';
export type SeedRestoreResult =
  | { kind: 'restored'; downloadId: string; warnings: DownloadUndoWarning[]; paused: boolean }
  | { kind: 'missing'; files: string[]; count: number; canPause: boolean }
  | { kind: 'cancelled' }
  | { kind: 'error'; error: DownloadUndoError };
