import { io, Socket } from 'socket.io-client';
import { API_BASE_URL } from '../constants/api';
import { SocketEvents } from '../constants/socketEvents';

let socket: Socket | null = null;
let reconnectAttempts = 0;
let currentRestaurantId: string | null = null;
let currentBranchId: string | null = null;
let _onSocketAuthExpired: (() => void) | null = null;
const MAX_RECONNECT_DELAY = 30000; // 30s cap

export function registerSocketAuthExpiredHandler(handler: () => void) {
    _onSocketAuthExpired = handler;
}

type SocketHandler = (...args: any[]) => void;
const listenerRegistry = new Map<string, Set<SocketHandler>>();

function bindRegisteredListeners(targetSocket: Socket) {
    listenerRegistry.forEach((handlers, event) => {
        handlers.forEach((handler) => {
            targetSocket.off(event, handler);
            targetSocket.on(event, handler);
        });
    });
}

export function connectSocket(token: string, restaurantId: string, branchId?: string | null) {
    currentRestaurantId = restaurantId;
    if (branchId !== undefined) {
        currentBranchId = branchId && branchId !== 'all' ? branchId : null;
    }

    if (socket?.connected) {
        socket.emit(SocketEvents.JOIN_RESTAURANT, {
            restaurantId,
            ...(currentBranchId ? { branchId: currentBranchId } : {}),
        });
        return;
    }

    if (socket) {
        socket.disconnect();
        socket = null;
    }

    socket = io(API_BASE_URL, {
        transports: ['websocket'],
        auth: { token },
        reconnection: true,
        reconnectionDelay: 1000,
        reconnectionDelayMax: MAX_RECONNECT_DELAY,
    });

    bindRegisteredListeners(socket);

    socket.on('connect', () => {
        reconnectAttempts = 0;
        if (currentRestaurantId) {
            socket?.emit(SocketEvents.JOIN_RESTAURANT, {
                restaurantId: currentRestaurantId,
                ...(currentBranchId ? { branchId: currentBranchId } : {}),
            });
        }
        listenerRegistry.get('connect')?.forEach((h) => h());
    });

    socket.on('session_revoked', () => {
        disconnectSocket();
        _onSocketAuthExpired?.();
    });

    socket.on('connect_error', (err: any) => {
        reconnectAttempts++;
        const msg = String(err?.message || '');
        if (
            msg.includes('SESSION_REVOKED') ||
            msg.includes('USER_INACTIVE') ||
            msg.includes('ACCESS_REVOKED') ||
            msg.includes('INVALID_SESSION')
        ) {
            disconnectSocket();
            _onSocketAuthExpired?.();
        }
    });
}

export function updateSocketBranch(branchId?: string | null) {
    currentBranchId = branchId && branchId !== 'all' ? branchId : null;
    if (socket?.connected && currentRestaurantId) {
        socket.emit(SocketEvents.JOIN_RESTAURANT, {
            restaurantId: currentRestaurantId,
            ...(currentBranchId ? { branchId: currentBranchId } : {}),
        });
    }
}

export function disconnectSocket() {
    if (socket) {
        socket.disconnect();
        socket = null;
        reconnectAttempts = 0;
    }
    currentRestaurantId = null;
    currentBranchId = null;
}

export function getSocket(): Socket | null {
    return socket;
}

export function onSocketEvent(event: string, handler: SocketHandler) {
    let handlers = listenerRegistry.get(event);
    if (!handlers) {
        handlers = new Set();
        listenerRegistry.set(event, handlers);
    }
    handlers.add(handler);
    socket?.on(event, handler);

    return () => {
        handlers?.delete(handler);
        if (handlers && handlers.size === 0) {
            listenerRegistry.delete(event);
        }
        socket?.off(event, handler);
    };
}
