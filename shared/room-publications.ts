import type { PublicShare } from './public-shares';

export const ROOM_PUBLICATION_EXTENSION = 'hvsh';
export const ROOM_PUBLICATION_EXTENSIONS = [ROOM_PUBLICATION_EXTENSION, 'havvn'];
export const isRoomPublicationPath = (filename: string): boolean => {
  const lower = filename.toLowerCase();
  return ROOM_PUBLICATION_EXTENSIONS.some(extension => lower.endsWith(`.${extension}`));
};
export const PICK_ROOM_PUBLICATION = 'havvn:pick-room-publication';

export interface RoomPublication {
  id: string;
  name: string;
  size: number;
  sha256: string;
  status: 'protected' | 'available' | 'unavailable';
}

export type RoomPublicationOpenResult =
  | { status: 'found'; roomId: string; publication: RoomPublication }
  | { status: 'public'; share: PublicShare }
  | { status: 'invalid' | 'missing' | 'offline' | 'disabled' | 'publicDisabled' | 'publicWrongNetwork' | 'canceled' };

export interface RoomPublicationOpenRequest {
  requestId: number;
  roomId: string;
  publication: RoomPublication;
}

export interface RoomPublicationsApi {
  list(roomId: string): Promise<RoomPublication[] | null>;
  open(filename?: string): Promise<RoomPublicationOpenResult>;
  publish(roomId: string): Promise<boolean>;
  save(roomId: string, publicationId: string, kind: 'file' | 'manifest'): Promise<boolean>;
}
