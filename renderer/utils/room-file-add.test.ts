import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RoomFileAddProgress } from '../../shared/room-file-add';
import { withRoomFileAddProgress } from './room-file-add';

const { loading, dismiss } = vi.hoisted(() => ({ loading: vi.fn(() => 'notice'), dismiss: vi.fn() }));
vi.mock('react-hot-toast', () => ({ default: { loading, dismiss } }));

afterEach(() => { vi.unstubAllGlobals(); vi.clearAllMocks(); });

function fixture() {
  let update!: (progress: RoomFileAddProgress) => void;
  const unsubscribe = vi.fn();
  vi.stubGlobal('window', { api: { rooms: { onAddFilesProgress: (listener: (progress: RoomFileAddProgress) => void) => {
    update = listener;
    return unsubscribe;
  } } } });
  return {
    unsubscribe,
    send: (processed: number, total: number, roomId = 'room') => update({ roomId, processed, total }),
  };
}

describe('room file preparation notification', () => {
  it('reports a single file from the first event and updates it in place until completion', async () => {
    const { send, unsubscribe } = fixture();
    const run = withRoomFileAddProgress('room', key => key, async () => {
      send(0, 1, 'other-room');
      send(0, 1);
      expect(loading).toHaveBeenCalledExactlyOnceWith('rooms.addFileProgress', { id: undefined });
      send(1, 1);
      expect(loading).toHaveBeenLastCalledWith('rooms.addFilesFinishing', { id: 'notice' });
    });
    await run;
    expect(dismiss).toHaveBeenCalledExactlyOnceWith('notice');
    expect(unsubscribe).toHaveBeenCalledOnce();
  });

  it('clears the notification on failure and stays quiet when the picker is cancelled', async () => {
    const { send } = fixture();
    await withRoomFileAddProgress('room', key => key, async () => null);
    expect(loading).not.toHaveBeenCalled();
    await expect(withRoomFileAddProgress('room', key => key, async () => {
      send(0, 117);
      throw new Error('unreadable file');
    })).rejects.toThrow('unreadable file');
    expect(dismiss).toHaveBeenCalledExactlyOnceWith('notice');
  });
});
