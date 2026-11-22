import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, it, vi } from 'vitest';
import { migrateLegacyProfile } from './legacy-profile-migration';

it('publishes complete files and retries an interrupted merge without replacing Havvn settings', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'havvn-profile-migration-test-'));
  const legacy = path.join(root, 'torrenthunt'), current = path.join(root, 'havvn');
  const marker = path.join(current, '.migrated-from-torrenthunt');
  const metadata = path.join(current, 'torrents', 'saved.torrent');
  try {
    fs.mkdirSync(path.join(legacy, 'torrents'), { recursive: true });
    fs.mkdirSync(current);
    fs.writeFileSync(path.join(legacy, 'config.json'), '{"language":"en"}');
    fs.writeFileSync(path.join(current, 'config.json'), '{"language":"ru"}');
    fs.writeFileSync(path.join(legacy, 'downloads.json'), '{"downloads":{}}');
    fs.writeFileSync(path.join(legacy, 'torrents', 'saved.torrent'), 'torrent metadata');

    const linkSync = fs.linkSync;
    const link = vi.spyOn(fs, 'linkSync').mockImplementation((source, target) => {
      if (target === metadata) throw Error('Interrupted');
      linkSync(source, target);
    });
    try {
      expect(() => migrateLegacyProfile(legacy, current)).toThrow('Interrupted');
      expect(fs.existsSync(metadata)).toBe(false);
      expect(fs.existsSync(marker)).toBe(false);
    } finally { link.mockRestore(); }

    expect(migrateLegacyProfile(legacy, current)).toBe(true);
    expect(fs.readFileSync(path.join(current, 'downloads.json'), 'utf8')).toBe('{"downloads":{}}');
    expect(fs.readFileSync(metadata, 'utf8')).toBe('torrent metadata');
    expect(fs.readFileSync(path.join(current, 'config.json'), 'utf8')).toBe('{"language":"ru"}');
    expect(fs.existsSync(marker)).toBe(true);
    expect(migrateLegacyProfile(legacy, current)).toBe(false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
