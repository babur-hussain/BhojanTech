import type { Server, Socket } from 'socket.io';
import { redis } from '../config/redis';
import { verifyToken } from './jwt';
import { verifyTableSessionToken, verifyOrderSessionToken } from './security';
import {
  registerSessionRevokeHook,
  SESSION_REVOKE_CHANNEL,
  SessionAuthError,
  verifyActiveSession,
} from '../services/sessionService';

const SOCKET_REVALIDATE_INTERVAL_MS = 2 * 60 * 1000;

const sessionSockets = new Map<string, Set<Socket>>();
let revokeSubClient: ReturnType<typeof redis.duplicate> | null = null;

export function disconnectRevokedSockets(
  io: Server,
  sessionIds: string[] = [],
  userId?: string,
  reason = 'SESSION_REVOKED'
): void {
  for (const sid of sessionIds) {
    if (!sid) continue;
    const localSet = sessionSockets.get(sid);
    if (localSet) {
      localSet.forEach((sock) => {
        try {
          sock.emit('session_revoked', { code: reason, sessionId: sid });
          sock.disconnect(true);
        } catch {
          // ignore
        }
      });
      sessionSockets.delete(sid);
    }
    try {
      io.in(`session:${sid}`).emit('session_revoked', { code: reason, sessionId: sid });
      io.in(`session:${sid}`).disconnectSockets(true);
    } catch {
      // ignore
    }
  }

  // Fallback user room disconnect when no specific sid list was supplied
  if (sessionIds.length === 0 && userId) {
    try {
      io.in(`user:${userId}`).emit('session_revoked', { code: reason });
      io.in(`user:${userId}`).disconnectSockets(true);
    } catch {
      // ignore
    }
  }
}

export function attachSessionRevokeRedisSubscriber(io: Server): void {
  if (revokeSubClient) return;
  revokeSubClient = redis.duplicate();
  revokeSubClient.on('error', (err) => {
    console.warn('[SessionRevokeSub]', err.message);
  });
  revokeSubClient.subscribe(SESSION_REVOKE_CHANNEL).catch((err) => {
    console.warn('[SessionRevokeSub] Subscribe failed:', err.message);
  });
  revokeSubClient.on('message', (channel, raw) => {
    if (channel !== SESSION_REVOKE_CHANNEL) return;
    try {
      const msg = JSON.parse(raw);
      if (msg?.type === 'REVOKE_SESSION') {
        disconnectRevokedSockets(io, msg.sessionIds || [], msg.userId, msg.reason);
      }
    } catch {
      // ignore malformed pubsub message
    }
  });
}

export async function closeSessionRevokeSubscriber(): Promise<void> {
  if (revokeSubClient) {
    await revokeSubClient.quit().catch(() => {});
    revokeSubClient.disconnect();
    revokeSubClient = null;
  }
}

export function attachSocketSessionSecurity(io: Server): void {
  registerSessionRevokeHook(({ sessionIds, userId, reason }) => {
    disconnectRevokedSockets(io, sessionIds, userId, reason);
  });

  io.use(async (socket, next) => {
    try {
      const token = socket.handshake.auth?.token || socket.handshake.query?.token;
      if (token && typeof token === 'string') {
        const decoded = verifyToken(token);
        const activeUser = await verifyActiveSession(decoded);
        (socket as any).user = activeUser;
        (socket as any).rawJwt = decoded;
        return next();
      }

      const tableToken = socket.handshake.auth?.tableToken;
      if (tableToken && typeof tableToken === 'string') {
        const decodedTable = verifyTableSessionToken(tableToken);
        if (decodedTable) {
          (socket as any).customerScope = {
            tableId: decodedTable.tableId,
            restaurantId: decodedTable.restaurantId,
            qrVersion: decodedTable.qrVersion,
          };
          return next();
        }
      }

      const orderToken = socket.handshake.auth?.orderToken;
      if (orderToken && typeof orderToken === 'string') {
        const decodedOrder = verifyOrderSessionToken(orderToken);
        if (decodedOrder) {
          (socket as any).customerScope = {
            orderId: decodedOrder.orderId,
            restaurantId: decodedOrder.restaurantId,
            tableId: decodedOrder.tableId,
          };
          return next();
        }
      }

      return next(new Error('Authentication required — no token provided'));
    } catch (err: any) {
      if (err instanceof SessionAuthError) {
        return next(new Error(`Authentication failed — ${err.code}`));
      }
      return next(new Error('Authentication error'));
    }
  });

  io.on('connection', (socket) => {
    const user = (socket as any).user;
    const sid: string | undefined = user?.sid;
    const userId: string | undefined = user?.userId;

    if (sid) {
      socket.join(`session:${sid}`);
      let set = sessionSockets.get(sid);
      if (!set) {
        set = new Set<Socket>();
        sessionSockets.set(sid, set);
      }
      set.add(socket);
    }
    if (userId) {
      socket.join(`user:${userId}`);
    }

    const interval = setInterval(async () => {
      const rawJwt = (socket as any).rawJwt;
      if (!rawJwt) return;
      try {
        const refreshed = await verifyActiveSession(rawJwt);
        (socket as any).user = refreshed;
      } catch (err) {
        if (err instanceof SessionAuthError) {
          socket.emit('session_revoked', { code: err.code, sessionId: sid });
          socket.disconnect(true);
        }
      }
    }, SOCKET_REVALIDATE_INTERVAL_MS);
    if (typeof interval.unref === 'function') interval.unref();

    socket.on('disconnect', () => {
      clearInterval(interval);
      if (sid) {
        const set = sessionSockets.get(sid);
        if (set) {
          set.delete(socket);
          if (set.size === 0) sessionSockets.delete(sid);
        }
      }
    });
  });
}
