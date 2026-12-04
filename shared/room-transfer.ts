import type { RoomFile, RoomTransfer } from './types';

/** The file row's actions must follow plaintext readiness, not torrent percent. */
export function roomTransferView(file: Pick<RoomFile, 'enc'>, tr: RoomTransfer | undefined, autoFetch: boolean) {
  const phase = tr?.phase ?? (tr?.status === 'error' ? 'error' : tr?.haveLocally ? 'ready' : tr?.status === 'downloading' ? 'downloading' : 'queued');
  const busy = phase === 'verifying' || phase === 'decrypting' || phase === 'scanning';
  const scanReview = phase === 'scan-blocked' || phase === 'scan-unavailable';
  const ready = !!tr?.haveLocally && phase === 'ready';
  const retryDecrypt = !!file.enc && !!tr?.cipherReady && !ready && !busy && !scanReview;
  const approval = phase === 'awaiting-approval';
  const fetch = approval || phase === 'paused' || phase === 'waiting-source' || (!ready && !busy && !scanReview && !retryDecrypt
    && phase !== 'downloading' && tr?.queuePosition === undefined && (!autoFetch || phase === 'error'));
  return { phase, ready, busy, retryDecrypt, fetch, approval, scanReview, downloading: phase === 'downloading' };
}
