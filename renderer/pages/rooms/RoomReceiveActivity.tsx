import React from 'react';
import type { RoomState } from '../../../shared/types';
import { OperationProgress } from '../../components/OperationProgress';
import { formatBytes } from '../../utils/format-helpers';
import { useTranslation } from '../../utils/i18nContext';

export function RoomReceiveActivity({ room }: { room: Pick<RoomState, 'transfers' | 'receiveQueue'> }) {
  const { t } = useTranslation();
  let downloading = 0, waitingForData = 0, verifying = 0, decrypting = 0, scanning = 0, waitingForKey = 0;
  for (const transfer of Object.values(room.transfers)) {
    if (transfer.phase === 'downloading') {
      if (transfer.downSpeed > 0) downloading++;
      else waitingForData++;
    } else if (transfer.phase === 'verifying') verifying++;
    else if (transfer.phase === 'decrypting') decrypting++;
    else if (transfer.phase === 'scanning') scanning++;
    else if (transfer.phase === 'waiting-key') waitingForKey++;
  }
  const queue = room.receiveQueue;
  const queued = queue?.waiting ?? 0;
  const preparing = Math.max(0, (queue?.active ?? 0) - downloading - waitingForData - verifying - decrypting - scanning);
  const active = preparing || downloading || verifying || decrypting || scanning;
  const counts = [
    [queued, 'rooms.receive.queuedCount'], [preparing, 'rooms.receive.preparingCount'],
    [downloading, 'rooms.receive.downloadingCount'], [waitingForData, 'rooms.receive.waitingDataCount'],
    [verifying, 'rooms.receive.verifyingCount'], [decrypting, 'rooms.receive.decryptingCount'],
    [scanning, 'rooms.receive.scanningCount'], [waitingForKey, 'rooms.receive.waitingKeyCount'],
  ] as const;
  const detail = counts.filter(([n]) => n > 0).map(([n, key]) => t(key).replace('{n}', String(n))).join(' · ');
  if (!detail) return null;
  const note = waitingForKey ? t('rooms.receive.waitingKeyHint')
    : queue && queued ? t('rooms.receive.queueHint').replace('{n}', String(queue.concurrency)).replace('{bytes}', formatBytes(queue.waitingBytes))
    : waitingForData && !downloading ? t('rooms.receive.waitingDataHint') : undefined;
  return <div className="room-receive-summary">
    <OperationProgress label={t('rooms.receive.title')} detail={detail} note={note} value={active ? null : undefined} />
  </div>;
}
