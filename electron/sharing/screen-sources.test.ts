import { beforeEach, describe, expect, it, vi } from 'vitest';
import { listScreenSources, previewScreenSource } from './screen-sources';

const { getSources } = vi.hoisted(() => ({ getSources: vi.fn() }));
vi.mock('electron', () => ({ desktopCapturer: { getSources } }));

beforeEach(() => { getSources.mockReset(); });

describe('screen picker snapshots', () => {
  it('enumerates names and audio support without requesting or encoding thumbnails', async () => {
    const toDataURL = vi.fn();
    getSources.mockResolvedValue([{ id: 'screen:1:0', name: 'Display', thumbnail: { toDataURL } }]);
    expect(await listScreenSources()).toEqual([{
      id: 'screen:1:0', name: 'Display', display: true, systemAudioSupported: process.platform === 'win32',
    }]);
    expect(getSources).toHaveBeenCalledWith({ types: ['screen', 'window'], thumbnailSize: { width: 0, height: 0 } });
    expect(toDataURL).not.toHaveBeenCalled();
  });

  it('encodes only the requested source and uses a small one-shot thumbnail', async () => {
    const selected = vi.fn(() => 'data:image/png;base64,fixture');
    const other = vi.fn();
    getSources.mockResolvedValue([
      { id: 'window:1:0', thumbnail: { isEmpty: () => false, toDataURL: other } },
      { id: 'window:2:0', thumbnail: { isEmpty: () => false, toDataURL: selected } },
    ]);
    expect(await previewScreenSource('window:2:0')).toBe('data:image/png;base64,fixture');
    expect(getSources).toHaveBeenCalledExactlyOnceWith({ types: ['window'], thumbnailSize: { width: 256, height: 144 } });
    expect(selected).toHaveBeenCalledTimes(1);
    expect(other).not.toHaveBeenCalled();
  });

  it('returns no snapshot for an unsupported or closed source', async () => {
    expect(await previewScreenSource('invalid')).toBeNull();
    expect(getSources).not.toHaveBeenCalled();
    getSources.mockResolvedValue([]);
    expect(await previewScreenSource('screen:2:0')).toBeNull();
  });
});
