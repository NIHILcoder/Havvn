import fs from 'node:fs';
import path from 'node:path';

const MIGRATION_SENTINEL = '.migrated-from-torrenthunt';

function mergeStagedProfile(staged: string, destination: string): void {
  fs.mkdirSync(destination, { recursive: true });
  if (!fs.lstatSync(destination).isDirectory()) throw new Error('Invalid profile directory');

  for (const entry of fs.readdirSync(staged, { withFileTypes: true })) {
    const source = path.join(staged, entry.name);
    const target = path.join(destination, entry.name);
    if (entry.isDirectory()) {
      mergeStagedProfile(source, target);
    } else {
      try {
        // Publish the complete file in one operation on the same volume.
        fs.linkSync(source, target);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      }
    }
  }
}

export function migrateLegacyProfile(legacyDir: string, newDir: string): boolean {
  const marker = path.join(newDir, MIGRATION_SENTINEL);
  if (fs.existsSync(marker) || !fs.existsSync(path.join(legacyDir, 'config.json'))) return false;

  const staging = fs.mkdtempSync(`${newDir}.migrating-`);
  try {
    fs.cpSync(legacyDir, staging, { recursive: true, filter: source => source !== path.join(legacyDir, MIGRATION_SENTINEL) });
    mergeStagedProfile(staging, newDir);
    fs.closeSync(fs.openSync(marker, 'a'));
    return true;
  } finally {
    fs.rmSync(staging, { recursive: true, force: true });
  }
}
