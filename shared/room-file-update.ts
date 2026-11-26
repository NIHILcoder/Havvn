/** A signed link to the previous publication, with an optional encrypted delta. */
export interface RoomFileUpdate {
  baseFileId: string;
  pub: string;
  sig: string;
  patch?: { infoHash: string; size: number; reused: number; metadata: string };
}

// Leave room for the rest of the file entry in a single manifest page.
export const ROOM_UPDATE_METADATA_CHARS = 48 * 1024;
const HEX_HASH = /^[a-f0-9]{40}$/;

export function readRoomFileUpdate(value: unknown): RoomFileUpdate | undefined {
  const update = value as RoomFileUpdate | null;
  if (!update || typeof update !== 'object' || typeof update.baseFileId !== 'string' || !HEX_HASH.test(update.baseFileId)
    || typeof update.pub !== 'string' || !update.pub || update.pub.length > 512
    || typeof update.sig !== 'string' || update.sig.length !== 88) return;
  const patch = update.patch;
  if (patch !== undefined && (!patch || typeof patch.infoHash !== 'string' || !HEX_HASH.test(patch.infoHash)
    || !Number.isSafeInteger(patch.size) || patch.size <= 0
    || !Number.isSafeInteger(patch.reused) || patch.reused <= 0
    || typeof patch.metadata !== 'string' || !patch.metadata || patch.metadata.length > ROOM_UPDATE_METADATA_CHARS
    || !/^[A-Za-z0-9+/]+={0,2}$/.test(patch.metadata))) return;
  return { baseFileId: update.baseFileId, pub: update.pub, sig: update.sig,
    ...(patch ? { patch: { infoHash: patch.infoHash, size: patch.size, reused: patch.reused, metadata: patch.metadata } } : {}) };
}
