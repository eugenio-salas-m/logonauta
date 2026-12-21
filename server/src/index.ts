import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import cors from 'cors';
import express from 'express';
import { Server } from 'socket.io';
import { config } from './config.js';
import { RoomManager } from './rooms/roomManager.js';
import { registerSocketHandlers } from './socket/registerHandlers.js';
import type {
  ClientToServerEvents,
  ServerToClientEvents,
} from './types/socket.js';
import { logger } from './utils/logger.js';

const app = express();
app.disable('x-powered-by');

if (config.nodeEnv !== 'production') {
  app.use(cors({ origin: config.clientOrigin }));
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

const roomManager = new RoomManager({
  inactivityWarningMs: config.inactivityWarningMs,
  inactivityCloseGraceMs: config.inactivityCloseGraceMs,
  callbacks: {
    onInactivityWarning: (roomId, payload) => {
      io.to(roomId).emit('room:inactivity_warning', payload);
    },
    onRoomClosed: (roomId, payload) => {
      io.to(roomId).emit('room:closed', payload);
      io.in(roomId).socketsLeave(roomId);
    },
  },
});

registerSocketHandlers(io, roomManager);

app.get('/health', (_req, res) => {
  res.status(200).json({
    status: 'ok',
    activeRooms: roomManager.getActiveRoomCount(),
  });
});

if (fs.existsSync(config.clientDistPath)) {
  app.use(
    express.static(config.clientDistPath, {
      index: false,
      maxAge: '1h',
    })
  );

  const indexHtmlPath = path.join(config.clientDistPath, 'index.html');
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/socket.io')) {
      next();
      return;
    }
    res.sendFile(indexHtmlPath);
  });
}

httpServer.listen(config.port, () => {
  logger.info('SERVER_STARTED', 'Servidor Logonauta iniciado', {
    port: config.port,
    nodeEnv: config.nodeEnv,
    inactivityWarningMs: config.inactivityWarningMs,
    inactivityCloseGraceMs: config.inactivityCloseGraceMs,
    servingStaticClient: fs.existsSync(config.clientDistPath),
  });
});

function shutdown(signal: string): void {
  logger.info('SERVER_SHUTDOWN', `Recibida señal ${signal}, cerrando servidor`, {
    activeRooms: roomManager.getActiveRoomCount(),
  });
  roomManager.destroyAllRooms();
  io.close(() => {
    httpServer.close(() => {
      process.exit(0);
    });
  });
  setTimeout(() => process.exit(0), 5000).unref();
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
