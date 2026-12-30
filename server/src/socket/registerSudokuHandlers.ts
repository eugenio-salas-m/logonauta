import type { Socket } from 'socket.io';
import {
  sudokuSocketChannel,
  type SudokuDisconnectOutcome,
  type SudokuRoomManager,
} from '../rooms/sudokuRoomManager.js';
import type {
  ClientToServerEvents,
  ServerToClientEvents,
  SudokuDifficulty,
} from '../types/socket.js';
import type { TypedSocketServer } from './registerHandlers.js';

type TypedSocket = Socket<ClientToServerEvents, ServerToClientEvents>;

const VALID_DIFFICULTIES = new Set<SudokuDifficulty>([
  'easy',
  'medium',
  'hard',
]);

function parseCreatePayload(raw: unknown): { difficulty: SudokuDifficulty } | null {
  if (!raw || typeof raw !== 'object') return null;
  const candidate = raw as Record<string, unknown>;
  if (
    typeof candidate.difficulty !== 'string' ||
    !VALID_DIFFICULTIES.has(candidate.difficulty as SudokuDifficulty)
  ) {
    return null;
  }
  return { difficulty: candidate.difficulty as SudokuDifficulty };
}

function parseProgressPayload(
  raw: unknown
): { roomId: string; filledCount: number } | null {
  if (!raw || typeof raw !== 'object') return null;
  const candidate = raw as Record<string, unknown>;
  if (
    typeof candidate.roomId !== 'string' ||
    !candidate.roomId.trim() ||
    typeof candidate.filledCount !== 'number' ||
    !Number.isFinite(candidate.filledCount)
  ) {
    return null;
  }
  return {
    roomId: candidate.roomId.trim(),
    filledCount: candidate.filledCount,
  };
}

function parseSubmitPayload(
  raw: unknown
): { roomId: string; grid: number[] } | null {
  if (!raw || typeof raw !== 'object') return null;
  const candidate = raw as Record<string, unknown>;
  if (
    typeof candidate.roomId !== 'string' ||
    !candidate.roomId.trim() ||
    !Array.isArray(candidate.grid) ||
    candidate.grid.length !== 81
  ) {
    return null;
  }

  const grid: number[] = [];
  for (const cell of candidate.grid) {
    if (
      typeof cell !== 'number' ||
      !Number.isInteger(cell) ||
      cell < 1 ||
      cell > 9
    ) {
      return null;
    }
    grid.push(cell);
  }

  return {
    roomId: candidate.roomId.trim(),
    grid,
  };
}

export function emitSudokuDisconnectOutcome(
  io: TypedSocketServer,
  outcome: SudokuDisconnectOutcome,
  departingSocket?: TypedSocket
): void {
  if (!outcome.roomId) return;

  const channel = sudokuSocketChannel(outcome.roomId);
  if (departingSocket) {
    void departingSocket.leave(channel);
  }

  if (outcome.type === 'room_closed' && outcome.closedPayload) {
    if (outcome.notifySocketId) {
      io.to(outcome.notifySocketId).emit('sudoku:closed', outcome.closedPayload);
    }
    io.in(channel).socketsLeave(channel);
  } else if (
    outcome.type === 'opponent_left' &&
    outcome.notifySocketId &&
    outcome.presencePayload
  ) {
    io.to(outcome.notifySocketId).emit(
      'sudoku:opponent_left',
      outcome.presencePayload
    );
  } else if (
    outcome.type === 'opponent_reconnecting' &&
    outcome.notifySocketId &&
    outcome.reconnectingNotice
  ) {
    io.to(outcome.notifySocketId).emit('sudoku:opponent_reconnecting', {
      notice: outcome.reconnectingNotice,
    });
  }
}

export function registerSudokuSocketHandlers(
  io: TypedSocketServer,
  socket: TypedSocket,
  sudokuRoomManager: SudokuRoomManager
): void {
  socket.on('sudoku:create', (rawPayload, ack) => {
    const parsed = parseCreatePayload(rawPayload);
    if (!parsed) {
      if (typeof ack === 'function') {
        ack({
          ok: false,
          code: 'INVALID_PAYLOAD',
          message: 'Dificultad de Sudoku inválida.',
        });
      }
      return;
    }

    const { response, previousDisconnect } = sudokuRoomManager.createRoom(
      socket.id,
      parsed.difficulty
    );

    if (previousDisconnect) {
      emitSudokuDisconnectOutcome(io, previousDisconnect, socket);
    }

    if (response.ok) {
      void socket.join(sudokuSocketChannel(response.roomId));
    }

    if (typeof ack === 'function') {
      ack(response);
    }
  });

  socket.on('sudoku:join', (payload, ack) => {
    const roomId =
      payload && typeof payload.roomId === 'string' ? payload.roomId : '';
    const outcome = sudokuRoomManager.joinRoom(socket.id, roomId);

    if (outcome.previousDisconnect) {
      emitSudokuDisconnectOutcome(io, outcome.previousDisconnect, socket);
    }

    if (outcome.response.ok) {
      const channel = sudokuSocketChannel(outcome.response.roomId);
      void socket.join(channel);

      if (typeof ack === 'function') {
        ack(outcome.response);
      }

      if (outcome.startPayload) {
        io.to(channel).emit('sudoku:start', outcome.startPayload);
      }
      return;
    }

    if (typeof ack === 'function') {
      ack(outcome.response);
    }
  });

  socket.on('sudoku:reconnect', (payload, ack) => {
    const roomId =
      payload && typeof payload.roomId === 'string' ? payload.roomId : '';
    const token =
      payload && typeof payload.token === 'string' ? payload.token : '';

    const outcome = sudokuRoomManager.reconnectRoom(socket.id, roomId, token);

    if (outcome.response.ok) {
      const channel = sudokuSocketChannel(outcome.response.roomId);
      if (outcome.replacedSocketId) {
        const oldSocket = io.sockets.sockets.get(outcome.replacedSocketId);
        if (oldSocket) {
          void oldSocket.leave(channel);
          oldSocket.disconnect(true);
        }
      }

      void socket.join(channel);

      if (outcome.opponentNotification) {
        io.to(outcome.opponentNotification.socketId).emit(
          'sudoku:opponent_reconnected',
          { notice: outcome.opponentNotification.notice }
        );
      }
    }

    if (typeof ack === 'function') {
      ack(outcome.response);
    }
  });

  socket.on('sudoku:progress', (rawPayload) => {
    const parsed = parseProgressPayload(rawPayload);
    if (!parsed) return;

    const outcome = sudokuRoomManager.reportProgress(
      socket.id,
      parsed.roomId,
      parsed.filledCount
    );

    if (
      outcome.notifySocketId &&
      typeof outcome.filledCount === 'number'
    ) {
      io.to(outcome.notifySocketId).emit('sudoku:opponent_progress', {
        filledCount: outcome.filledCount,
      });
    }
  });

  socket.on('sudoku:submit', (rawPayload, ack) => {
    const parsed = parseSubmitPayload(rawPayload);
    if (!parsed) {
      if (typeof ack === 'function') {
        ack({
          ok: false,
          code: 'INVALID_PAYLOAD',
          message: 'El tablero debe tener las 81 casillas completas (1 a 9).',
        });
      }
      return;
    }

    const outcome = sudokuRoomManager.submitSolution(
      socket.id,
      parsed.roomId,
      parsed.grid
    );

    if (typeof ack === 'function') {
      ack(outcome.response);
    }

    if (outcome.rivalProgressNotification) {
      io.to(outcome.rivalProgressNotification.socketId).emit(
        'sudoku:opponent_progress',
        { filledCount: outcome.rivalProgressNotification.filledCount }
      );
    }

    if (outcome.roomId && outcome.finishedPayload) {
      io.to(sudokuSocketChannel(outcome.roomId)).emit(
        'sudoku:finished',
        outcome.finishedPayload
      );
    }
  });

  socket.on('sudoku:rematch_request', (payload, ack) => {
    const roomId =
      payload && typeof payload.roomId === 'string' ? payload.roomId.trim() : '';
    if (!roomId) {
      if (typeof ack === 'function') {
        ack({
          ok: false,
          code: 'INVALID_PAYLOAD',
          message: 'Sala inválida.',
        });
      }
      return;
    }

    const outcome = sudokuRoomManager.requestRematch(socket.id, roomId);

    if (typeof ack === 'function') {
      ack(outcome.response);
    }

    if (outcome.offeredNotification) {
      io.to(outcome.offeredNotification.socketId).emit(
        'sudoku:rematch_offered',
        { notice: outcome.offeredNotification.notice }
      );
    }

    if (outcome.roomId && outcome.startPayload) {
      io.to(sudokuSocketChannel(outcome.roomId)).emit(
        'sudoku:start',
        outcome.startPayload
      );
    }
  });

  socket.on('sudoku:leave', (payload, ack) => {
    const roomId =
      payload && typeof payload.roomId === 'string' ? payload.roomId.trim() : '';
    const outcome = sudokuRoomManager.leaveRoom(socket.id, roomId);

    if (outcome.response.ok && outcome.roomId) {
      void socket.leave(sudokuSocketChannel(outcome.roomId));
      if (outcome.hostNotification) {
        io.to(outcome.hostNotification.hostSocketId).emit(
          'sudoku:opponent_left',
          outcome.hostNotification.payload
        );
      }
    }

    if (typeof ack === 'function') {
      ack(outcome.response);
    }
  });

  socket.on('sudoku:end', (payload) => {
    const roomId =
      payload && typeof payload.roomId === 'string' ? payload.roomId.trim() : '';
    const outcome = sudokuRoomManager.endGame(socket.id, roomId);

    if (outcome.ok && outcome.roomId && outcome.closedPayload) {
      const channel = sudokuSocketChannel(outcome.roomId);
      io.to(channel).emit('sudoku:closed', outcome.closedPayload);
      io.in(channel).socketsLeave(channel);
    }
  });
}
