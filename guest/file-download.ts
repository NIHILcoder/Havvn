import type { RoomFile } from '../shared/types';
import { createGuestFileClient, type WtFile } from './watch';

export async function decryptGuestFile(blob: Blob, keys: Uint8Array<ArrayBuffer>[], signal: AbortSignal): Promise<Blob> {
  signal.throwIfAborted();
  const bytes = new Uint8Array(await blob.arrayBuffer());
  if (bytes.length < 28) throw new Error('Invalid encrypted file');
  for (const raw of keys) {
    signal.throwIfAborted();
    const key = await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['decrypt']);
    try {
      const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes.subarray(0, 12) }, key, bytes.subarray(12));
      signal.throwIfAborted();
      return new Blob([plain]);
    } catch (error) {
      if (!(error instanceof DOMException) || error.name !== 'OperationError') throw error;
    }
  }
  throw new Error('Room file authentication failed');
}

async function readGuestBlob(file: WtFile, signal: AbortSignal): Promise<Blob> {
  signal.throwIfAborted();
  if (file.blob) return file.blob();
  return new Promise((resolve, reject) => {
    if (file.getBlob) {
      file.getBlob((error, blob) => error ? reject(error) : resolve(blob));
      return;
    }
    if (!file.getBlobURL) { reject(new Error('File is unavailable')); return; }
    file.getBlobURL((error, url) => {
      if (error || !url) { reject(error ?? new Error('File is unavailable')); return; }
      fetch(url, { signal }).then(result => result.blob()).then(resolve, reject).finally(() => URL.revokeObjectURL(url));
    });
  });
}

export async function downloadGuestFile(
  file: RoomFile, trackers: string[], iceServers: RTCIceServer[], keys: Uint8Array<ArrayBuffer>[],
  signal: AbortSignal, onProgress: (progress: number) => void,
): Promise<Blob> {
  const hash = file.infoHash.toLowerCase();
  if (!/^[a-f0-9]{40}$/.test(hash) || !Number.isSafeInteger(file.size) || file.size < 0 || (file.enc && !keys.length)) {
    throw new Error('File is unavailable');
  }
  signal.throwIfAborted();
  const client = createGuestFileClient(iceServers);
  let deadline: ReturnType<typeof setTimeout> | undefined;
  let abort = () => {};
  const size = file.size + (file.enc ? 28 : 0);
  try {
    const blob = await new Promise<Blob>((resolve, reject) => {
      let completed = false;
      const arm = (ms: number) => {
        clearTimeout(deadline);
        deadline = setTimeout(() => reject(new Error('Room file transfer stalled')), ms);
      };
      abort = () => reject(signal.reason);
      signal.addEventListener('abort', abort, { once: true });
      arm(60_000);
      client.on('error', reject);
      // Use exactly the room trackers and the manifest hash.
      const torrent = client.add(`magnet:?xt=urn:btih:${hash}`, { announce: trackers }, ready => {
        const [item] = ready.files ?? [];
        if (ready.infoHash !== hash || ready.files?.length !== 1 || item?.name !== (file.enc ? file.name + '.enc' : file.name) || item?.length !== size) {
          reject(new Error('Room file metadata does not match')); return;
        }
        const complete = () => {
          if (completed) return;
          completed = true;
          onProgress(100);
          void readGuestBlob(item, signal).then(resolve, reject);
        };
        ready.on('done', complete);
        if (ready.done) complete();
      });
      torrent.on('error', reject);
      torrent.on('metadata', () => arm(180_000));
      torrent.on('download', () => {
        arm(180_000);
        onProgress(Math.min(99, Math.max(0, Math.floor((torrent.progress || 0) * 100))));
      });
    });
    if (blob.size !== size) throw new Error('Room file size does not match');
    return file.enc ? await decryptGuestFile(blob, keys, signal) : blob;
  } finally {
    clearTimeout(deadline);
    signal.removeEventListener('abort', abort);
    try { client.destroy(); } catch { /* Already closed. */ }
  }
}
