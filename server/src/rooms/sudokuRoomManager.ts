import crypto from 'node:crypto';
import {
  generateSudoku,
  validateSudokuSubmission,
} from '../sudoku/sudokuGenerator.js';
import type {
  InactivityWarningPayload,
  PlayerRole,
  RoomClosedPayload,
  RoomCloseReason,
  RoomLeaveResponse,
  RoomPresencePayload,
  RoomStatus,
  SudokuCreateResponse,
  SudokuDifficulty,
  SudokuFinishedPayload,
  SudokuJoinResponse,
  SudokuReconnectResponse,
  SudokuRematchResponse,
  SudokuStartPayload,
  SudokuStatePayload,
  SudokuSubmitResponse,
} from '../types/socket.js';
import { logger } from '../utils/logger.js';

interface SudokuRoom {
  id: string;
  hostSocketId: string | null;
  guestSocketId: string | null;
  hostToken: string;
  guestToken: string | null;
  difficulty: SudokuDifficulty;
  status: RoomStatus;
  round: number;
  puzzle: number[] | null;
  solution: number[] | null;
  hostFilledCount: number;
  guestFilledCount: number;
  winner?: PlayerRole;
  rematchRequestedByHost: boolean;
  rematchRequestedByGuest: boolean;
  createdAt: number;
  lastActivityAt: number;
  inactivityClosesAt: number | null;
  warningTimer: NodeJS.Timeout | null;
  closeTimer: NodeJS.Timeout | null;
  hostDisconnectTimer: NodeJS.Timeout | null;
  guestDisconnectTimer: NodeJS.Timeout | null;
}

export interface SudokuRoomManagerCallbacks {
  onInactivityWarning: (
    roomId: string,
    payload: InactivityWarningPayload
  ) => void;
  onRoomClosed: (roomId: string, payload: RoomClosedPayload) => void;
  onOpponentLeft: (
    roomId: string,
    hostSocketId: string | null,
    payload: RoomPresencePayload
  ) => void;
}

export interface SudokuRoomManagerOptions {
  inactivityWarningMs: number;
  inactivityCloseGraceMs: number;
  reconnectGraceMs: number;
  maxActiveRooms: number;
  getExternalActiveRoomCount?: () => number;
  callbacks: SudokuRoomManagerCallbacks;
}

export interface SudokuDisconnectOutcome {
  type: 'none' | 'room_closed' | 'opponent_left' | 'opponent_reconnecting';
  roomId?: string;
  closedPayload?: RoomClosedPayload;
  presencePayload?: RoomPresencePayload;
  reconnectingNotice?: string;
  notifySocketId?: string;
}

export interface SudokuEndOutcome {
  ok: boolean;
  roomId?: string;
  closedPayload?: RoomClosedPayload;
}

export interface SudokuLeaveOutcome {
  response: RoomLeaveResponse;
  roomId?: string;
  hostNotification?: {
    hostSocketId: string;
    payload: RoomPresencePayload;
  };
}

export interface SudokuJoinOutcome {
  response: SudokuJoinResponse;
  previousDisconnect?: SudokuDisconnectOutcome;
  startPayload?: SudokuStartPayload;
}

export interface SudokuReconnectOutcome {
  response: SudokuReconnectResponse;
  replacedSocketId?: string;
  opponentNotification?: {
    socketId: string;
    notice: string;
  };
}

export interface SudokuProgressOutcome {
  roomId?: string;
  notifySocketId?: string;
  filledCount?: number;
}

export interface SudokuSubmitOutcome {
  response: SudokuSubmitResponse;
  roomId?: string;
  finishedPayload?: SudokuFinishedPayload;
  rivalProgressNotification?: {
    socketId: string;
    filledCount: number;
  };
}

export interface SudokuRematchOutcome {
  response: SudokuRematchResponse;
  roomId?: string;
  offeredNotification?: {
    socketId: string;
    notice: string;
  };
  startPayload?: SudokuStartPayload;
}

const ROOM_ID_PATTERN = /^[A-Za-z0-9_-]{6,32}$/;
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{16,64}$/;

const DIFFICULTY_LABELS: Record<SudokuDifficulty, string> = {
  easy: 'Fácil',
  medium: 'Medio',
  hard: 'Difícil',
};

export function sudokuSocketChannel(roomId: string): string {
  return `sudoku:${roomId}`;
}

function safeTokenEquals(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function formatGraceLabel(ms: number): string {
  const totalSeconds = Math.max(1, Math.round(ms / 1000));
  if (totalSeconds >= 60 && totalSeconds % 60 === 0) {
    const minutes = totalSeconds / 60;
    return minutes === 1 ? '1 minuto' : `${minutes} minutos`;
  }
  return totalSeconds === 1 ? '1 segundo' : `${totalSeconds} segundos`;
}

export class SudokuRoomManager {
  private readonly rooms = new Map<string, SudokuRoom>();
  private readonly socketToRoom = new Map<string, string>();
  private readonly inactivityWarningMs: number;
  private readonly inactivityCloseGraceMs: number;
  private readonly reconnectGraceMs: number;
  private readonly maxActiveRooms: number;
  private readonly getExternalActiveRoomCount: () => number;
  private readonly callbacks: SudokuRoomManagerCallbacks;

  constructor(options: SudokuRoomManagerOptions) {
    this.inactivityWarningMs = options.inactivityWarningMs;
    this.inactivityCloseGraceMs = options.inactivityCloseGraceMs;
    this.reconnectGraceMs = options.reconnectGraceMs;
    this.maxActiveRooms = options.maxActiveRooms;
    this.getExternalActiveRoomCount =
      options.getExternalActiveRoomCount ?? (() => 0);
    this.callbacks = options.callbacks;
  }

  getActiveRoomCount(): number {
    return this.rooms.size;
  }

  getActiveRoomIds(): string[] {
    return Array.from(this.rooms.keys());
  }

  private getTotalActiveRooms(): number {
    return this.rooms.size + this.getExternalActiveRoomCount();
  }

  createRoom(
    hostSocketId: string,
    difficulty: SudokuDifficulty
  ): {
    response: SudokuCreateResponse;
    previousDisconnect?: SudokuDisconnectOutcome;
  } {
    const alreadyInRoom = this.socketToRoom.has(hostSocketId);
    if (!alreadyInRoom && this.getTotalActiveRooms() >= this.maxActiveRooms) {
      logger.warning(
        'MAX_ROOMS_REACHED',
        'Límite máximo global de salas activas alcanzado (Sudoku)',
        {
          activeSudokuRooms: this.rooms.size,
          totalActiveRooms: this.getTotalActiveRooms(),
          maxActiveRooms: this.maxActiveRooms,
        }
      );
      return {
        response: {
          ok: false,
          code: 'SERVER_BUSY',
          message:
            'El servidor alcanzó el límite de salas activas. Intenta nuevamente en unos minutos.',
        },
      };
    }

    let previousDisconnect: SudokuDisconnectOutcome | undefined;
    if (alreadyInRoom) {
      previousDisconnect = this.handleDisconnect(hostSocketId, {
        immediate: true,
      });
    }

    const roomId = this.generateUniqueRoomId();
    const hostToken = this.generateToken();
    const now = Date.now();

    const room: SudokuRoom = {
      id: roomId,
      hostSocketId,
      guestSocketId: null,
      hostToken,
      guestToken: null,
      difficulty,
      status: 'waiting',
      round: 0,
      puzzle: null,
      solution: null,
      hostFilledCount: 0,
      guestFilledCount: 0,
      rematchRequestedByHost: false,
      rematchRequestedByGuest: false,
      createdAt: now,
      lastActivityAt: now,
      inactivityClosesAt: null,
      warningTimer: null,
      closeTimer: null,
      hostDisconnectTimer: null,
      guestDisconnectTimer: null,
    };

    this.rooms.set(roomId, room);
    this.socketToRoom.set(hostSocketId, roomId);
    this.scheduleInactivityWarning(room);

    logger.info('SUDOKU_ROOM_CREATED', 'Sala de duelo Sudoku creada en memoria', {
      roomId,
      difficulty,
      activeSudokuRooms: this.rooms.size,
      totalActiveRooms: this.getTotalActiveRooms(),
    });

    return {
      previousDisconnect,
      response: {
        ok: true,
        roomId,
        role: 'host',
        reconnectToken: hostToken,
        state: this.buildStateForRole(
          room,
          'host',
          `Sala creada (${DIFFICULTY_LABELS[difficulty]}). Comparte el enlace con tu oponente.`
        ),
      },
    };
  }

  joinRoom(socketId: string, rawRoomId: string): SudokuJoinOutcome {
    const roomId = typeof rawRoomId === 'string' ? rawRoomId.trim() : '';
    if (!ROOM_ID_PATTERN.test(roomId)) {
      return {
        response: {
          ok: false,
          code: 'ROOM_NOT_FOUND',
          message: 'El duelo de Sudoku ya no existe o fue cerrado.',
        },
      };
    }

    const room = this.rooms.get(roomId);
    if (!room) {
      return {
        response: {
          ok: false,
          code: 'ROOM_NOT_FOUND',
          message: 'El duelo de Sudoku ya no existe o fue cerrado.',
        },
      };
    }

    if (room.hostSocketId === socketId) {
      return {
        response: {
          ok: false,
          code: 'ROOM_FULL',
          message: 'Ya estás conectado a este duelo como anfitrión.',
        },
      };
    }

    if (room.guestSocketId === socketId && room.guestToken) {
      return {
        response: {
          ok: true,
          roomId,
          role: 'guest',
          reconnectToken: room.guestToken,
          state: this.buildStateForRole(room, 'guest'),
          inactivityWarning: this.buildActiveInactivityWarning(room),
        },
      };
    }

    if (room.guestSocketId !== null || room.guestDisconnectTimer !== null) {
      return {
        response: {
          ok: false,
          code: 'ROOM_FULL',
          message: 'Este duelo ya tiene 2 jugadores.',
        },
      };
    }

    let previousDisconnect: SudokuDisconnectOutcome | undefined;
    const previousRoomId = this.socketToRoom.get(socketId);
    if (previousRoomId && previousRoomId !== roomId) {
      previousDisconnect = this.handleDisconnect(socketId, { immediate: true });
    }

    const guestToken = this.generateToken();
    room.guestSocketId = socketId;
    room.guestToken = guestToken;
    this.socketToRoom.set(socketId, roomId);

    const startPayload = this.startNewRound(
      room,
      `¡Oponente conectado! Duelo Sudoku (${DIFFICULTY_LABELS[room.difficulty]}) iniciado.`
    );

    logger.info('SUDOKU_STARTED', 'Invitado unido; duelo Sudoku iniciado', {
      roomId,
      difficulty: room.difficulty,
      round: room.round,
      initialFilledCount: startPayload.initialFilledCount,
      activeSudokuRooms: this.rooms.size,
    });

    return {
      previousDisconnect,
      startPayload,
      response: {
        ok: true,
        roomId,
        role: 'guest',
        reconnectToken: guestToken,
        state: this.buildStateForRole(room, 'guest', startPayload.notice),
        inactivityWarning: this.buildActiveInactivityWarning(room),
      },
    };
  }

  reconnectRoom(
    socketId: string,
    rawRoomId: string,
    rawToken: string
  ): SudokuReconnectOutcome {
    const roomId = typeof rawRoomId === 'string' ? rawRoomId.trim() : '';
    const token = typeof rawToken === 'string' ? rawToken.trim() : '';

    if (!ROOM_ID_PATTERN.test(roomId)) {
      return {
        response: {
          ok: false,
          code: 'ROOM_NOT_FOUND',
          message: 'El duelo de Sudoku ya no existe o fue cerrado.',
        },
      };
    }

    if (!TOKEN_PATTERN.test(token)) {
      return {
        response: {
          ok: false,
          code: 'INVALID_TOKEN',
          message: 'Sesión de reconexión inválida.',
        },
      };
    }

    const room = this.rooms.get(roomId);
    if (!room) {
      return {
        response: {
          ok: false,
          code: 'ROOM_NOT_FOUND',
          message: 'El duelo de Sudoku ya no existe o fue cerrado.',
        },
      };
    }

    if (safeTokenEquals(room.hostToken, token)) {
      const replacedSocketId =
        room.hostSocketId && room.hostSocketId !== socketId
          ? room.hostSocketId
          : undefined;

      if (replacedSocketId) {
        this.socketToRoom.delete(replacedSocketId);
      }

      if (room.hostDisconnectTimer) {
        clearTimeout(room.hostDisconnectTimer);
        room.hostDisconnectTimer = null;
      }

      room.hostSocketId = socketId;
      this.socketToRoom.set(socketId, roomId);

      logger.info('SUDOKU_HOST_RECONNECTED', 'Anfitrión reconectado a duelo Sudoku', {
        roomId,
        activeSudokuRooms: this.rooms.size,
      });

      return {
        replacedSocketId,
        opponentNotification: room.guestSocketId
          ? {
              socketId: room.guestSocketId,
              notice: 'El anfitrión se reconectó.',
            }
          : undefined,
        response: {
          ok: true,
          roomId,
          role: 'host',
          state: this.buildStateForRole(
            room,
            'host',
            'Conexión restablecida.'
          ),
          inactivityWarning: this.buildActiveInactivityWarning(room),
        },
      };
    }

    if (room.guestToken && safeTokenEquals(room.guestToken, token)) {
      const replacedSocketId =
        room.guestSocketId && room.guestSocketId !== socketId
          ? room.guestSocketId
          : undefined;

      if (replacedSocketId) {
        this.socketToRoom.delete(replacedSocketId);
      }

      if (room.guestDisconnectTimer) {
        clearTimeout(room.guestDisconnectTimer);
        room.guestDisconnectTimer = null;
      }

      room.guestSocketId = socketId;
      this.socketToRoom.set(socketId, roomId);

      logger.info('SUDOKU_GUEST_RECONNECTED', 'Invitado reconectado a duelo Sudoku', {
        roomId,
        activeSudokuRooms: this.rooms.size,
      });

      return {
        replacedSocketId,
        opponentNotification: room.hostSocketId
          ? {
              socketId: room.hostSocketId,
              notice: 'Tu rival se reconectó.',
            }
          : undefined,
        response: {
          ok: true,
          roomId,
          role: 'guest',
          state: this.buildStateForRole(
            room,
            'guest',
            'Conexión restablecida.'
          ),
          inactivityWarning: this.buildActiveInactivityWarning(room),
        },
      };
    }

    return {
      response: {
        ok: false,
        code: 'INVALID_TOKEN',
        message: 'No se pudo validar tu sesión en este duelo.',
      },
    };
  }

  reportProgress(
    socketId: string,
    roomId: string,
    rawFilledCount: number
  ): SudokuProgressOutcome {
    const room = this.rooms.get(roomId);
    if (!room || room.status !== 'playing') {
      return {};
    }

    const role = this.getRole(room, socketId);
    if (!role) {
      return {};
    }

    const filledCount = Math.max(0, Math.min(81, Math.round(rawFilledCount)));
    room.lastActivityAt = Date.now();
    this.scheduleInactivityWarning(room);

    if (role === 'host') {
      room.hostFilledCount = filledCount;
      return {
        roomId,
        notifySocketId: room.guestSocketId ?? undefined,
        filledCount,
      };
    }

    room.guestFilledCount = filledCount;
    return {
      roomId,
      notifySocketId: room.hostSocketId ?? undefined,
      filledCount,
    };
  }

  submitSolution(
    socketId: string,
    roomId: string,
    grid: number[]
  ): SudokuSubmitOutcome {
    const room = this.rooms.get(roomId);
    if (!room) {
      return {
        response: {
          ok: false,
          code: 'ROOM_NOT_FOUND',
          message: 'El duelo ya no existe o fue cerrado.',
        },
      };
    }

    const role = this.getRole(room, socketId);
    if (!role) {
      return {
        response: {
          ok: false,
          code: 'NOT_IN_ROOM',
          message: 'No perteneces a esta sala.',
        },
      };
    }

    if (room.status === 'finished') {
      return {
        response: {
          ok: false,
          code: 'GAME_FINISHED',
          message: 'El duelo ya finalizó.',
        },
      };
    }

    if (room.status !== 'playing' || !room.puzzle) {
      return {
        response: {
          ok: false,
          code: 'WAITING_FOR_OPPONENT',
          message: 'Esperando a que inicie el duelo.',
        },
      };
    }

    room.lastActivityAt = Date.now();
    this.scheduleInactivityWarning(room);

    const isValid = validateSudokuSubmission(room.puzzle, grid);
    if (!isValid) {
      return {
        response: {
          ok: true,
          valid: false,
          message:
            'El tablero tiene errores. Revisa filas, columnas y bloques.',
        },
      };
    }

    room.status = 'finished';
    room.winner = role;
    room.rematchRequestedByHost = false;
    room.rematchRequestedByGuest = false;

    let rivalSocketId: string | null = null;
    if (role === 'host') {
      room.hostFilledCount = 81;
      rivalSocketId = room.guestSocketId;
    } else {
      room.guestFilledCount = 81;
      rivalSocketId = room.hostSocketId;
    }

    logger.info('SUDOKU_FINISHED', 'Duelo Sudoku finalizado por solución válida', {
      roomId,
      difficulty: room.difficulty,
      round: room.round,
      winner: role,
      activeSudokuRooms: this.rooms.size,
    });

    const finishedPayload: SudokuFinishedPayload = {
      winner: role,
      reason: 'solved',
      notice:
        role === 'host'
          ? 'El anfitrión completó correctamente el Sudoku.'
          : 'El invitado completó correctamente el Sudoku.',
    };

    return {
      roomId,
      finishedPayload,
      rivalProgressNotification: rivalSocketId
        ? { socketId: rivalSocketId, filledCount: 81 }
        : undefined,
      response: {
        ok: true,
        valid: true,
      },
    };
  }

  requestRematch(socketId: string, roomId: string): SudokuRematchOutcome {
    const room = this.rooms.get(roomId);
    if (!room) {
      return {
        response: {
          ok: false,
          code: 'ROOM_NOT_FOUND',
          message: 'El duelo ya no existe o fue cerrado.',
        },
      };
    }

    const role = this.getRole(room, socketId);
    if (!role) {
      return {
        response: {
          ok: false,
          code: 'NOT_IN_ROOM',
          message: 'No perteneces a esta sala.',
        },
      };
    }

    if (room.status !== 'finished') {
      return {
        response: {
          ok: false,
          code: 'GAME_NOT_FINISHED',
          message: 'La revancha solo está disponible al finalizar el duelo.',
        },
      };
    }

    if (!room.hostSocketId || !room.guestSocketId) {
      return {
        response: {
          ok: false,
          code: 'WAITING_FOR_OPPONENT',
          message: 'Tu rival ya no está conectado en la sala.',
        },
      };
    }

    room.lastActivityAt = Date.now();
    this.scheduleInactivityWarning(room);

    if (role === 'host') {
      room.rematchRequestedByHost = true;
    } else {
      room.rematchRequestedByGuest = true;
    }

    if (room.rematchRequestedByHost && room.rematchRequestedByGuest) {
      const startPayload = this.startNewRound(
        room,
        `¡Revancha iniciada! Nuevo tablero (${DIFFICULTY_LABELS[room.difficulty]}).`
      );

      logger.info('SUDOKU_REMATCH_STARTED', 'Revancha Sudoku iniciada', {
        roomId,
        difficulty: room.difficulty,
        round: room.round,
        initialFilledCount: startPayload.initialFilledCount,
        activeSudokuRooms: this.rooms.size,
      });

      return {
        roomId,
        startPayload,
        response: {
          ok: true,
          status: 'restarted',
        },
      };
    }

    const rivalSocketId =
      role === 'host' ? room.guestSocketId : room.hostSocketId;

    return {
      roomId,
      offeredNotification: rivalSocketId
        ? {
            socketId: rivalSocketId,
            notice: 'Tu rival pide revancha.',
          }
        : undefined,
      response: {
        ok: true,
        status: 'waiting_rival',
      },
    };
  }

  endGame(socketId: string, roomId: string): SudokuEndOutcome {
    const room = this.rooms.get(roomId);
    if (!room || room.hostSocketId !== socketId) {
      return { ok: false };
    }

    const reason: RoomCloseReason = 'ENDED_BY_HOST';
    this.destroyRoom(room, reason);

    return {
      ok: true,
      roomId,
      closedPayload: {
        reason,
        notice: 'El anfitrión terminó el duelo.',
      },
    };
  }

  leaveRoom(socketId: string, roomId: string): SudokuLeaveOutcome {
    const room = this.rooms.get(roomId);
    if (!room) {
      return { response: { ok: false, code: 'ROOM_NOT_FOUND' } };
    }

    if (room.guestSocketId !== socketId) {
      return { response: { ok: false, code: 'FORBIDDEN' } };
    }

    const presencePayload = this.releaseGuestSeat(room, 'SUDOKU_GUEST_LEFT');

    return {
      response: { ok: true },
      roomId,
      hostNotification: room.hostSocketId
        ? {
            hostSocketId: room.hostSocketId,
            payload: presencePayload,
          }
        : undefined,
    };
  }

  handleBeaconExit(
    rawRoomId: string,
    rawToken: string
  ): SudokuDisconnectOutcome {
    const roomId = typeof rawRoomId === 'string' ? rawRoomId.trim() : '';
    const token = typeof rawToken === 'string' ? rawToken.trim() : '';
    if (!ROOM_ID_PATTERN.test(roomId) || !TOKEN_PATTERN.test(token)) {
      return { type: 'none' };
    }

    const room = this.rooms.get(roomId);
    if (!room) {
      return { type: 'none' };
    }

    if (safeTokenEquals(room.hostToken, token)) {
      const guestSocketId = room.guestSocketId ?? undefined;
      this.destroyRoom(room, 'HOST_DISCONNECTED');
      return {
        type: 'room_closed',
        roomId,
        notifySocketId: guestSocketId,
        closedPayload: {
          reason: 'HOST_DISCONNECTED',
          notice: 'El anfitrión cerró el duelo. La sala ha finalizado.',
        },
      };
    }

    if (room.guestToken && safeTokenEquals(room.guestToken, token)) {
      const presencePayload = this.releaseGuestSeat(
        room,
        'SUDOKU_GUEST_CLOSED_TAB'
      );
      return {
        type: 'opponent_left',
        roomId,
        notifySocketId: room.hostSocketId ?? undefined,
        presencePayload,
      };
    }

    return { type: 'none' };
  }

  handleDisconnect(
    socketId: string,
    options: { immediate?: boolean } = {}
  ): SudokuDisconnectOutcome {
    const roomId = this.socketToRoom.get(socketId);
    if (!roomId) {
      return { type: 'none' };
    }
    this.socketToRoom.delete(socketId);

    const room = this.rooms.get(roomId);
    if (!room) {
      return { type: 'none' };
    }

    if (room.hostSocketId === socketId) {
      if (options.immediate) {
        const guestSocketId = room.guestSocketId ?? undefined;
        this.destroyRoom(room, 'HOST_DISCONNECTED');
        return {
          type: 'room_closed',
          roomId,
          notifySocketId: guestSocketId,
          closedPayload: {
            reason: 'HOST_DISCONNECTED',
            notice: 'El anfitrión se desconectó. El duelo ha finalizado.',
          },
        };
      }

      room.hostSocketId = null;
      if (room.hostDisconnectTimer) {
        clearTimeout(room.hostDisconnectTimer);
      }

      logger.info(
        'SUDOKU_HOST_DISCONNECT_GRACE',
        'Conexión del anfitrión interrumpida en Sudoku; iniciando ventana de gracia',
        {
          roomId,
          reconnectGraceMs: this.reconnectGraceMs,
          activeSudokuRooms: this.rooms.size,
        }
      );

      room.hostDisconnectTimer = setTimeout(() => {
        room.hostDisconnectTimer = null;
        if (!this.rooms.has(room.id) || room.hostSocketId !== null) return;

        this.destroyRoom(room, 'HOST_DISCONNECTED');
        this.callbacks.onRoomClosed(room.id, {
          reason: 'HOST_DISCONNECTED',
          notice: 'El anfitrión se desconectó. El duelo ha finalizado.',
        });
      }, this.reconnectGraceMs);

      return {
        type: 'opponent_reconnecting',
        roomId,
        notifySocketId: room.guestSocketId ?? undefined,
        reconnectingNotice:
          'Conexión del anfitrión inestable. Esperando reconexión...',
      };
    }

    if (room.guestSocketId === socketId) {
      if (options.immediate) {
        const presencePayload = this.releaseGuestSeat(
          room,
          'SUDOKU_GUEST_DISCONNECTED'
        );
        return {
          type: 'opponent_left',
          roomId,
          notifySocketId: room.hostSocketId ?? undefined,
          presencePayload,
        };
      }

      room.guestSocketId = null;
      if (room.guestDisconnectTimer) {
        clearTimeout(room.guestDisconnectTimer);
      }

      logger.info(
        'SUDOKU_GUEST_DISCONNECT_GRACE',
        'Conexión del invitado interrumpida en Sudoku; iniciando ventana de gracia',
        {
          roomId,
          reconnectGraceMs: this.reconnectGraceMs,
          activeSudokuRooms: this.rooms.size,
        }
      );

      room.guestDisconnectTimer = setTimeout(() => {
        room.guestDisconnectTimer = null;
        if (!this.rooms.has(room.id) || room.guestSocketId !== null) return;

        const presencePayload = this.releaseGuestSeat(
          room,
          'SUDOKU_GUEST_RECONNECT_TIMEOUT'
        );
        this.callbacks.onOpponentLeft(
          room.id,
          room.hostSocketId,
          presencePayload
        );
      }, this.reconnectGraceMs);

      return {
        type: 'opponent_reconnecting',
        roomId,
        notifySocketId: room.hostSocketId ?? undefined,
        reconnectingNotice:
          'Conexión del rival inestable. Esperando reconexión...',
      };
    }

    return { type: 'none' };
  }

  destroyAllRooms(): void {
    for (const room of this.rooms.values()) {
      this.clearTimers(room);
    }
    this.rooms.clear();
    this.socketToRoom.clear();
  }

  private startNewRound(room: SudokuRoom, notice: string): SudokuStartPayload {
    const generated = generateSudoku(room.difficulty);
    room.round += 1;
    room.puzzle = generated.puzzle;
    room.solution = generated.solution;
    room.status = 'playing';
    room.winner = undefined;
    room.hostFilledCount = generated.initialFilledCount;
    room.guestFilledCount = generated.initialFilledCount;
    room.rematchRequestedByHost = false;
    room.rematchRequestedByGuest = false;
    room.lastActivityAt = Date.now();
    this.scheduleInactivityWarning(room);

    return {
      puzzle: generated.puzzle,
      difficulty: room.difficulty,
      round: room.round,
      initialFilledCount: generated.initialFilledCount,
      status: 'playing',
      notice,
    };
  }

  private releaseGuestSeat(
    room: SudokuRoom,
    reason: string
  ): RoomPresencePayload {
    if (room.guestDisconnectTimer) {
      clearTimeout(room.guestDisconnectTimer);
      room.guestDisconnectTimer = null;
    }

    if (
      room.guestSocketId &&
      this.socketToRoom.get(room.guestSocketId) === room.id
    ) {
      this.socketToRoom.delete(room.guestSocketId);
    }

    room.guestSocketId = null;
    room.guestToken = null;
    room.rematchRequestedByHost = false;
    room.rematchRequestedByGuest = false;

    if (room.status !== 'finished') {
      room.status = 'waiting';
    }

    logger.info('SUDOKU_GUEST_LEFT', 'Invitado salió del duelo Sudoku', {
      roomId: room.id,
      reason,
      activeSudokuRooms: this.rooms.size,
    });

    return {
      status: room.status,
      notice:
        room.status === 'finished'
          ? 'Tu rival salió de la sala.'
          : 'Tu rival salió del duelo. Puedes compartir el enlace para iniciar otro duelo o terminar la sala.',
    };
  }

  private getRole(room: SudokuRoom, socketId: string): PlayerRole | null {
    if (room.hostSocketId === socketId) return 'host';
    if (room.guestSocketId === socketId) return 'guest';
    return null;
  }

  private generateUniqueRoomId(): string {
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const candidate = crypto.randomBytes(6).toString('base64url');
      if (!this.rooms.has(candidate)) {
        return candidate;
      }
    }
    return crypto.randomBytes(9).toString('base64url');
  }

  private generateToken(): string {
    return crypto.randomBytes(16).toString('base64url');
  }

  private scheduleInactivityWarning(room: SudokuRoom): void {
    this.clearInactivityTimers(room);
    room.inactivityClosesAt = null;

    room.warningTimer = setTimeout(() => {
      room.warningTimer = null;
      if (!this.rooms.has(room.id)) return;

      const closesAt = Date.now() + this.inactivityCloseGraceMs;
      const remainingSeconds = Math.max(
        1,
        Math.round(this.inactivityCloseGraceMs / 1000)
      );
      room.inactivityClosesAt = closesAt;

      const graceLabel = formatGraceLabel(this.inactivityCloseGraceMs);
      const payload: InactivityWarningPayload = {
        closesAt,
        remainingSeconds,
        notice: `Sin actividad reciente. La sala se cerrará en ${graceLabel}.`,
      };

      logger.warning(
        'SUDOKU_INACTIVITY_WARNING',
        'Alerta de inactividad emitida en duelo Sudoku',
        {
          roomId: room.id,
          activeSudokuRooms: this.rooms.size,
          remainingSeconds,
        }
      );

      this.callbacks.onInactivityWarning(room.id, payload);

      room.closeTimer = setTimeout(() => {
        room.closeTimer = null;
        if (!this.rooms.has(room.id)) return;

        this.destroyRoom(room, 'INACTIVITY_TIMEOUT');
        this.callbacks.onRoomClosed(room.id, {
          reason: 'INACTIVITY_TIMEOUT',
          notice: 'La sala de duelo se cerró automáticamente por inactividad.',
        });
      }, this.inactivityCloseGraceMs);
    }, this.inactivityWarningMs);
  }

  private buildActiveInactivityWarning(
    room: SudokuRoom
  ): InactivityWarningPayload | null {
    if (!room.inactivityClosesAt) return null;
    const remainingMs = room.inactivityClosesAt - Date.now();
    if (remainingMs <= 0) return null;

    return {
      closesAt: room.inactivityClosesAt,
      remainingSeconds: Math.max(1, Math.ceil(remainingMs / 1000)),
      notice: 'Sin actividad reciente. La sala se cerrará pronto.',
    };
  }

  private clearInactivityTimers(room: SudokuRoom): void {
    if (room.warningTimer) {
      clearTimeout(room.warningTimer);
      room.warningTimer = null;
    }
    if (room.closeTimer) {
      clearTimeout(room.closeTimer);
      room.closeTimer = null;
    }
  }

  private clearTimers(room: SudokuRoom): void {
    this.clearInactivityTimers(room);
    if (room.hostDisconnectTimer) {
      clearTimeout(room.hostDisconnectTimer);
      room.hostDisconnectTimer = null;
    }
    if (room.guestDisconnectTimer) {
      clearTimeout(room.guestDisconnectTimer);
      room.guestDisconnectTimer = null;
    }
  }

  private destroyRoom(room: SudokuRoom, reason: RoomCloseReason): void {
    this.clearTimers(room);
    this.rooms.delete(room.id);

    if (
      room.hostSocketId &&
      this.socketToRoom.get(room.hostSocketId) === room.id
    ) {
      this.socketToRoom.delete(room.hostSocketId);
    }
    if (
      room.guestSocketId &&
      this.socketToRoom.get(room.guestSocketId) === room.id
    ) {
      this.socketToRoom.delete(room.guestSocketId);
    }

    logger.info('SUDOKU_ROOM_CLOSED', 'Sala de duelo Sudoku cerrada', {
      roomId: room.id,
      reason,
      difficulty: room.difficulty,
      roundsPlayed: room.round,
      activeSudokuRooms: this.rooms.size,
      durationSeconds: Math.round((Date.now() - room.createdAt) / 1000),
    });
  }

  private buildStateForRole(
    room: SudokuRoom,
    role: PlayerRole,
    notice?: string
  ): SudokuStatePayload {
    const isHost = role === 'host';
    return {
      difficulty: room.difficulty,
      status: room.status,
      round: room.round,
      puzzle: room.puzzle,
      myFilledCount: isHost ? room.hostFilledCount : room.guestFilledCount,
      opponentFilledCount: isHost
        ? room.guestFilledCount
        : room.hostFilledCount,
      winner: room.winner,
      rematchRequestedByMe: isHost
        ? room.rematchRequestedByHost
        : room.rematchRequestedByGuest,
      rematchRequestedByOpponent: isHost
        ? room.rematchRequestedByGuest
        : room.rematchRequestedByHost,
      notice,
    };
  }
}
