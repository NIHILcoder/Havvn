export const ROOM_LEFT_MIN = 180;
export const ROOM_RIGHT_MIN = 260;
// Bound imported widths. Interactive sizing is constrained by the room's current space.
export const ROOM_WIDTH_LIMIT = 16_384;

export type RoomSide = 'left' | 'right';
export type RoomLayout = { railW: number; chatW: number; preferredSide?: RoomSide };

export function isRoomSide(value: unknown): value is RoomSide {
  return value === 'left' || value === 'right';
}
