import type { RoomFile, RoomState, RoomTransfer } from '../../../shared/types';
import { wantAutoFetch } from '../../../shared/room-folders';
import { roomTransferView } from '../../../shared/room-transfer';

export interface FileSelectionGesture {
  range?: boolean;
  additive?: boolean;
  replace?: boolean;
}

/** Range endpoints are ids, so sorting/filtering cannot leave a stale index. */
export function selectRoomFiles(
  selected: ReadonlySet<string>, order: readonly string[], anchor: string | null,
  target: string, gesture: FileSelectionGesture = {},
): Set<string> {
  const end = order.indexOf(target);
  if (end < 0) return new Set(selected);
  if (gesture.replace && !gesture.range) return new Set([target]);
  const next = new Set(gesture.range && !gesture.additive ? [] : selected);
  if (gesture.range) {
    const start = anchor === null ? -1 : order.indexOf(anchor);
    for (const id of order.slice(start < 0 ? end : Math.min(start, end), start < 0 ? end + 1 : Math.max(start, end) + 1)) next.add(id);
  } else if (next.has(target)) next.delete(target);
  else next.add(target);
  return next;
}

type RoomFetchPreferences = Pick<RoomState, 'autoFetch' | 'folderFetch' | 'folders'>;

export function roomFileAutoFetch(room: RoomFetchPreferences, file: Pick<RoomFile, 'folderId'>): boolean {
  return wantAutoFetch(room.autoFetch, room.folderFetch, file.folderId, id => room.folders?.find(folder => folder.id === id)?.parentId);
}

/** Match the single-file actions, especially ciphertext that still needs decrypt. */
export function roomFileReceiveActions(
  files: readonly RoomFile[], transfers: Record<string, RoomTransfer>, room: RoomFetchPreferences,
  selected: ReadonlySet<string>,
) {
  const fetch: string[] = [], pause: string[] = [];
  for (const file of files) {
    if (!selected.has(file.fileId)) continue;
    const tr = transfers[file.fileId], view = roomTransferView(file, tr, roomFileAutoFetch(room, file));
    if (view.fetch) fetch.push(file.fileId);
    if (view.downloading || view.phase === 'waiting-source' || tr?.queuePosition !== undefined) pause.push(file.fileId);
  }
  return { fetch, pause };
}
