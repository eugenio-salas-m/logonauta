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
  RoomLeaveResponse,
  RoomPresencePayload,
  RoomReconnectResponse,
  RoomStatus,
} from '../types/socket.js';
import { logger } from '../utils/logger.js';

interface Room {
  id: string;
  hostSocketId: string | null;
  guestSocketId: string | null;
  hostToken: string;
  guestToken: string | null;
  chess: Chess;
  status: RoomStatus;
  result?: GameResult;
  createdAt: number;
  lastActivityAt: number;
  inactivityClosesAt: number | null;
  warningTimer: NodeJS.Timeout | null;
  closeTimer: NodeJS.Timeout | null;
  hostDisconnectTimer: NodeJS.Timeout | null;
  guestDisconnectTimer: NodeJS.Timeout | null;
}

export interface RoomManagerCallbacks {
  onInactivityWarning: (
    roomId: string,
    payload: InactivityWarningPayload
  ) => void;
  onRoomClosed: (roomId: string, payload: RoomClosedPayload) => void;
  onGuestLeft: (
    roomId: string,
    hostSocketId: string | null,
    payload: RoomPresencePayload
  ) => void;
}

export interface RoomManagerOptions {
  inactivityWarningMs: number;
  inactivityCloseGraceMs: number;
  reconnectGraceMs: number;
  maxActiveRooms: number;
  callbacks: RoomManagerCallbacks;
}

export interface DisconnectOutcome {
  type: 'none' | 'room_closed' | 'guest_left' | 'opponent_reconnecting';
  roomId?: string;
  closedPayload?: RoomClosedPayload;
  presencePayload?: RoomPresencePayload;
  reconnectingNotice?: string;
  notifySocketId?: string;
}

export interface EndGameOutcome {
  ok: boolean;
  roomId?: string;
  closedPayload?: RoomClosedPayload;
}

export interface LeaveRoomOutcome {
  response: RoomLeaveResponse;
  roomId?: string;
  hostNotification?: {
    hostSocketId: string;
    payload: RoomPresencePayload;
  };
}

export interface MoveOutcome {
  response: GameMoveResponse;
  state?: GameStatePayload;
}

export interface ReconnectOutcome {
  response: RoomReconnectResponse;
  replacedSocketId?: string;
  opponentNotification?: {
    socketId: string;
    notice: string;
  };
}

const ROOM_ID_PATTERN = /^[A-Za-z0-9_-]{6,32}$/;
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{16,64}$/;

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

export class RoomManager {
  private readonly rooms = new Map<string, Room>();
  private readonly socketToRoom = new Map<string, string>();
  private readonly inactivityWarningMs: number;
  private readonly inactivityCloseGraceMs: number;
  private readonly reconnectGraceMs: number;
  private readonly maxActiveRooms: number;
  private readonly callbacks: RoomManagerCallbacks;

  constructor(options: RoomManagerOptions) {
    this.inactivityWarningMs = options.inactivityWarningMs;
    this.inactivityCloseGraceMs = options.inactivityCloseGraceMs;
    this.reconnectGraceMs = options.reconnectGraceMs;
    this.maxActiveRooms = options.maxActiveRooms;
    this.callbacks = options.callbacks;
  }

  getActiveRoomCount(): number {
    return this.rooms.size;
  }

  getActiveRoomIds(): string[] {
    return Array.from(this.rooms.keys());
  }

  createRoom(hostSocketId: string): {
    response: RoomCreateResponse;
    previousDisconnect?: DisconnectOutcome;
  } {
    const alreadyInRoom = this.socketToRoom.has(hostSocketId);
    if (!alreadyInRoom && this.rooms.size >= this.maxActiveRooms) {
      logger.warning(
        'MAX_ROOMS_REACHED',
        'Límite máximo de salas activas alcanzado',
        {
          activeRooms: this.rooms.size,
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

    let previousDisconnect: DisconnectOutcome | undefined;
    if (alreadyInRoom) {
      previousDisconnect = this.handleDisconnect(hostSocketId, {
        immediate: true,
      });
    }

    const roomId = this.generateUniqueRoomId();
    const hostToken = this.generateToken();
    const now = Date.now();
    const room: Room = {
      id: roomId,
      hostSocketId,
      guestSocketId: null,
      hostToken,
      guestToken: null,
      chess: new Chess(),
      status: 'waiting',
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
        reconnectToken: hostToken,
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
    previousDisconnect?: DisconnectOutcome;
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

    if (room.guestSocketId === socketId && room.guestToken) {
      return {
        response: {
          ok: true,
          roomId,
          role: 'guest',
          color: 'b',
          reconnectToken: room.guestToken,
          state: this.buildGameState(room),
          inactivityWarning: this.buildActiveInactivityWarning(room),
        },
      };
    }

    if (room.guestSocketId !== null || room.guestDisconnectTimer !== null) {
      return {
        response: {
          ok: false,
          code: 'ROOM_FULL',
          message: 'La sala ya está completa (máximo 2 jugadores).',
        },
      };
    }

    let previousDisconnect: DisconnectOutcome | undefined;
    if (
      this.socketToRoom.has(socketId) &&
      this.socketToRoom.get(socketId) !== roomId
    ) {
      previousDisconnect = this.handleDisconnect(socketId, { immediate: true });
    }

    const guestToken = this.generateToken();
    room.guestSocketId = socketId;
    room.guestToken = guestToken;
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
      previousDisconnect,
      response: {
        ok: true,
        roomId,
        role: 'guest',
        color: 'b',
        reconnectToken: guestToken,
        state: this.buildGameState(room, notice),
        inactivityWarning,
      },
      hostNotification: room.hostSocketId
        ? {
            hostSocketId: room.hostSocketId,
            payload: {
              status: room.status,
              notice: 'El invitado se ha conectado. La partida está en curso.',
            },
          }
        : undefined,
    };
  }

  reconnectRoom(
    socketId: string,
    rawRoomId: string,
    rawToken: string
  ): ReconnectOutcome {
    const roomId = typeof rawRoomId === 'string' ? rawRoomId.trim() : '';
    const token = typeof rawToken === 'string' ? rawToken.trim() : '';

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

    if (!TOKEN_PATTERN.test(token)) {
      return {
        response: {
          ok: false,
          code: 'INVALID_TOKEN',
          message: 'No fue posible restaurar tu sesión en la partida.',
        },
      };
    }

    if (safeTokenEquals(token, room.hostToken)) {
      if (room.hostDisconnectTimer) {
        clearTimeout(room.hostDisconnectTimer);
        room.hostDisconnectTimer = null;
      }

      const previousSocketId =
        room.hostSocketId && room.hostSocketId !== socketId
          ? room.hostSocketId
          : undefined;
      if (previousSocketId) {
        this.socketToRoom.delete(previousSocketId);
      }

      room.hostSocketId = socketId;
      this.socketToRoom.set(socketId, roomId);

      logger.info('HOST_RECONNECTED', 'Anfitrión reconectado dentro de gracia', {
        roomId,
        activeRooms: this.rooms.size,
      });

      return {
        replacedSocketId: previousSocketId,
        response: {
          ok: true,
          roomId,
          role: 'host',
          color: 'w',
          state: this.buildGameState(room, 'Conexión restablecida.'),
          inactivityWarning: this.buildActiveInactivityWarning(room),
        },
        opponentNotification: room.guestSocketId
          ? {
              socketId: room.guestSocketId,
              notice: 'El anfitrión se reconectó. La partida continúa.',
            }
          : undefined,
      };
    }

    if (room.guestToken && safeTokenEquals(token, room.guestToken)) {
      if (room.guestDisconnectTimer) {
        clearTimeout(room.guestDisconnectTimer);
        room.guestDisconnectTimer = null;
      }

      const previousSocketId =
        room.guestSocketId && room.guestSocketId !== socketId
          ? room.guestSocketId
          : undefined;
      if (previousSocketId) {
        this.socketToRoom.delete(previousSocketId);
      }

      room.guestSocketId = socketId;
      this.socketToRoom.set(socketId, roomId);

      logger.info('GUEST_RECONNECTED', 'Invitado reconectado dentro de gracia', {
        roomId,
        activeRooms: this.rooms.size,
      });

      return {
        replacedSocketId: previousSocketId,
        response: {
          ok: true,
          roomId,
          role: 'guest',
          color: 'b',
          state: this.buildGameState(room, 'Conexión restablecida.'),
          inactivityWarning: this.buildActiveInactivityWarning(room),
        },
        opponentNotification: room.hostSocketId
          ? {
              socketId: room.hostSocketId,
              notice: 'El invitado se reconectó. La partida continúa.',
            }
          : undefined,
      };
    }

    return {
      response: {
        ok: false,
        code: 'INVALID_TOKEN',
        message: 'Tu lugar en esta partida ya no está disponible.',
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

    if (!room.hostSocketId || !room.guestSocketId) {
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

    if (room.hostSocketId !== socketId) {
      return { ok: false };
    }

    const reason: RoomCloseReason = 'ENDED_BY_HOST';
    this.destroyRoom(room, reason);

    return {
      ok: true,
      roomId,
      closedPayload: {
        reason,
        notice: 'El anfitrión terminó la partida.',
      },
    };
  }

  leaveRoom(socketId: string, roomId: string): LeaveRoomOutcome {
    const room = this.rooms.get(roomId);
    if (!room) {
      return { response: { ok: false, code: 'ROOM_NOT_FOUND' } };
    }

    if (room.guestSocketId !== socketId) {
      return { response: { ok: false, code: 'FORBIDDEN' } };
    }

    const presencePayload = this.releaseGuestSeat(room, 'GUEST_LEFT_ROOM');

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

  handleBeaconExit(rawRoomId: string, rawToken: string): DisconnectOutcome {
    const roomId = typeof rawRoomId === 'string' ? rawRoomId.trim() : '';
    const token = typeof rawToken === 'string' ? rawToken.trim() : '';
    if (!ROOM_ID_PATTERN.test(roomId) || !TOKEN_PATTERN.test(token)) {
      return { type: 'none' };
    }

    const room = this.rooms.get(roomId);
    if (!room) {
      return { type: 'none' };
    }

    if (safeTokenEquals(token, room.hostToken)) {
      const guestSocketId = room.guestSocketId;
      this.destroyRoom(room, 'HOST_DISCONNECTED');

      return {
        type: 'room_closed',
        roomId,
        notifySocketId: guestSocketId ?? undefined,
        closedPayload: {
          reason: 'HOST_DISCONNECTED',
          notice: 'El anfitrión cerró la partida.',
        },
      };
    }

    if (room.guestToken && safeTokenEquals(token, room.guestToken)) {
      const presencePayload = this.releaseGuestSeat(room, 'GUEST_CLOSED_TAB');
      return {
        type: 'guest_left',
        roomId,
        notifySocketId: room.hostSocketId ?? undefined,
        presencePayload,
      };
    }

    return { type: 'none' };
  }

  handleDisconnect(
    socketId: string,
    options: { immediate: boolean } = { immediate: false }
  ): DisconnectOutcome {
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

      room.hostSocketId = null;
      if (room.hostDisconnectTimer) {
        clearTimeout(room.hostDisconnectTimer);
      }

      logger.info(
        'HOST_DISCONNECT_GRACE',
        'Conexión del anfitrión interrumpida; iniciando ventana de gracia',
        {
          roomId,
          reconnectGraceMs: this.reconnectGraceMs,
          activeRooms: this.rooms.size,
        }
      );

      room.hostDisconnectTimer = setTimeout(() => {
        room.hostDisconnectTimer = null;
        if (!this.rooms.has(room.id) || room.hostSocketId !== null) return;

        this.destroyRoom(room, 'HOST_DISCONNECTED');
        this.callbacks.onRoomClosed(room.id, {
          reason: 'HOST_DISCONNECTED',
          notice: 'El anfitrión se desconectó. La partida ha finalizado.',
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
        const presencePayload = this.releaseGuestSeat(room, 'GUEST_DISCONNECTED');
        return {
          type: 'guest_left',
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
        'GUEST_DISCONNECT_GRACE',
        'Conexión del invitado interrumpida; iniciando ventana de gracia',
        {
          roomId,
          reconnectGraceMs: this.reconnectGraceMs,
          activeRooms: this.rooms.size,
        }
      );

      room.guestDisconnectTimer = setTimeout(() => {
        room.guestDisconnectTimer = null;
        if (!this.rooms.has(room.id) || room.guestSocketId !== null) return;

        const presencePayload = this.releaseGuestSeat(
          room,
          'GUEST_RECONNECT_TIMEOUT'
        );
        this.callbacks.onGuestLeft(room.id, room.hostSocketId, presencePayload);
      }, this.reconnectGraceMs);

      return {
        type: 'opponent_reconnecting',
        roomId,
        notifySocketId: room.hostSocketId ?? undefined,
        reconnectingNotice:
          'Conexión del invitado inestable. Esperando reconexión...',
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

  private releaseGuestSeat(room: Room, reason: string): RoomPresencePayload {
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
    if (room.status !== 'finished') {
      room.status = 'waiting';
    }

    logger.info(
      'GUEST_LEFT',
      'Invitado salió de la sala; puesto liberado manteniendo el tablero',
      {
        roomId: room.id,
        reason,
        activeRooms: this.rooms.size,
      }
    );

    return {
      status: room.status,
      notice:
        'El invitado salió de la partida. Su lugar quedó libre para que otra persona continúe con el enlace.',
    };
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

  private getPlayerColor(room: Room, socketId: string): PieceColor | null {
    if (room.hostSocketId === socketId) return 'w';
    if (room.guestSocketId === socketId) return 'b';
    return null;
  }

  private scheduleInactivityWarning(room: Room): void {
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
        notice: `Sin movimientos recientes. La sala se cerrará en ${graceLabel} si no hay jugadas.`,
      };

      logger.warning('INACTIVITY_WARNING', 'Alerta de inactividad emitida', {
        roomId: room.id,
        activeRooms: this.rooms.size,
        remainingSeconds,
      });

      this.callbacks.onInactivityWarning(room.id, payload);

      room.closeTimer = setTimeout(() => {
        room.closeTimer = null;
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

  private clearInactivityTimers(room: Room): void {
    if (room.warningTimer) {
      clearTimeout(room.warningTimer);
      room.warningTimer = null;
    }
    if (room.closeTimer) {
      clearTimeout(room.closeTimer);
      room.closeTimer = null;
    }
  }

  private clearTimers(room: Room): void {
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

  private destroyRoom(room: Room, reason: RoomCloseReason): void {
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
