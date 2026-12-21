import { io, type Socket } from 'socket.io-client';
import type {
  ClientToServerEvents,
  ServerToClientEvents,
} from '../types/socket';

export type TypedClientSocket = Socket<
  ServerToClientEvents,
  ClientToServerEvents
>;

export function createClientSocket(): TypedClientSocket {
  const url = import.meta.env.VITE_SOCKET_URL || undefined;
  return io(url, {
    autoConnect: false,
    reconnection: true,
    reconnectionAttempts: 12,
    reconnectionDelay: 500,
    reconnectionDelayMax: 2500,
    transports: ['websocket', 'polling'],
  });
}
