export type PieceColor = 'w' | 'b';
export type PlayerRole = 'host' | 'guest';
export type RoomStatus = 'waiting' | 'playing' | 'finished';
export type PromotionPiece = 'q' | 'r' | 'b' | 'n';

export type RoomErrorCode =
  | 'ROOM_NOT_FOUND'
  | 'ROOM_FULL'
  | 'INVALID_ROOM'
  | 'NOT_IN_ROOM'
  | 'WAITING_FOR_OPPONENT'
  | 'NOT_YOUR_TURN'
  | 'GAME_FINISHED'
  | 'ILLEGAL_MOVE';

export type RoomCloseReason =
  | 'HOST_DISCONNECTED'
  | 'ENDED_BY_HOST'
  | 'ENDED_BY_GUEST'
  | 'INACTIVITY_TIMEOUT';

export type GameResultReason =
  | 'checkmate'
  | 'stalemate'
  | 'draw'
  | 'threefold'
  | 'insufficient_material';

export interface GameResult {
  reason: GameResultReason;
  winner?: PieceColor;
}

export interface InactivityWarningPayload {
  closesAt: number;
  remainingSeconds: number;
  notice: string;
}

export interface GameStatePayload {
  fen: string;
  turn: PieceColor;
  status: RoomStatus;
  inCheck: boolean;
  result?: GameResult;
  notice?: string;
}

export type RoomCreateResponse =
  | {
      ok: true;
      roomId: string;
      role: 'host';
      color: 'w';
      state: GameStatePayload;
    }
  | {
      ok: false;
      code: RoomErrorCode;
      message: string;
    };

export type RoomJoinResponse =
  | {
      ok: true;
      roomId: string;
      role: 'guest';
      color: 'b';
      state: GameStatePayload;
      inactivityWarning: InactivityWarningPayload | null;
    }
  | {
      ok: false;
      code: RoomErrorCode;
      message: string;
    };

export interface GameMovePayload {
  roomId: string;
  from: string;
  to: string;
  promotion?: PromotionPiece;
}

export type GameMoveResponse =
  | { ok: true }
  | { ok: false; code: RoomErrorCode };

export interface RoomPresencePayload {
  status: RoomStatus;
  notice: string;
}

export interface RoomClosedPayload {
  reason: RoomCloseReason;
  notice: string;
}

export interface ClientToServerEvents {
  'room:create': (ack: (response: RoomCreateResponse) => void) => void;
  'room:join': (
    payload: { roomId: string },
    ack: (response: RoomJoinResponse) => void
  ) => void;
  'game:move': (
    payload: GameMovePayload,
    ack: (response: GameMoveResponse) => void
  ) => void;
  'game:end': (payload: { roomId: string }) => void;
}

export interface ServerToClientEvents {
  'room:guest_joined': (payload: RoomPresencePayload) => void;
  'room:guest_left': (payload: RoomPresencePayload) => void;
  'game:state': (payload: GameStatePayload) => void;
  'room:inactivity_warning': (payload: InactivityWarningPayload) => void;
  'room:closed': (payload: RoomClosedPayload) => void;
}
