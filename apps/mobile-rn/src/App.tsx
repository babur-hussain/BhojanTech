/**
 * App Entry Point — React Native CLI
 *
 * This is the root component that should be registered in index.js:
 *   import App from './src/App';
 *   AppRegistry.registerComponent(appName, () => App);
 */

import React, { useEffect } from 'react';
import { StatusBar } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import RootNavigator, { navigateFromPushData } from './navigation/RootNavigator';
import ErrorBoundary from './components/ErrorBoundary';
import {
    setupForegroundHandler,
    setupNotificationOpenedHandlers,
    setupTokenRefreshHandler,
    requestNotificationPermission,
    getFCMToken,
    registerDeviceTokenWithBackend,
    subscribeToRestaurant,
} from './services/notifications';
import { setupConnectivityListener, syncQueue } from './services/offline';
import { api } from './services/api';
import OfflineBanner from './components/OfflineBanner';
import { Colors } from './constants/theme';
import { useAuthStore } from './store/authStore';
import { useNotificationsStore } from './store/notificationsStore';
import { bootstrapAuthSession } from './hooks/useAuth';

export default function App() {
    const restaurantId = useAuthStore((s) => s.user?.restaurantId);
    const branchId = useAuthStore((s) => s.user?.branchId);
    const userRole = useAuthStore((s) => s.user?.role);
    const isAuthenticated = useAuthStore((s) => s.isAuthenticated);

    useEffect(() => {
        // Restore persisted auth session and listen to Firebase Auth state
        const unsubAuth = bootstrapAuthSession();

        // Setup push notification handlers
        const unsubForeground = setupForegroundHandler((data, title, body) => {
            const type = String(data.type || '') === 'BILL_REQUESTED' ? 'BILL_REQUESTED' : 'KOT_READY';
            const tableId = data.tableId ? String(data.tableId) : undefined;
            const tableNumber = data.tableNumber ? String(data.tableNumber) : undefined;
            const orderId = data.orderId ? String(data.orderId) : undefined;
            const store = useNotificationsStore.getState();
            if (type === 'KOT_READY') {
                store.markReadyForTarget({ tableId, tableNumber, orderId });
            }
            store.addAlert({
                type,
                title,
                message: body,
                tableId,
                tableNumber,
                orderId,
            });
        });

        const unsubOpened = setupNotificationOpenedHandlers((data) => {
            navigateFromPushData(data as Record<string, unknown>);
        });

        // Request notification permission on launch; token registration runs in the auth effect once signed in
        requestNotificationPermission().catch(() => {});

        // Setup Offline Connectivity Listener
        const unsubNetInfo = setupConnectivityListener((connected) => {
            if (connected) {
                // Background sync when reconnected
                syncQueue(api).catch(console.warn);
            }
        });

        return () => {
            unsubAuth();
            unsubNetInfo();
            unsubForeground();
            unsubOpened();
        };
    }, []);

    // Subscribe to restaurant-specific FCM topic & register token with backend when authenticated
    useEffect(() => {
        if (!isAuthenticated) return;
        if (restaurantId) {
            subscribeToRestaurant(restaurantId, userRole);
        }
        getFCMToken().then((token) => {
            if (token) {
                registerDeviceTokenWithBackend(token, branchId);
            }
        });
        const unsubRefresh = setupTokenRefreshHandler(branchId);
        return () => {
            unsubRefresh();
        };
    }, [isAuthenticated, restaurantId, branchId, userRole]);

    return (
        <GestureHandlerRootView style={{ flex: 1 }}>
            <SafeAreaProvider>
                <StatusBar
                    barStyle="dark-content"
                    backgroundColor={Colors.cream}
                />
                <OfflineBanner />
                <ErrorBoundary>
                    <RootNavigator />
                </ErrorBoundary>
                {/* <Toast /> */}
            </SafeAreaProvider>
        </GestureHandlerRootView>
    );
}
