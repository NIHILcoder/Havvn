import { describe, expect, it } from 'vitest';
import { filterTorrentFiles, torrentFileKey } from './torrent-files';

describe('torrent priority search', () => {
  const file = { length: 10, downloaded: 0, progress: 0, name: 'Film.mkv' };
  const files = [
    { ...file, path: 'Movie/Film.mkv' },
    { ...file, path: 'Extra/Film.mkv' },
    { ...file, path: 'Extra/Film.mkv', index: 42 },
  ];

  it('keeps the original position or engine index after filtering', () => {
    const matches = filterTorrentFiles(files, ' EXTRA/ ');
    expect(matches.map(torrentFileKey)).toEqual([1, 42]);
    expect(files[1]).not.toHaveProperty('index');
    expect(matches[1]).toBe(files[2]);
  });

  it('does not copy the full list for a blank search', () => {
    expect(filterTorrentFiles(files, '  ')).toBe(files);
    expect(filterTorrentFiles(files, 'missing')).toEqual([]);
  });
});
