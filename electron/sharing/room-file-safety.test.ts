import { EventEmitter } from 'node:events';
import { expect, it, vi } from 'vitest';
import { gateRoomFileUploads } from './room-file-safety';

it('rejects a peer piece request until the local file has passed its safety gate', () => {
  const wire = new EventEmitter();
  const servePiece = vi.fn(), notify = vi.fn(), reply = vi.fn();
  let ready = false;
  wire.on('request', servePiece);
  wire.on('close', notify);
  gateRoomFileUploads(wire, () => ready);

  wire.emit('request', 0, 0, 1024, reply);
  expect(servePiece).not.toHaveBeenCalled();
  expect(reply).toHaveBeenCalledWith(expect.any(Error));
  wire.emit('close');
  expect(notify).toHaveBeenCalledOnce();

  ready = true;
  wire.emit('request', 0, 0, 1024, reply);
  expect(servePiece).toHaveBeenCalledWith(0, 0, 1024, reply);
});
