import type { Server } from 'socket.io';
import type {
  ClientToServerEvents,
  ServerToClientEvents,
} from '../types/socket.js';
import type { RoomManager } from '../rooms/roomManager.js';

export type TypedSocketServer = Server<
  ClientToServerEvents,
  ServerToClientEvents
>;

export function registerSocketHandlers(
  io: TypedSocketServer,
  roomManager: RoomManager
): void {
  io.on('connection', (socket) => {
    socket.on('room:create', (ack) => {
      const { response, previousDisconnect } = roomManager.createRoom(
        socket.id
      );

      if (previousDisconnect?.roomId) {
        void socket.leave(previousDisconnect.roomId);
        if (
          previousDisconnect.type === 'room_closed' &&
          previousDisconnect.notifySocketId &&
          previousDisconnect.closedPayload
        ) {
          io.to(previousDisconnect.notifySocketId).emit(
            'room:closed',
            previousDisconnect.closedPayload
          );
          io.in(previousDisconnect.roomId).socketsLeave(
            previousDisconnect.roomId
          );
        } else if (
          previousDisconnect.type === 'guest_left' &&
          previousDisconnect.notifySocketId &&
          previousDisconnect.presencePayload
        ) {
          io.to(previousDisconnect.notifySocketId).emit(
            'room:guest_left',
            previousDisconnect.presencePayload
          );
        }
      }

      if (response.ok) {
        void socket.join(response.roomId);
      }

      if (typeof ack === 'function') {
        ack(response);
      }
    });

    socket.on('room:join', (payload, ack) => {
      const roomId = payload?.roomId ?? '';
      const { response, hostNotification } = roomManager.joinRoom(
        socket.id,
        roomId
      );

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

    socket.on('game:move', (payload, ack) => {
      const outcome = roomManager.makeMove(socket.id, payload);

      if (outcome.response.ok && outcome.state) {
        io.to(payload.roomId).emit('game:state', outcome.state);
      }

      if (typeof ack === 'function') {
        ack(outcome.response);
      }
    });

    socket.on('game:end', (payload) => {
      const roomId = payload?.roomId ?? '';
      const outcome = roomManager.endGame(socket.id, roomId);

      if (outcome.ok && outcome.roomId && outcome.closedPayload) {
        io.to(outcome.roomId).emit('room:closed', outcome.closedPayload);
        io.in(outcome.roomId).socketsLeave(outcome.roomId);
      }
    });

    socket.on('disconnect', () => {
      const outcome = roomManager.handleDisconnect(socket.id);

      if (
        outcome.type === 'room_closed' &&
        outcome.roomId &&
        outcome.closedPayload
      ) {
        if (outcome.notifySocketId) {
          io.to(outcome.notifySocketId).emit(
            'room:closed',
            outcome.closedPayload
          );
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
      }
    });
  });
}
