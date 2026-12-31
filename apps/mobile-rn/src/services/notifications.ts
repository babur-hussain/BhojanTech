/**
 * Push Notification Service
 *
 * Uses @react-native-firebase/messaging for FCM.
 *
 * Android: Notification channels created for different alert types.
 * iOS: Permission requested after login (not on app open).
 */

import { Platform, Alert, PermissionsAndroid } from 'react-native';
import {
    getMessaging,
    requestPermission,
    getToken,
    onMessage,
    onTokenRefresh,
    onNotificationOpenedApp,
    getInitialNotification,
    setBackgroundMessageHandler,
    subscribeToTopic,
    unsubscribeFromTopic,
    AuthorizationStatus,
} from '@react-native-firebase/messaging';
import { api } from './api';
import { Endpoints } from '../constants/api';

// ─── Android Notification Channels ──────────────────────────────────────────
export const NotificationChannels = {
    ORDERS: { id: 'orders', name: 'Order Alerts', importance: 4 },
    KITCHEN: { id: 'kitchen', name: 'Kitchen Ready', importance: 4 },
    INVENTORY: { id: 'inventory', name: 'Inventory Alerts', importance: 3 },
    LOYALTY: { id: 'loyalty', name: 'Loyalty & Wallet', importance: 3 },
    GENERAL: { id: 'general', name: 'Announcements', importance: 3 },
} as const;

export async function requestNotificationPermission(): Promise<boolean> {
    try {
        if (Platform.OS === 'android' && Platform.Version >= 33) {
            const granted = await PermissionsAndroid.request(
                PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS
            );
            if (granted !== PermissionsAndroid.RESULTS.GRANTED) {
                return false;
            }
        }
        const authStatus = await requestPermission(getMessaging());
        const enabled =
            authStatus === AuthorizationStatus.AUTHORIZED ||
            authStatus === AuthorizationStatus.PROVISIONAL;
        return enabled;
    } catch (err) {
        console.warn('[Notifications] Permission error:', err);
        return false;
    }
}

export async function getFCMToken(): Promise<string | null> {
    try {
        const token = await getToken(getMessaging());
        console.log('[Notifications] FCM token initialized');
        return token;
    } catch (err) {
        console.warn('[Notifications] Token error:', err);
        return null;
    }
}

export async function registerDeviceTokenWithBackend(
    token: string,
    branchId?: string
): Promise<void> {
    try {
        await api(Endpoints.PUSH_REGISTER, {
            method: 'POST',
            body: {
                token,
                platform: Platform.OS === 'ios' ? 'ios' : 'android',
                branchId,
            },
        });
    } catch (err) {
        console.warn('[Notifications] Backend token registration error:', err);
    }
}

export async function unregisterDeviceTokenFromBackend(token: string): Promise<void> {
    try {
        await api(Endpoints.PUSH_UNREGISTER, {
            method: 'POST',
            body: { token },
        });
    } catch (err) {
        console.warn('[Notifications] Backend token unregister error:', err);
    }
}

export function setupForegroundHandler(
    onWaiterPush?: (data: Record<string, string | object>, title: string, body: string) => void,
) {
    return onMessage(getMessaging(), async (remoteMessage) => {
        const title = remoteMessage.notification?.title || 'Notification';
        const body = remoteMessage.notification?.body || '';
        const pushType = String(remoteMessage.data?.type || '');
        if ((pushType === 'KOT_READY' || pushType === 'BILL_REQUESTED') && onWaiterPush && remoteMessage.data) {
            onWaiterPush(remoteMessage.data, title, body);
            return;
        }
        Alert.alert(title, body);
    });
}

export function setupTokenRefreshHandler(branchId?: string) {
    return onTokenRefresh(getMessaging(), async (newToken) => {
        await registerDeviceTokenWithBackend(newToken, branchId);
    });
}

export function setupNotificationOpenedHandlers(
    onOpen?: (data: Record<string, string | object>) => void
) {
    const unsubscribe = onNotificationOpenedApp(getMessaging(), (remoteMessage) => {
        if (remoteMessage?.data && onOpen) {
            onOpen(remoteMessage.data);
        }
    });

    getInitialNotification(getMessaging())
        .then((remoteMessage) => {
            if (remoteMessage?.data && onOpen) {
                onOpen(remoteMessage.data);
            }
        })
        .catch(() => {});

    return unsubscribe;
}

export function setupBackgroundHandler() {
    setBackgroundMessageHandler(getMessaging(), async (remoteMessage) => {
        console.log('[Notifications] Background message:', remoteMessage.messageId);
    });
}

export async function subscribeToRestaurant(restaurantId: string, role?: string): Promise<void> {
    try {
        const messaging = getMessaging();
        await Promise.all([
            subscribeToTopic(messaging, `restaurant_${restaurantId}`),
            subscribeToTopic(messaging, 'all_users'),
            role ? subscribeToTopic(messaging, `role_${role.toLowerCase()}`) : Promise.resolve(),
        ]);
        console.log('[Notifications] Subscribed to restaurant & broadcast topics');
    } catch (err) {
        console.warn('[Notifications] Subscribe error:', err);
    }
}

export async function unsubscribeFromRestaurant(restaurantId: string, role?: string): Promise<void> {
    try {
        const messaging = getMessaging();
        await Promise.all([
            unsubscribeFromTopic(messaging, `restaurant_${restaurantId}`),
            role ? unsubscribeFromTopic(messaging, `role_${role.toLowerCase()}`) : Promise.resolve(),
        ]);
        console.log('[Notifications] Unsubscribed from restaurant topics');
    } catch (err) {
        console.warn('[Notifications] Unsubscribe error:', err);
    }
}
