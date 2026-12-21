import crypto from 'node:crypto';
import { Chess } from 'chess.js';
import type {
  GameMovePayload,
  GameMoveResponse,
  GameResult,
  GameStatePayload,
  InactivityWarningPayload,
  PieceColor,
  RoomClosedPayload,
  RoomCloseReason,
  RoomCreateResponse,
  RoomJoinResponse,
  RoomPresencePayload,
  RoomStatus,
} from '../types/socket.js';
import { logger } from '../utils/logger.js';

interface Room {
  id: string;
  hostSocketId: string;
  guestSocketId: string | null;
  chess: Chess;
  status: RoomStatus;
  result?: GameResult;
  createdAt: number;
  lastActivityAt: number;
  inactivityClosesAt: number | null;
  warningTimer: NodeJS.Timeout | null;
  closeTimer: NodeJS.Timeout | null;
}

export interface RoomManagerCallbacks {
  onInactivityWarning: (
    roomId: string,
    payload: InactivityWarningPayload
  ) => void;
  onRoomClosed: (roomId: string, payload: RoomClosedPayload) => void;
}

export interface RoomManagerOptions {
  inactivityWarningMs: number;
  inactivityCloseGraceMs: number;
  callbacks: RoomManagerCallbacks;
}

export interface DisconnectOutcome {
  type: 'none' | 'room_closed' | 'guest_left';
  roomId?: string;
  closedPayload?: RoomClosedPayload;
  presencePayload?: RoomPresencePayload;
  notifySocketId?: string;
}

export interface EndGameOutcome {
  ok: boolean;
  roomId?: string;
  closedPayload?: RoomClosedPayload;
}

export interface MoveOutcome {
  response: GameMoveResponse;
  state?: GameStatePayload;
}

const ROOM_ID_PATTERN = /^[A-Za-z0-9_-]{6,32}$/;

export class RoomManager {
  private readonly rooms = new Map<string, Room>();
  private readonly socketToRoom = new Map<string, string>();
  private readonly inactivityWarningMs: number;
  private readonly inactivityCloseGraceMs: number;
  private readonly callbacks: RoomManagerCallbacks;

  constructor(options: RoomManagerOptions) {
    this.inactivityWarningMs = options.inactivityWarningMs;
    this.inactivityCloseGraceMs = options.inactivityCloseGraceMs;
    this.callbacks = options.callbacks;
  }

  getActiveRoomCount(): number {
    return this.rooms.size;
  }

  createRoom(hostSocketId: string): {
    response: RoomCreateResponse;
    previousDisconnect?: DisconnectOutcome;
  } {
    let previousDisconnect: DisconnectOutcome | undefined;
    if (this.socketToRoom.has(hostSocketId)) {
      previousDisconnect = this.handleDisconnect(hostSocketId);
    }

    const roomId = this.generateUniqueRoomId();
    const now = Date.now();
    const room: Room = {
      id: roomId,
      hostSocketId,
      guestSocketId: null,
      chess: new Chess(),
      status: 'waiting',
      createdAt: now,
      lastActivityAt: now,
      inactivityClosesAt: null,
      warningTimer: null,
      closeTimer: null,
    };

    this.rooms.set(roomId, room);
    this.socketToRoom.set(hostSocketId, roomId);
    this.scheduleInactivityWarning(room);

    logger.info('ROOM_CREATED', 'Sala creada en memoria', {
      roomId,
      activeRooms: this.rooms.size,
    });

    return {
      previousDisconnect,
      response: {
        ok: true,
        roomId,
        role: 'host',
        color: 'w',
        state: this.buildGameState(
          room,
          'Sala creada. Comparte el enlace para invitar a tu oponente.'
        ),
      },
    };
  }

  joinRoom(
    socketId: string,
    rawRoomId: string
  ): {
    response: RoomJoinResponse;
    hostNotification?: {
      hostSocketId: string;
      payload: RoomPresencePayload;
    };
  } {
    const roomId = typeof rawRoomId === 'string' ? rawRoomId.trim() : '';
    if (!ROOM_ID_PATTERN.test(roomId)) {
      return {
        response: {
          ok: false,
          code: 'ROOM_NOT_FOUND',
          message: 'La partida ya no existe o fue cerrada.',
        },
      };
    }

    const room = this.rooms.get(roomId);
    if (!room) {
      return {
        response: {
          ok: false,
          code: 'ROOM_NOT_FOUND',
          message: 'La partida ya no existe o fue cerrada.',
        },
      };
    }

    if (room.hostSocketId === socketId) {
      return {
        response: {
          ok: false,
          code: 'ROOM_FULL',
          message: 'Ya estás conectado a esta partida como anfitrión.',
        },
      };
    }

    if (room.guestSocketId && room.guestSocketId !== socketId) {
      return {
        response: {
          ok: false,
          code: 'ROOM_FULL',
          message: 'La sala ya está completa (máximo 2 jugadores).',
        },
      };
    }

    if (
      this.socketToRoom.has(socketId) &&
      this.socketToRoom.get(socketId) !== roomId
    ) {
      this.handleDisconnect(socketId);
    }

    room.guestSocketId = socketId;
    this.socketToRoom.set(socketId, roomId);

    if (room.status !== 'finished') {
      room.status = 'playing';
    }

    logger.info('GUEST_JOINED', 'Invitado conectado a la sala', {
      roomId,
      activeRooms: this.rooms.size,
    });

    const notice =
      room.status === 'finished'
        ? this.formatGameResultNotice(room.result)
        : 'Te has unido a la partida. Juegas con negras.';

    const inactivityWarning = this.buildActiveInactivityWarning(room);

    return {
      response: {
        ok: true,
        roomId,
        role: 'guest',
        color: 'b',
        state: this.buildGameState(room, notice),
        inactivityWarning,
      },
      hostNotification: {
        hostSocketId: room.hostSocketId,
        payload: {
          status: room.status,
          notice: 'El invitado se ha conectado. La partida está en curso.',
        },
      },
    };
  }

  makeMove(socketId: string, payload: GameMovePayload): MoveOutcome {
    const room = this.rooms.get(payload.roomId);
    if (!room) {
      return { response: { ok: false, code: 'ROOM_NOT_FOUND' } };
    }

    const playerColor = this.getPlayerColor(room, socketId);
    if (!playerColor) {
      return { response: { ok: false, code: 'NOT_IN_ROOM' } };
    }

    if (room.status === 'finished') {
      return { response: { ok: false, code: 'GAME_FINISHED' } };
    }

    if (!room.guestSocketId) {
      return { response: { ok: false, code: 'WAITING_FOR_OPPONENT' } };
    }

    if (room.chess.turn() !== playerColor) {
      return { response: { ok: false, code: 'NOT_YOUR_TURN' } };
    }

    try {
      const move = room.chess.move({
        from: payload.from,
        to: payload.to,
        promotion: payload.promotion,
      });

      if (!move) {
        return { response: { ok: false, code: 'ILLEGAL_MOVE' } };
      }
    } catch {
      return { response: { ok: false, code: 'ILLEGAL_MOVE' } };
    }

    room.lastActivityAt = Date.now();
    this.scheduleInactivityWarning(room);

    const result = this.evaluateGameResult(room.chess, playerColor);
    if (result) {
      room.status = 'finished';
      room.result = result;
    }

    let notice: string | undefined;
    if (result) {
      notice = this.formatGameResultNotice(result);
    } else if (room.chess.inCheck()) {
      const checkedSide = room.chess.turn() === 'w' ? 'blancas' : 'negras';
      notice = `Jaque a las ${checkedSide}.`;
    }

    return {
      response: { ok: true },
      state: this.buildGameState(room, notice),
    };
  }

  endGame(socketId: string, roomId: string): EndGameOutcome {
    const room = this.rooms.get(roomId);
    if (!room) {
      return { ok: false };
    }

    const isHost = room.hostSocketId === socketId;
    const isGuest = room.guestSocketId === socketId;
    if (!isHost && !isGuest) {
      return { ok: false };
    }

    const reason: RoomCloseReason = isHost ? 'ENDED_BY_HOST' : 'ENDED_BY_GUEST';
    const notice = isHost
      ? 'El anfitrión terminó la partida.'
      : 'El invitado terminó la partida.';

    this.destroyRoom(room, reason);

    return {
      ok: true,
      roomId,
      closedPayload: { reason, notice },
    };
  }

  handleDisconnect(socketId: string): DisconnectOutcome {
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
      const guestSocketId = room.guestSocketId;
      this.destroyRoom(room, 'HOST_DISCONNECTED');

      return {
        type: 'room_closed',
        roomId,
        notifySocketId: guestSocketId ?? undefined,
        closedPayload: {
          reason: 'HOST_DISCONNECTED',
          notice: 'El anfitrión se desconectó. La partida ha finalizado.',
        },
      };
    }

    if (room.guestSocketId === socketId) {
      room.guestSocketId = null;
      if (room.status !== 'finished') {
        room.status = 'waiting';
      }

      logger.info(
        'GUEST_LEFT',
        'Invitado desconectado; puesto liberado manteniendo el tablero',
        {
          roomId,
          activeRooms: this.rooms.size,
        }
      );

      return {
        type: 'guest_left',
        roomId,
        notifySocketId: room.hostSocketId,
        presencePayload: {
          status: room.status,
          notice:
            'El invitado se desconectó. Su lugar quedó libre para que otra persona continúe la partida con el enlace.',
        },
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

  private generateUniqueRoomId(): string {
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const candidate = crypto.randomBytes(6).toString('base64url');
      if (!this.rooms.has(candidate)) {
        return candidate;
      }
    }
    return crypto.randomBytes(9).toString('base64url');
  }

  private getPlayerColor(room: Room, socketId: string): PieceColor | null {
    if (room.hostSocketId === socketId) return 'w';
    if (room.guestSocketId === socketId) return 'b';
    return null;
  }

  private scheduleInactivityWarning(room: Room): void {
    this.clearTimers(room);
    room.inactivityClosesAt = null;

    room.warningTimer = setTimeout(() => {
      if (!this.rooms.has(room.id)) return;

      const closesAt = Date.now() + this.inactivityCloseGraceMs;
      const remainingSeconds = Math.max(
        1,
        Math.round(this.inactivityCloseGraceMs / 1000)
      );
      room.inactivityClosesAt = closesAt;

      const payload: InactivityWarningPayload = {
        closesAt,
        remainingSeconds,
        notice:
          'Sin movimientos recientes. La sala se cerrará en 2 minutos si no hay jugadas.',
      };

      logger.warning('INACTIVITY_WARNING', 'Alerta de inactividad emitida', {
        roomId: room.id,
        activeRooms: this.rooms.size,
        remainingSeconds,
      });

      this.callbacks.onInactivityWarning(room.id, payload);

      room.closeTimer = setTimeout(() => {
        if (!this.rooms.has(room.id)) return;

        this.destroyRoom(room, 'INACTIVITY_TIMEOUT');
        this.callbacks.onRoomClosed(room.id, {
          reason: 'INACTIVITY_TIMEOUT',
          notice: 'La sala se cerró automáticamente por inactividad.',
        });
      }, this.inactivityCloseGraceMs);
    }, this.inactivityWarningMs);
  }

  private buildActiveInactivityWarning(
    room: Room
  ): InactivityWarningPayload | null {
    if (!room.inactivityClosesAt) return null;
    const remainingMs = room.inactivityClosesAt - Date.now();
    if (remainingMs <= 0) return null;

    return {
      closesAt: room.inactivityClosesAt,
      remainingSeconds: Math.max(1, Math.ceil(remainingMs / 1000)),
      notice:
        'Sin movimientos recientes. La sala se cerrará pronto si no hay jugadas.',
    };
  }

  private clearTimers(room: Room): void {
    if (room.warningTimer) {
      clearTimeout(room.warningTimer);
      room.warningTimer = null;
    }
    if (room.closeTimer) {
      clearTimeout(room.closeTimer);
      room.closeTimer = null;
    }
  }

  private destroyRoom(room: Room, reason: RoomCloseReason): void {
    this.clearTimers(room);
    this.rooms.delete(room.id);

    if (this.socketToRoom.get(room.hostSocketId) === room.id) {
      this.socketToRoom.delete(room.hostSocketId);
    }
    if (
      room.guestSocketId &&
      this.socketToRoom.get(room.guestSocketId) === room.id
    ) {
      this.socketToRoom.delete(room.guestSocketId);
    }

    logger.info('ROOM_CLOSED', 'Sala cerrada y eliminada de memoria', {
      roomId: room.id,
      reason,
      activeRooms: this.rooms.size,
      durationSeconds: Math.round((Date.now() - room.createdAt) / 1000),
    });
  }

  private evaluateGameResult(
    chess: Chess,
    lastMover: PieceColor
  ): GameResult | undefined {
    if (chess.isCheckmate()) {
      return { reason: 'checkmate', winner: lastMover };
    }
    if (chess.isStalemate()) {
      return { reason: 'stalemate' };
    }
    if (chess.isThreefoldRepetition()) {
      return { reason: 'threefold' };
    }
    if (chess.isInsufficientMaterial()) {
      return { reason: 'insufficient_material' };
    }
    if (chess.isDraw()) {
      return { reason: 'draw' };
    }
    return undefined;
  }

  private formatGameResultNotice(result?: GameResult): string | undefined {
    if (!result) return undefined;
    switch (result.reason) {
      case 'checkmate':
        return result.winner === 'w'
          ? 'Jaque mate. Ganan las blancas.'
          : 'Jaque mate. Ganan las negras.';
      case 'stalemate':
        return 'Tablas por ahogado.';
      case 'threefold':
        return 'Tablas por triple repetición.';
      case 'insufficient_material':
        return 'Tablas por material insuficiente.';
      case 'draw':
        return 'La partida terminó en tablas.';
    }
  }

  private buildGameState(room: Room, notice?: string): GameStatePayload {
    return {
      fen: room.chess.fen(),
      turn: room.chess.turn(),
      status: room.status,
      inCheck: room.chess.inCheck(),
      result: room.result,
      notice,
    };
  }
}
