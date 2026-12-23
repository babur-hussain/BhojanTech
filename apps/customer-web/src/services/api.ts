import axios from 'axios';

// Get base URL for backend API. In production, this might be relative if proxy is used
const API_URL = import.meta.env.VITE_API_URL || 'https://server.bhojantech.lfvs.in/api';

import { useAuthStore } from '../store/authStore';
import { useCartStore } from '../store/cartStore';

export const api = axios.create({
    baseURL: API_URL,
    headers: {
        'Content-Type': 'application/json',
    },
});

/**
 * Resolve an image URL for display. Handles:
 * 1. Relative proxy URLs (/api/media/...) → prepends the API server origin
 * 2. Legacy direct S3 URLs (*.s3.*.amazonaws.com) → converts to proxy URL
 * 3. Other absolute URLs (https://...) → passed through unchanged
 */
export const getMediaUrl = (url: string | undefined | null): string => {
    if (!url) return '';
    
    // If it's a relative proxy URL, prepend the API server origin
    if (url.startsWith('/api/media/')) {
        const origin = API_URL.replace(/\/api\/?$/, '');
        return `${origin}${url}`;
    }

    // If it's a direct S3 URL, convert to proxy URL
    const s3Match = url.match(/https?:\/\/[^/]*\.s3[^/]*\.amazonaws\.com\/(.+)$/);
    if (s3Match) {
        const key = s3Match[1];
        const origin = API_URL.replace(/\/api\/?$/, '');
        return `${origin}/api/media/${key}`;
    }

    // Otherwise return as-is
    return url;
};

api.interceptors.request.use((config) => {
    const token = useAuthStore.getState().getToken();
    if (token) {
        config.headers.Authorization = `Bearer ${token}`;
    }
    const tableSessionToken = useCartStore.getState().tableSessionToken;
    if (tableSessionToken) {
        config.headers['x-table-token'] = tableSessionToken;
    }
    return config;
});

export const verifyTableQrSession = async (params: {
    restaurantId: string;
    tableId: string;
    v: string | number;
    sig: string;
}) => {
    const { data } = await api.post('/online-orders/table-session/verify', params);
    return data;
};

export const fetchMenu = async (restaurantId: string, branchId?: string | null) => {
    const query = branchId ? `?branchId=${encodeURIComponent(branchId)}` : '';
    const { data } = await api.get(`/menu/public/${restaurantId}${query}`);
    return data;
};

export const createOrder = async (orderData: any) => {
    const res = await api.post('/online-orders/create', orderData);
    if (res.data?.orderId && res.data?.orderSessionToken) {
        useCartStore.getState().setOrderToken(String(res.data.orderId), res.data.orderSessionToken);
    }
    return res.data;
};

export const getOrderStatus = async (orderId: string) => {
    const orderToken = useCartStore.getState().getOrderToken(orderId);
    const res = await api.get(`/online-orders/${orderId}/status`, {
        headers: orderToken ? { 'x-order-token': orderToken } : undefined,
    });
    return res.data;
};

export const getLiveTableOrder = async (tableId: string) => {
    const { data } = await api.get(`/online-orders/table/${tableId}`);
    return data;
};

export const getTableInfo = async (tableId: string) => {
    const res = await api.get(`/online-orders/table-info/${tableId}`);
    return res.data;
};

export const getProfile = async () => {
    const res = await api.get('/customerAuth/me');
    return res.data.customer;
};

export const getProfileDetails = async () => {
    const res = await api.get('/customerAuth/me');
    return res.data;
};

export const updateProfile = async (data: { name: string; dob?: string }) => {
    const res = await api.put('/customerAuth/me', data);
    return res.data.customer;
};

export const getMyOrders = async () => {
    const res = await api.get('/customerAuth/orders');
    return res.data.orders;
};

export const payOnlineOrder = async (orderId: string) => {
    const orderToken = useCartStore.getState().getOrderToken(orderId);
    const { data } = await api.post(
        `/online-orders/${orderId}/pay`,
        { returnBaseUrl: typeof window !== 'undefined' ? window.location.origin : undefined },
        {
            headers: orderToken ? { 'x-order-token': orderToken } : undefined,
        }
    );
    return data;
};

export const requestBill = async (orderId: string) => {
    const orderToken = useCartStore.getState().getOrderToken(orderId);
    const { data } = await api.post(`/online-orders/${orderId}/request-bill`, undefined, {
        headers: orderToken ? { 'x-order-token': orderToken } : undefined,
    });
    return data;
};

// Razorpay Script loader
export const loadRazorpay = () => {
    return new Promise((resolve) => {
        const script = document.createElement('script');
        script.src = 'https://checkout.razorpay.com/v1/checkout.js';
        script.onload = () => resolve(true);
        script.onerror = () => resolve(false);
        document.body.appendChild(script);
    });
};

export const lookupCustomer = async (restaurantId: string, phone: string) => {
    const { data } = await api.get(`/online-orders/${restaurantId}/customer/${phone}`);
    return data;
};
