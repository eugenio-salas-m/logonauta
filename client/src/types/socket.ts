export type PieceColor = 'w' | 'b';
export type PlayerRole = 'host' | 'guest';
export type RoomStatus = 'waiting' | 'playing' | 'finished';
export type PromotionPiece = 'q' | 'r' | 'b' | 'n';
export type AiDifficulty = 'easy' | 'medium' | 'hard';
export type OpponentType = 'human' | 'ai';

export type RoomErrorCode =
  | 'ROOM_NOT_FOUND'
  | 'ROOM_FULL'
  | 'INVALID_ROOM'
  | 'INVALID_PAYLOAD'
  | 'INVALID_TOKEN'
  | 'SERVER_BUSY'
  | 'NOT_IN_ROOM'
  | 'FORBIDDEN'
  | 'WAITING_FOR_OPPONENT'
  | 'NOT_YOUR_TURN'
  | 'GAME_FINISHED'
  | 'ILLEGAL_MOVE'
  | 'AI_UNAVAILABLE'
  | 'ROOM_NOT_WAITING';

export type RoomCloseReason =
  | 'HOST_DISCONNECTED'
  | 'ENDED_BY_HOST'
  | 'INACTIVITY_TIMEOUT'
  | 'SERVER_SHUTDOWN';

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
  opponentType: OpponentType;
  aiDifficulty?: AiDifficulty;
  result?: GameResult;
  notice?: string;
}

export type RoomCreateResponse =
  | {
      ok: true;
      roomId: string;
      role: 'host';
      color: 'w';
      reconnectToken: string;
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
      reconnectToken: string;
      state: GameStatePayload;
      inactivityWarning: InactivityWarningPayload | null;
    }
  | {
      ok: false;
      code: RoomErrorCode;
      message: string;
    };

export type RoomReconnectResponse =
  | {
      ok: true;
      roomId: string;
      role: PlayerRole;
      color: PieceColor;
      state: GameStatePayload;
      inactivityWarning: InactivityWarningPayload | null;
    }
  | {
      ok: false;
      code: RoomErrorCode;
      message: string;
    };

export type RoomInviteAiResponse =
  | {
      ok: true;
      state: GameStatePayload;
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

export type RoomLeaveResponse = { ok: true } | { ok: false; code: RoomErrorCode };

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
  'room:reconnect': (
    payload: { roomId: string; token: string },
    ack: (response: RoomReconnectResponse) => void
  ) => void;
  'room:leave': (
    payload: { roomId: string },
    ack?: (response: RoomLeaveResponse) => void
  ) => void;
  'room:invite_ai': (
    payload: { roomId: string; difficulty: AiDifficulty },
    ack: (response: RoomInviteAiResponse) => void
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
  'room:opponent_reconnecting': (payload: { notice: string }) => void;
  'room:opponent_reconnected': (payload: { notice: string }) => void;
  'room:ai_thinking': (payload: { thinking: boolean }) => void;
  'game:state': (payload: GameStatePayload) => void;
  'room:inactivity_warning': (payload: InactivityWarningPayload) => void;
  'room:closed': (payload: RoomClosedPayload) => void;
}
