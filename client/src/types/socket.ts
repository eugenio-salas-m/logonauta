export type PieceColor = 'w' | 'b';
export type PieceType = 'p' | 'n' | 'b' | 'r' | 'q' | 'k';
export type PlayerRole = 'host' | 'guest';
export type RoomStatus = 'waiting' | 'playing' | 'finished';
export type PromotionPiece = 'q' | 'r' | 'b' | 'n';
export type AiDifficulty = 'easy' | 'medium' | 'hard';
export type OpponentType = 'human' | 'ai';
export type GameMode = 'normal' | 'short_challenge';
export type MistakeSeverity = 'inaccuracy' | 'mistake' | 'blunder';
export type SudokuDifficulty = 'easy' | 'medium' | 'hard';

export interface RoomCreatePayload {
  opponentType?: OpponentType;
  aiDifficulty?: AiDifficulty;
  gameMode?: GameMode;
  positionId?: string;
  initialFen?: string;
}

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
  | 'GAME_NOT_FINISHED'
  | 'ANALYSIS_IN_PROGRESS'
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

export interface LastMoveInfo {
  from: string;
  to: string;
  color: PieceColor;
  piece: PieceType;
  promotion?: PromotionPiece;
  captured?: boolean;
  castleRook?: {
    from: string;
    to: string;
  };
}

export interface RecordedMove {
  ply: number;
  moveNumber: number;
  color: PieceColor;
  san: string;
  uci: string;
  fenBefore: string;
  fenAfter: string;
}

export interface CriticalMomentInput {
  moveNumber: number;
  ply: number;
  color: PieceColor;
  playedMove: string;
  pieceName: string;
  from: string;
  to: string;
  bestMove: string;
  bestPieceName: string;
  bestFrom: string;
  bestTo: string;
  cpLoss: number;
  severity: MistakeSeverity;
  evalBefore: string;
  evalAfter: string;
}

export interface GameAnalysisMistake {
  ply?: number;
  moveNumber: number;
  playedMove: string;
  pieceName: string;
  from: string;
  to: string;
  bestMove: string;
  bestPieceName: string;
  bestFrom: string;
  bestTo: string;
  severity: MistakeSeverity;
  risk: string;
  betterOption: string;
}

export interface GameAnalysisResult {
  summary: string;
  weaknesses: string[];
  keyMistakes: GameAnalysisMistake[];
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
  gameMode: GameMode;
  positionId?: string;
  positionTitle?: string;
  moveSeq: number;
  lastMove?: LastMoveInfo;
  moves?: RecordedMove[];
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

export type RoomLeaveResponse =
  | { ok: true }
  | { ok: false; code: RoomErrorCode };

export interface GameAnalyzePayload {
  roomId: string;
  criticalMoments: CriticalMomentInput[];
}

export type GameAnalyzeResponse =
  | {
      ok: true;
      analysis: GameAnalysisResult;
      usedFallback: boolean;
    }
  | {
      ok: false;
      code: RoomErrorCode;
      message: string;
    };

export interface RoomPresencePayload {
  status: RoomStatus;
  notice: string;
}

export interface RoomClosedPayload {
  reason: RoomCloseReason;
  notice: string;
}

export interface SudokuStatePayload {
  difficulty: SudokuDifficulty;
  status: RoomStatus;
  round: number;
  puzzle: number[] | null;
  myFilledCount: number;
  opponentFilledCount: number;
  winner?: PlayerRole;
  rematchRequestedByMe: boolean;
  rematchRequestedByOpponent: boolean;
  notice?: string;
}

export interface SudokuStartPayload {
  puzzle: number[];
  difficulty: SudokuDifficulty;
  round: number;
  initialFilledCount: number;
  status: 'playing';
  notice: string;
}

export interface SudokuFinishedPayload {
  winner: PlayerRole;
  reason: 'solved';
  notice: string;
}

export type SudokuCreateResponse =
  | {
      ok: true;
      roomId: string;
      role: 'host';
      reconnectToken: string;
      state: SudokuStatePayload;
    }
  | {
      ok: false;
      code: RoomErrorCode;
      message: string;
    };

export type SudokuJoinResponse =
  | {
      ok: true;
      roomId: string;
      role: 'guest';
      reconnectToken: string;
      state: SudokuStatePayload;
      inactivityWarning: InactivityWarningPayload | null;
    }
  | {
      ok: false;
      code: RoomErrorCode;
      message: string;
    };

export type SudokuReconnectResponse =
  | {
      ok: true;
      roomId: string;
      role: PlayerRole;
      state: SudokuStatePayload;
      inactivityWarning: InactivityWarningPayload | null;
    }
  | {
      ok: false;
      code: RoomErrorCode;
      message: string;
    };

export type SudokuSubmitResponse =
  | {
      ok: true;
      valid: boolean;
      message?: string;
    }
  | {
      ok: false;
      code: RoomErrorCode;
      message: string;
    };

export type SudokuRematchResponse =
  | {
      ok: true;
      status: 'waiting_rival' | 'restarted';
    }
  | {
      ok: false;
      code: RoomErrorCode;
      message: string;
    };

export interface ClientToServerEvents {
  'room:create': (
    payloadOrAck:
      | RoomCreatePayload
      | ((response: RoomCreateResponse) => void),
    ack?: (response: RoomCreateResponse) => void
  ) => void;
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
  'game:ai_move': (
    payload: GameMovePayload,
    ack: (response: GameMoveResponse) => void
  ) => void;
  'game:analyze': (
    payload: GameAnalyzePayload,
    ack: (response: GameAnalyzeResponse) => void
  ) => void;
  'game:end': (payload: { roomId: string }) => void;

  // Módulo Sudoku (Duelo 1 vs 1)
  'sudoku:create': (
    payload: { difficulty: SudokuDifficulty },
    ack: (response: SudokuCreateResponse) => void
  ) => void;
  'sudoku:join': (
    payload: { roomId: string },
    ack: (response: SudokuJoinResponse) => void
  ) => void;
  'sudoku:reconnect': (
    payload: { roomId: string; token: string },
    ack: (response: SudokuReconnectResponse) => void
  ) => void;
  'sudoku:progress': (payload: { roomId: string; filledCount: number }) => void;
  'sudoku:submit': (
    payload: { roomId: string; grid: number[] },
    ack: (response: SudokuSubmitResponse) => void
  ) => void;
  'sudoku:rematch_request': (
    payload: { roomId: string },
    ack: (response: SudokuRematchResponse) => void
  ) => void;
  'sudoku:leave': (
    payload: { roomId: string },
    ack?: (response: RoomLeaveResponse) => void
  ) => void;
  'sudoku:end': (payload: { roomId: string }) => void;
}

export interface ServerToClientEvents {
  'room:guest_joined': (payload: RoomPresencePayload) => void;
  'room:guest_left': (payload: RoomPresencePayload) => void;
  'room:opponent_reconnecting': (payload: { notice: string }) => void;
  'room:opponent_reconnected': (payload: { notice: string }) => void;
  'game:state': (payload: GameStatePayload) => void;
  'room:inactivity_warning': (payload: InactivityWarningPayload) => void;
  'room:closed': (payload: RoomClosedPayload) => void;

  // Módulo Sudoku (Duelo 1 vs 1)
  'sudoku:start': (payload: SudokuStartPayload) => void;
  'sudoku:opponent_progress': (payload: { filledCount: number }) => void;
  'sudoku:finished': (payload: SudokuFinishedPayload) => void;
  'sudoku:rematch_offered': (payload: { notice: string }) => void;
  'sudoku:opponent_reconnecting': (payload: { notice: string }) => void;
  'sudoku:opponent_reconnected': (payload: { notice: string }) => void;
  'sudoku:opponent_left': (payload: RoomPresencePayload) => void;
  'sudoku:inactivity_warning': (payload: InactivityWarningPayload) => void;
  'sudoku:closed': (payload: RoomClosedPayload) => void;
}
