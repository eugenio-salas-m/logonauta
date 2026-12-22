import type { Server, Socket } from 'socket.io';
import type {
  AiDifficulty,
  ClientToServerEvents,
  GameMovePayload,
  PromotionPiece,
  ServerToClientEvents,
} from '../types/socket.js';
import type { DisconnectOutcome, RoomManager } from '../rooms/roomManager.js';

export type TypedSocketServer = Server<
  ClientToServerEvents,
  ServerToClientEvents
>;

type TypedSocket = Socket<ClientToServerEvents, ServerToClientEvents>;

const VALID_PROMOTIONS = new Set<PromotionPiece>(['q', 'r', 'b', 'n']);
const VALID_AI_DIFFICULTIES = new Set<AiDifficulty>(['easy', 'medium', 'hard']);
const SQUARE_PATTERN = /^[a-h][1-8]$/;

function parseMovePayload(raw: unknown): GameMovePayload | null {
  if (!raw || typeof raw !== 'object') return null;
  const candidate = raw as Record<string, unknown>;
  if (
    typeof candidate.roomId !== 'string' ||
    typeof candidate.from !== 'string' ||
    typeof candidate.to !== 'string'
  ) {
    return null;
  }

  if (
    !SQUARE_PATTERN.test(candidate.from) ||
    !SQUARE_PATTERN.test(candidate.to)
  ) {
    return null;
  }

  let promotion: PromotionPiece | undefined;
  if (candidate.promotion !== undefined) {
    if (
      typeof candidate.promotion !== 'string' ||
      !VALID_PROMOTIONS.has(candidate.promotion as PromotionPiece)
    ) {
      return null;
    }
    promotion = candidate.promotion as PromotionPiece;
  }

  return {
    roomId: candidate.roomId.trim(),
    from: candidate.from,
    to: candidate.to,
    promotion,
  };
}

function parseInviteAiPayload(
  raw: unknown
): { roomId: string; difficulty: AiDifficulty } | null {
  if (!raw || typeof raw !== 'object') return null;
  const candidate = raw as Record<string, unknown>;
  if (
    typeof candidate.roomId !== 'string' ||
    typeof candidate.difficulty !== 'string' ||
    !VALID_AI_DIFFICULTIES.has(candidate.difficulty as AiDifficulty)
  ) {
    return null;
  }
  const roomId = candidate.roomId.trim();
  if (!roomId) return null;

  return {
    roomId,
    difficulty: candidate.difficulty as AiDifficulty,
  };
}

export function emitDisconnectOutcome(
  io: TypedSocketServer,
  outcome: DisconnectOutcome,
  departingSocket?: TypedSocket
): void {
  if (!outcome.roomId) return;

  if (departingSocket) {
    void departingSocket.leave(outcome.roomId);
  }

  if (outcome.type === 'room_closed' && outcome.closedPayload) {
    if (outcome.notifySocketId) {
      io.to(outcome.notifySocketId).emit('room:closed', outcome.closedPayload);
    }
    io.in(outcome.roomId).socketsLeave(outcome.roomId);
  } else if (
    outcome.type === 'guest_left' &&
    outcome.notifySocketId &&
    outcome.presencePayload
  ) {
    io.to(outcome.notifySocketId).emit(
      'room:guest_left',
      outcome.presencePayload
    );
  } else if (
    outcome.type === 'opponent_reconnecting' &&
    outcome.notifySocketId &&
    outcome.reconnectingNotice
  ) {
    io.to(outcome.notifySocketId).emit('room:opponent_reconnecting', {
      notice: outcome.reconnectingNotice,
    });
  }
}

export function registerSocketHandlers(
  io: TypedSocketServer,
  roomManager: RoomManager
): void {
  io.on('connection', (socket) => {
    socket.on('room:create', (ack) => {
      const { response, previousDisconnect } = roomManager.createRoom(
        socket.id
      );

      if (previousDisconnect) {
        emitDisconnectOutcome(io, previousDisconnect, socket);
      }

      if (response.ok) {
        void socket.join(response.roomId);
      }

      if (typeof ack === 'function') {
        ack(response);
      }
    });

    socket.on('room:join', (payload, ack) => {
      const roomId =
        payload && typeof payload.roomId === 'string' ? payload.roomId : '';
      const { response, previousDisconnect, hostNotification } =
        roomManager.joinRoom(socket.id, roomId);

      if (previousDisconnect) {
        emitDisconnectOutcome(io, previousDisconnect, socket);
      }

      if (response.ok) {
        void socket.join(response.roomId);
        if (hostNotification) {
          io.to(hostNotification.hostSocketId).emit(
            'room:guest_joined',
            hostNotification.payload
          );
        }
      }

      if (typeof ack === 'function') {
        ack(response);
      }
    });

    socket.on('room:reconnect', (payload, ack) => {
      const roomId =
        payload && typeof payload.roomId === 'string' ? payload.roomId : '';
      const token =
        payload && typeof payload.token === 'string' ? payload.token : '';

      const outcome = roomManager.reconnectRoom(socket.id, roomId, token);

      if (outcome.response.ok) {
        if (outcome.replacedSocketId) {
          const oldSocket = io.sockets.sockets.get(outcome.replacedSocketId);
          if (oldSocket) {
            void oldSocket.leave(outcome.response.roomId);
            oldSocket.disconnect(true);
          }
        }

        void socket.join(outcome.response.roomId);

        if (outcome.opponentNotification) {
          io.to(outcome.opponentNotification.socketId).emit(
            'room:opponent_reconnected',
            { notice: outcome.opponentNotification.notice }
          );
        }

        if (outcome.aiThinking) {
          socket.emit('room:ai_thinking', { thinking: true });
        }
      }

      if (typeof ack === 'function') {
        ack(outcome.response);
      }
    });

    socket.on('room:leave', (payload, ack) => {
      const roomId =
        payload && typeof payload.roomId === 'string' ? payload.roomId : '';
      const outcome = roomManager.leaveRoom(socket.id, roomId);

      if (outcome.response.ok && outcome.roomId) {
        void socket.leave(outcome.roomId);
        if (outcome.hostNotification) {
          io.to(outcome.hostNotification.hostSocketId).emit(
            'room:guest_left',
            outcome.hostNotification.payload
          );
        }
      }

      if (typeof ack === 'function') {
        ack(outcome.response);
      }
    });

    socket.on('room:invite_ai', (rawPayload, ack) => {
      const parsed = parseInviteAiPayload(rawPayload);
      if (!parsed) {
        if (typeof ack === 'function') {
          ack({
            ok: false,
            code: 'INVALID_PAYLOAD',
            message: 'Solicitud de agente IA inválida.',
          });
        }
        return;
      }

      const outcome = roomManager.inviteAi(
        socket.id,
        parsed.roomId,
        parsed.difficulty
      );

      if (typeof ack === 'function') {
        ack(outcome.response);
      }

      if (outcome.response.ok && outcome.shouldTriggerAiTurn) {
        void roomManager.triggerAiTurn(parsed.roomId);
      }
    });

    socket.on('game:move', (rawPayload, ack) => {
      const payload = parseMovePayload(rawPayload);
      if (!payload) {
        if (typeof ack === 'function') {
          ack({ ok: false, code: 'INVALID_PAYLOAD' });
        }
        return;
      }

      const outcome = roomManager.makeMove(socket.id, payload);

      if (outcome.response.ok && outcome.state) {
        io.to(payload.roomId).emit('game:state', outcome.state);
      }

      if (typeof ack === 'function') {
        ack(outcome.response);
      }

      if (outcome.response.ok && outcome.shouldTriggerAiTurn) {
        void roomManager.triggerAiTurn(payload.roomId);
      }
    });

    socket.on('game:end', (payload) => {
      const roomId =
        payload && typeof payload.roomId === 'string' ? payload.roomId : '';
      const outcome = roomManager.endGame(socket.id, roomId);

      if (outcome.ok && outcome.roomId && outcome.closedPayload) {
        io.to(outcome.roomId).emit('room:closed', outcome.closedPayload);
        io.in(outcome.roomId).socketsLeave(outcome.roomId);
      }
    });

    socket.on('disconnect', (reason) => {
      const immediate = reason === 'client namespace disconnect';
      const outcome = roomManager.handleDisconnect(socket.id, { immediate });
      emitDisconnectOutcome(io, outcome);
    });
  });
}
