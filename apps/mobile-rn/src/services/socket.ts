import { io, Socket } from 'socket.io-client';
import { API_BASE_URL } from '../constants/api';
import { SocketEvents } from '../constants/socketEvents';

let socket: Socket | null = null;
let reconnectAttempts = 0;
let currentRestaurantId: string | null = null;
let currentBranchId: string | null = null;
const MAX_RECONNECT_DELAY = 30000; // 30s cap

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

    socket.on('connect', () => {
        reconnectAttempts = 0;
        if (currentRestaurantId) {
            socket?.emit(SocketEvents.JOIN_RESTAURANT, {
                restaurantId: currentRestaurantId,
                ...(currentBranchId ? { branchId: currentBranchId } : {}),
            });
        }
    });

    socket.on('connect_error', () => {
        reconnectAttempts++;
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

export function onSocketEvent(event: string, handler: (...args: any[]) => void) {
    socket?.on(event, handler);
    return () => { socket?.off(event, handler); };
}
