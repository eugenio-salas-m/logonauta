import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import express, {
  type NextFunction,
  type Request,
  type Response,
} from 'express';
import { Server } from 'socket.io';
import { GeminiGameAnalyzer } from './ai/geminiAnalyzer.js';
import { config } from './config.js';
import { RoomManager } from './rooms/roomManager.js';
import {
  SudokuRoomManager,
  sudokuSocketChannel,
} from './rooms/sudokuRoomManager.js';
import {
  emitDisconnectOutcome,
  registerSocketHandlers,
} from './socket/registerHandlers.js';
import { emitSudokuDisconnectOutcome } from './socket/registerSudokuHandlers.js';
import type {
  ClientToServerEvents,
  ServerToClientEvents,
} from './types/socket.js';
import { logger } from './utils/logger.js';

const NO_CACHE_HEADER = 'no-cache, no-store, must-revalidate';
const IMMUTABLE_CACHE_HEADER = 'public, max-age=31536000, immutable';
const STATIC_ASSET_CACHE_HEADER = 'public, max-age=86400';

const NO_CACHE_FILES = new Set([
  'index.html',
  'sw.js',
  'registerSW.js',
  'manifest.webmanifest',
]);

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);

if (config.nodeEnv !== 'production') {
  app.use((req, res, next) => {
    res.setHeader('Access-Control-Allow-Origin', config.clientOrigin);
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    if (req.method === 'OPTIONS') {
      res.sendStatus(204);
      return;
    }
    next();
  });
}

const httpServer = http.createServer(app);

const io = new Server<ClientToServerEvents, ServerToClientEvents>(httpServer, {
  cors:
    config.nodeEnv !== 'production'
      ? { origin: config.clientOrigin, methods: ['GET', 'POST'] }
      : undefined,
  pingInterval: 25000,
  pingTimeout: 20000,
});

const analyzer = new GeminiGameAnalyzer({
  apiKey: config.geminiApiKey,
  model: config.geminiModel,
  timeoutMs: config.geminiTimeoutMs,
  baseUrl: config.geminiBaseUrl,
});

let sudokuRoomManager: SudokuRoomManager;

const roomManager = new RoomManager({
  inactivityWarningMs: config.inactivityWarningMs,
  inactivityCloseGraceMs: config.inactivityCloseGraceMs,
  reconnectGraceMs: config.reconnectGraceMs,
  maxActiveRooms: config.maxActiveRooms,
  maxConcurrentAnalyses: config.maxConcurrentAnalyses,
  getExternalActiveRoomCount: () => sudokuRoomManager?.getActiveRoomCount() ?? 0,
  analyzer,
  callbacks: {
    onInactivityWarning: (roomId, payload) => {
      io.to(roomId).emit('room:inactivity_warning', payload);
    },
    onRoomClosed: (roomId, payload) => {
      io.to(roomId).emit('room:closed', payload);
      io.in(roomId).socketsLeave(roomId);
    },
    onGuestLeft: (_roomId, hostSocketId, payload) => {
      if (hostSocketId) {
        io.to(hostSocketId).emit('room:guest_left', payload);
      }
    },
  },
});

sudokuRoomManager = new SudokuRoomManager({
  inactivityWarningMs: config.inactivityWarningMs,
  inactivityCloseGraceMs: config.inactivityCloseGraceMs,
  reconnectGraceMs: config.reconnectGraceMs,
  maxActiveRooms: config.maxActiveRooms,
  getExternalActiveRoomCount: () => roomManager.getActiveRoomCount(),
  callbacks: {
    onInactivityWarning: (roomId, payload) => {
      io.to(sudokuSocketChannel(roomId)).emit(
        'sudoku:inactivity_warning',
        payload
      );
    },
    onRoomClosed: (roomId, payload) => {
      const channel = sudokuSocketChannel(roomId);
      io.to(channel).emit('sudoku:closed', payload);
      io.in(channel).socketsLeave(channel);
    },
    onOpponentLeft: (_roomId, hostSocketId, payload) => {
      if (hostSocketId) {
        io.to(hostSocketId).emit('sudoku:opponent_left', payload);
      }
    },
  },
});

registerSocketHandlers(io, roomManager, sudokuRoomManager);

app.get('/health', (_req, res) => {
  res.setHeader('Cache-Control', NO_CACHE_HEADER);
  res.status(200).json({
    status: 'ok',
    activeRooms:
      roomManager.getActiveRoomCount() + sudokuRoomManager.getActiveRoomCount(),
  });
});

app.post(
  '/api/rooms/beacon-exit',
  express.json({ type: ['application/json', 'text/plain'], limit: '1kb' }),
  (req, res) => {
    const body = req.body as Record<string, unknown> | undefined;
    const roomId = typeof body?.roomId === 'string' ? body.roomId : '';
    const token = typeof body?.token === 'string' ? body.token : '';

    const outcome = roomManager.handleBeaconExit(roomId, token);
    if (outcome.type !== 'none') {
      emitDisconnectOutcome(io, outcome);
    } else {
      const sudokuOutcome = sudokuRoomManager.handleBeaconExit(roomId, token);
      emitSudokuDisconnectOutcome(io, sudokuOutcome);
    }
    res.sendStatus(204);
  }
);

if (fs.existsSync(config.clientDistPath)) {
  app.use(
    express.static(config.clientDistPath, {
      index: false,
      setHeaders: (res, filePath) => {
        const relativePath = path
          .relative(config.clientDistPath, filePath)
          .replace(/\\/g, '/');
        const fileName = path.basename(filePath);

        if (fileName.endsWith('.wasm')) {
          res.setHeader('Content-Type', 'application/wasm');
        } else if (fileName.endsWith('.mp3')) {
          res.setHeader('Content-Type', 'audio/mpeg');
        }

        if (NO_CACHE_FILES.has(fileName)) {
          res.setHeader('Cache-Control', NO_CACHE_HEADER);
        } else if (
          relativePath.startsWith('assets/') ||
          relativePath.startsWith('stockfish/')
        ) {
          res.setHeader('Cache-Control', IMMUTABLE_CACHE_HEADER);
        } else if (relativePath.startsWith('audio/')) {
          res.setHeader('Cache-Control', STATIC_ASSET_CACHE_HEADER);
        } else {
          res.setHeader('Cache-Control', STATIC_ASSET_CACHE_HEADER);
        }
      },
    })
  );

  const indexHtmlPath = path.join(config.clientDistPath, 'index.html');
  app.get('*', (req, res, next) => {
    if (
      req.path.startsWith('/socket.io') ||
      req.path.startsWith('/api/') ||
      req.path === '/health'
    ) {
      next();
      return;
    }
    if (req.path.startsWith('/audio/')) {
      res.setHeader('Cache-Control', NO_CACHE_HEADER);
      res.sendStatus(404);
      return;
    }
    res.setHeader('Cache-Control', NO_CACHE_HEADER);
    res.sendFile(indexHtmlPath);
  });
}

app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
  logger.error('HTTP_ERROR', 'Error procesando solicitud HTTP', {
    errorName: err.name,
    errorMessage: err.message,
  });
  if (!res.headersSent) {
    res.status(500).json({ error: 'Internal Server Error' });
  }
});

httpServer.listen(config.port, config.host, () => {
  logger.info('SERVER_STARTED', 'Servidor Logonauta iniciado', {
    host: config.host,
    port: config.port,
    nodeEnv: config.nodeEnv,
    inactivityWarningMs: config.inactivityWarningMs,
    inactivityCloseGraceMs: config.inactivityCloseGraceMs,
    reconnectGraceMs: config.reconnectGraceMs,
    maxActiveRooms: config.maxActiveRooms,
    maxConcurrentAnalyses: config.maxConcurrentAnalyses,
    geminiAnalyzerEnabled: analyzer.isConfigured(),
    geminiModel: config.geminiModel,
    geminiTimeoutMs: config.geminiTimeoutMs,
    servingStaticClient: fs.existsSync(config.clientDistPath),
  });
});

let isShuttingDown = false;

function shutdown(signal: string): void {
  if (isShuttingDown) return;
  isShuttingDown = true;

  const activeRoomIds = roomManager.getActiveRoomIds();
  const activeSudokuRoomIds = sudokuRoomManager.getActiveRoomIds();
  logger.info('SERVER_SHUTDOWN', `Recibida señal ${signal}, cerrando servidor`, {
    activeRooms: activeRoomIds.length + activeSudokuRoomIds.length,
    activeChessRooms: activeRoomIds.length,
    activeSudokuRooms: activeSudokuRoomIds.length,
  });

  for (const roomId of activeRoomIds) {
    io.to(roomId).emit('room:closed', {
      reason: 'SERVER_SHUTDOWN',
      notice: 'El servidor se está reiniciando. La partida ha finalizado.',
    });
  }

  for (const roomId of activeSudokuRoomIds) {
    io.to(sudokuSocketChannel(roomId)).emit('sudoku:closed', {
      reason: 'SERVER_SHUTDOWN',
      notice: 'El servidor se está reiniciando. El duelo ha finalizado.',
    });
  }

  roomManager.destroyAllRooms();
  sudokuRoomManager.destroyAllRooms();

  const forcedExitTimer = setTimeout(() => process.exit(0), 5000);
  forcedExitTimer.unref();

  // Breve pausa para vaciar frames `room:closed` antes de cerrar sockets
  setTimeout(() => {
    io.disconnectSockets(true);
    io.close(() => {
      clearTimeout(forcedExitTimer);
      process.exit(0);
    });
    httpServer.closeIdleConnections();
  }, 100);
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

process.on('uncaughtException', (error) => {
  logger.error('UNCAUGHT_EXCEPTION', 'Excepción no controlada en el proceso', {
    errorName: error.name,
    errorMessage: error.message,
  });
  shutdown('uncaughtException');
});

process.on('unhandledRejection', (reason) => {
  logger.error('UNHANDLED_REJECTION', 'Promesa rechazada sin manejar', {
    reason: reason instanceof Error ? reason.message : String(reason),
  });
});
