import { createElement as element } from 'react';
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
  const message = t('rooms.addFilesPartial').replace('{added}', String(result.added)).replace('{failed}', String(result.failed));
  const failures = result.failedFiles;
  if (!failures?.length) {
    toast(message);
  } else {
    toast(element('div', { style: { minWidth: 0, overflowWrap: 'anywhere' } },
      element('div', null, message),
      element('details', null,
        element('summary', null, t('rooms.addFilesFailureDetails')),
        element('ul', { style: { maxHeight: 'min(40vh, 15rem)', overflowY: 'auto', paddingInlineStart: '1.25rem' } },
          failures.map(({ name, reason }, index) => element('li', { key: index }, element('strong', null, name), ' · ', reason))))),
    { duration: 20000 });
  }
  return true;
}
