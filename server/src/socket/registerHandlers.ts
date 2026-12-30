import type { Server, Socket } from 'socket.io';
import type {
  AiDifficulty,
  ClientToServerEvents,
  CriticalMomentInput,
  GameAnalyzePayload,
  GameMode,
  GameMovePayload,
  MistakeSeverity,
  OpponentType,
  PieceColor,
  PromotionPiece,
  RoomCreatePayload,
  ServerToClientEvents,
} from '../types/socket.js';
import type { DisconnectOutcome, RoomManager } from '../rooms/roomManager.js';
import type { SudokuRoomManager } from '../rooms/sudokuRoomManager.js';
import {
  emitSudokuDisconnectOutcome,
  registerSudokuSocketHandlers,
} from './registerSudokuHandlers.js';

export type TypedSocketServer = Server<
  ClientToServerEvents,
  ServerToClientEvents
>;

type TypedSocket = Socket<ClientToServerEvents, ServerToClientEvents>;

const VALID_PROMOTIONS = new Set<PromotionPiece>(['q', 'r', 'b', 'n']);
const VALID_AI_DIFFICULTIES = new Set<AiDifficulty>(['easy', 'medium', 'hard']);
const VALID_OPPONENT_TYPES = new Set<OpponentType>(['human', 'ai']);
const VALID_GAME_MODES = new Set<GameMode>(['normal', 'short_challenge']);
const VALID_SEVERITIES = new Set<MistakeSeverity>([
  'inaccuracy',
  'mistake',
  'blunder',
]);
const SQUARE_PATTERN = /^[a-h][1-8]$/;

function parseCreateRoomPayload(
  raw: unknown
): { valid: true; payload?: RoomCreatePayload } | { valid: false } {
  if (raw === undefined || raw === null) {
    return { valid: true, payload: undefined };
  }
  if (typeof raw !== 'object') {
    return { valid: false };
  }

  const candidate = raw as Record<string, unknown>;
  const payload: RoomCreatePayload = {};

  if (candidate.opponentType !== undefined) {
    if (
      typeof candidate.opponentType !== 'string' ||
      !VALID_OPPONENT_TYPES.has(candidate.opponentType as OpponentType)
    ) {
      return { valid: false };
    }
    payload.opponentType = candidate.opponentType as OpponentType;
  }

  if (candidate.aiDifficulty !== undefined) {
    if (
      typeof candidate.aiDifficulty !== 'string' ||
      !VALID_AI_DIFFICULTIES.has(candidate.aiDifficulty as AiDifficulty)
    ) {
      return { valid: false };
    }
    payload.aiDifficulty = candidate.aiDifficulty as AiDifficulty;
  }

  if (candidate.gameMode !== undefined) {
    if (
      typeof candidate.gameMode !== 'string' ||
      !VALID_GAME_MODES.has(candidate.gameMode as GameMode)
    ) {
      return { valid: false };
    }
    payload.gameMode = candidate.gameMode as GameMode;
  }

  if (candidate.positionId !== undefined) {
    if (
      typeof candidate.positionId !== 'string' ||
      !candidate.positionId.trim() ||
      candidate.positionId.length > 64
    ) {
      return { valid: false };
    }
    payload.positionId = candidate.positionId.trim();
  }

  if (candidate.initialFen !== undefined) {
    if (
      typeof candidate.initialFen !== 'string' ||
      !candidate.initialFen.trim() ||
      candidate.initialFen.length > 128
    ) {
      return { valid: false };
    }
    payload.initialFen = candidate.initialFen.trim();
  }

  return { valid: true, payload };
}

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

function parseAnalyzePayload(raw: unknown): GameAnalyzePayload | null {
  if (!raw || typeof raw !== 'object') return null;
  const candidate = raw as Record<string, unknown>;
  if (
    typeof candidate.roomId !== 'string' ||
    !Array.isArray(candidate.criticalMoments)
  ) {
    return null;
  }

  const roomId = candidate.roomId.trim();
  if (!roomId || candidate.criticalMoments.length > 6) {
    return null;
  }

  const criticalMoments: CriticalMomentInput[] = [];
  for (const item of candidate.criticalMoments) {
    if (!item || typeof item !== 'object') return null;
    const m = item as Record<string, unknown>;
    if (
      typeof m.moveNumber !== 'number' ||
      !Number.isFinite(m.moveNumber) ||
      typeof m.ply !== 'number' ||
      !Number.isFinite(m.ply) ||
      (m.color !== 'w' && m.color !== 'b') ||
      typeof m.playedMove !== 'string' ||
      typeof m.pieceName !== 'string' ||
      typeof m.from !== 'string' ||
      typeof m.to !== 'string' ||
      !SQUARE_PATTERN.test(m.from) ||
      !SQUARE_PATTERN.test(m.to) ||
      typeof m.bestMove !== 'string' ||
      typeof m.bestPieceName !== 'string' ||
      typeof m.bestFrom !== 'string' ||
      typeof m.bestTo !== 'string' ||
      !SQUARE_PATTERN.test(m.bestFrom) ||
      !SQUARE_PATTERN.test(m.bestTo) ||
      typeof m.cpLoss !== 'number' ||
      !Number.isFinite(m.cpLoss) ||
      typeof m.severity !== 'string' ||
      !VALID_SEVERITIES.has(m.severity as MistakeSeverity) ||
      typeof m.evalBefore !== 'string' ||
      typeof m.evalAfter !== 'string'
    ) {
      return null;
    }

    criticalMoments.push({
      moveNumber: Math.max(1, Math.round(m.moveNumber)),
      ply: Math.max(1, Math.round(m.ply)),
      color: m.color as PieceColor,
      playedMove: m.playedMove.trim().slice(0, 16),
      pieceName: m.pieceName.trim().slice(0, 16),
      from: m.from,
      to: m.to,
      bestMove: m.bestMove.trim().slice(0, 16),
      bestPieceName: m.bestPieceName.trim().slice(0, 16),
      bestFrom: m.bestFrom,
      bestTo: m.bestTo,
      cpLoss: Math.max(0, Math.min(20000, Math.round(m.cpLoss))),
      severity: m.severity as MistakeSeverity,
      evalBefore: m.evalBefore.trim().slice(0, 16),
      evalAfter: m.evalAfter.trim().slice(0, 16),
    });
  }

  return { roomId, criticalMoments };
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
  roomManager: RoomManager,
  sudokuRoomManager: SudokuRoomManager
): void {
  io.on('connection', (socket) => {
    registerSudokuSocketHandlers(io, socket, sudokuRoomManager);
    socket.on('room:create', (rawPayloadOrAck, maybeAck) => {
      const ack =
        typeof rawPayloadOrAck === 'function' ? rawPayloadOrAck : maybeAck;
      const rawPayload =
        typeof rawPayloadOrAck === 'function' ? undefined : rawPayloadOrAck;

      const parsed = parseCreateRoomPayload(rawPayload);
      if (!parsed.valid) {
        if (typeof ack === 'function') {
          ack({
            ok: false,
            code: 'INVALID_PAYLOAD',
            message: 'Configuración de partida inválida.',
          });
        }
        return;
      }

      const { response, previousDisconnect } = roomManager.createRoom(
        socket.id,
        parsed.payload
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
    });

    socket.on('game:ai_move', (rawPayload, ack) => {
      const payload = parseMovePayload(rawPayload);
      if (!payload) {
        if (typeof ack === 'function') {
          ack({ ok: false, code: 'INVALID_PAYLOAD' });
        }
        return;
      }

      const outcome = roomManager.makeAiMove(socket.id, payload);

      if (outcome.response.ok && outcome.state) {
        io.to(payload.roomId).emit('game:state', outcome.state);
      }

      if (typeof ack === 'function') {
        ack(outcome.response);
      }
    });

    socket.on('game:analyze', (rawPayload, ack) => {
      const parsed = parseAnalyzePayload(rawPayload);
      if (!parsed) {
        if (typeof ack === 'function') {
          ack({
            ok: false,
            code: 'INVALID_PAYLOAD',
            message: 'Datos de análisis inválidos.',
          });
        }
        return;
      }

      const playerColor = roomManager.getSocketColorInRoom(
        socket.id,
        parsed.roomId
      );
      const filteredMoments = playerColor
        ? parsed.criticalMoments.filter(
            (moment) => moment.color === playerColor
          )
        : parsed.criticalMoments;

      void roomManager
        .analyzeGame(socket.id, parsed.roomId, filteredMoments)
        .then((response) => {
          if (typeof ack === 'function') {
            ack(response);
          }
        });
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

      const sudokuOutcome = sudokuRoomManager.handleDisconnect(socket.id, {
        immediate,
      });
      emitSudokuDisconnectOutcome(io, sudokuOutcome);
    });
  });
}
