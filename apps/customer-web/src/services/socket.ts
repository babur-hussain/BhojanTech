import { io, Socket } from 'socket.io-client';
import { useCartStore } from '../store/cartStore';

const SOCKET_URL = import.meta.env.VITE_SOCKET_URL || 'https://server.bhojantech.lfvs.in';

let socket: Socket | null = null;
let lastAuthKey = '';

export const getSocket = (orderId?: string) => {
    const { tableSessionToken, getOrderToken } = useCartStore.getState();
    const orderToken = orderId ? getOrderToken(orderId) : null;
    const authKey = `${tableSessionToken || ''}:${orderToken || ''}`;

    if (socket && lastAuthKey !== authKey) {
        socket.disconnect();
        socket = null;
    }

    if (!socket) {
        lastAuthKey = authKey;
        socket = io(SOCKET_URL, {
            transports: ['websocket'], // Works across multi-node LBs without sticky sessions
            auth: {
                ...(tableSessionToken ? { tableToken: tableSessionToken } : {}),
                ...(orderToken ? { orderToken } : {}),
            },
            reconnectionDelay: 1000,
            reconnectionDelayMax: 5000,
            reconnectionAttempts: 10,
        });
    }
    return socket;
};

export const joinOrderRoom = (orderId: string) => {
    const s = getSocket(orderId);
    s.emit('join_order', orderId);
};
