import type { ScreenSourceInfo } from '../../shared/types';

export async function listScreenSources(): Promise<ScreenSourceInfo[]> {
  const { desktopCapturer } = await import('electron');
  const sources = await desktopCapturer.getSources({
    types: ['screen', 'window'], thumbnailSize: { width: 0, height: 0 },
  });
  return sources.map(({ id, name }) => ({
    id, name, display: id.startsWith('screen:'), systemAudioSupported: process.platform === 'win32',
  }));
}

export async function previewScreenSource(id: unknown): Promise<string | null> {
  if (typeof id !== 'string') return null;
  const type = id.startsWith('screen:') ? 'screen' : id.startsWith('window:') ? 'window' : null;
  if (!type) return null;

  const { desktopCapturer } = await import('electron');
  const sources = await desktopCapturer.getSources({ types: [type], thumbnailSize: { width: 256, height: 144 } });
  const thumbnail = sources.find(source => source.id === id)?.thumbnail;
  return thumbnail && !thumbnail.isEmpty() ? thumbnail.toDataURL() : null;
}
