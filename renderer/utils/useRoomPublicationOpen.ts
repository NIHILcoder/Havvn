import { useCallback, useEffect, useRef, type DragEvent } from 'react';
import { isRoomPublicationPath, PICK_ROOM_PUBLICATION, type RoomPublicationOpenRequest } from '../../shared/room-publications';
import type { PublicShare } from '../../shared/public-shares';
import { pageLeave } from '../state/page-leave';
import { useHostToast } from './hostToast';
import { useTranslation } from './i18nContext';

export function useRoomPublicationOpen(onOpen: (request: RoomPublicationOpenRequest) => void, onPublic?: (share: PublicShare) => void) {
  const { t } = useTranslation();
  const toast = useHostToast();
  const sequence = useRef(0);

  const open = useCallback(async (filename?: string) => {
    const requestId = ++sequence.current;
    try {
      const result = await window.api.rooms.publications.open(filename);
      if (requestId !== sequence.current || result.status === 'canceled') return false;
      if (result.status !== 'found' && result.status !== 'public') {
        toast.error(t(`rooms.publications.openError.${result.status}`));
        return false;
      }
      if (result.status === 'public' && !onPublic) return false;
      let opened = false;
      await pageLeave.run(() => {
        if (requestId !== sequence.current) return;
        if (result.status === 'found') onOpen({ requestId, roomId: result.roomId, publication: result.publication });
        else onPublic?.(result.share);
        opened = true;
      });
      return opened;
    } catch {
      if (requestId === sequence.current) toast.error(t('rooms.publications.openError.offline'));
      return false;
    }
  }, [onOpen, onPublic, t, toast]);

  // AppContent mounts this before telling main that its OS-open listeners are ready.
  useEffect(() => {
    const off = window.api.onOpenRoomPublication?.(filename => void open(filename));
    const pick = () => void open();
    window.addEventListener(PICK_ROOM_PUBLICATION, pick);
    return () => { off?.(); window.removeEventListener(PICK_ROOM_PUBLICATION, pick); };
  }, [open]);

  return { open, dropHandlers: {
    onDragOverCapture(event: DragEvent) {
      if (Array.from(event.dataTransfer.types).includes('Files')) event.preventDefault();
    },
    onDropCapture(event: DragEvent) {
      const file = Array.from(event.dataTransfer.files).find(file => isRoomPublicationPath(file.name));
      if (!file) return;
      event.preventDefault();
      let filename = '';
      try { filename = window.api.getPathForFile(file); } catch { /* No local path for virtual files. */ }
      if (filename) void open(filename);
      else toast.error(t('rooms.publications.openError.invalid'));
    },
  } };
}
