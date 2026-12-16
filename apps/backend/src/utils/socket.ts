import type { Server } from 'socket.io';

let ioInstance: Server | null = null;

export function setIO(server: Server): void {
  ioInstance = server;
}

export function getIO(): Server | null {
  return ioInstance;
}

export function emitToRoom(room: string, event: string, payload: unknown): void {
  if (ioInstance) {
    ioInstance.to(room).emit(event, payload);
  }
}
