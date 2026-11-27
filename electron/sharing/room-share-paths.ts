import fs from 'node:fs/promises';
import path from 'node:path';
import { ROOM_FILE_LIMIT } from '../../shared/room-manifest-sync';

/** Collect one extra file so callers can report overflow instead of silently
 * sharing part of a selection. Ignore links when walking a dropped folder. */
export async function collectRoomSharePaths(roots: readonly string[]): Promise<string[]> {
  const files = new Set<string>();
  const full = () => files.size > ROOM_FILE_LIMIT;
  async function walk(dir: string): Promise<void> {
    for await (const entry of await fs.opendir(dir)) {
      const filename = path.join(dir, entry.name);
      if (entry.isDirectory()) await walk(filename);
      else if (entry.isFile()) files.add(filename);
      if (full()) break;
    }
  }
  for (const root of roots) {
    const normalized = path.normalize(root);
    const stats = await fs.lstat(normalized).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') throw error;
    });
    if (stats?.isFile()) files.add(normalized);
    else if (stats?.isDirectory()) await walk(normalized);
    if (full()) break;
  }
  return [...files].sort();
}
