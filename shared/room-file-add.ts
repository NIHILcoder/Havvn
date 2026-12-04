import type { RoomState } from './types';

export interface RoomFileAddProgress {
  roomId: string;
  processed: number;
  total: number;
}

export interface RoomFileAddOptions {
  folderId?: string;
  folderName?: string;
  updateOf?: string;
}

export interface RoomFileAddCounts {
  added: number;
  failed: number;
  failedFiles?: Array<{ name: string; reason: string }>;
}

export interface RoomFileAddResult extends RoomFileAddCounts {
  state: RoomState;
}

export interface RoomShareableList {
  files: Array<{ path: string; name: string; size: number }>;
  truncated: boolean;
}
