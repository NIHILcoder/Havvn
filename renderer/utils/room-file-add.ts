import toast from 'react-hot-toast';
import type { RoomFileAddResult } from '../../shared/room-file-add';
import type { useTranslation } from './i18nContext';

type Translate = ReturnType<typeof useTranslation>['t'];

export async function withRoomFileAddProgress<T>(roomId: string, t: Translate, run: () => Promise<T>): Promise<T> {
  let notice: string | undefined;
  let updatedAt = 0;
  const unsubscribe = window.api.rooms.onAddFilesProgress(progress => {
    if (roomId !== progress.roomId || progress.total < 1) return;
    const now = Date.now();
    if (now - updatedAt < 250 && progress.processed !== progress.total) return;
    updatedAt = now;
    const message = progress.processed >= progress.total ? t('rooms.addFilesFinishing')
      : progress.total === 1 ? t('rooms.addFileProgress')
      : t('rooms.addFilesProgress').replace('{done}', String(progress.processed)).replace('{total}', String(progress.total));
    notice = toast.loading(message, { id: notice });
  });
  try { return await run(); }
  finally {
    unsubscribe();
    if (notice) toast.dismiss(notice);
  }
}

export function reportSkippedRoomFiles(result: RoomFileAddResult, t: Translate): boolean {
  if (!result.failed) return false;
  toast(t('rooms.addFilesPartial').replace('{added}', String(result.added)).replace('{failed}', String(result.failed)));
  return true;
}
