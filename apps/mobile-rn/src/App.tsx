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
import RootNavigator from './navigation/RootNavigator';
import ErrorBoundary from './components/ErrorBoundary';
import {
    setupForegroundHandler,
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
import { bootstrapAuthSession } from './hooks/useAuth';

export default function App() {
    const restaurantId = useAuthStore((s) => s.user?.restaurantId);
    const userRole = useAuthStore((s) => s.user?.role);
    const isAuthenticated = useAuthStore((s) => s.isAuthenticated);

    useEffect(() => {
        // Restore persisted auth session and listen to Firebase Auth state
        const unsubAuth = bootstrapAuthSession();

        // Setup push notification handlers
        const unsubForeground = setupForegroundHandler();

        // Request notification permission and get FCM token
        requestNotificationPermission().then((enabled) => {
            if (enabled) {
                getFCMToken().then((token) => {
                    if (token && useAuthStore.getState().isAuthenticated) {
                        registerDeviceTokenWithBackend(token);
                    }
                });
            }
        });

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
                registerDeviceTokenWithBackend(token);
            }
        });
        const unsubRefresh = setupTokenRefreshHandler();
        return () => {
            unsubRefresh();
        };
    }, [isAuthenticated, restaurantId, userRole]);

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
