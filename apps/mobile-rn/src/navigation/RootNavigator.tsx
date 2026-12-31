import React, { useEffect } from 'react';
import { NavigationContainer, createNavigationContainerRef } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { View, Text, ActivityIndicator, StyleSheet } from 'react-native';
import { useAuthStore } from '../store/authStore';
import { usePrintBridgeStore } from '../store/printBridgeStore';
import { useSocket } from '../hooks/useSocket';
import { Colors } from '../constants/theme';
import { linking } from './linking';
import { PrinterBridgeModal } from '../components/PrinterBridgeControl';
import { BrandAppLogo } from '../components/AppIcon';

import AuthStack from './AuthStack';
import SetupRestaurantScreen from '../screens/shared/SetupRestaurantScreen';
import OwnerWorkspace from './OwnerWorkspace';
import WaiterWorkspace from './WaiterWorkspace';
import KitchenNavigator from './KitchenNavigator';

// Waiter sub-screens (pushed on top of tabs)
import TableOrderScreen from '../screens/waiter/TableOrderScreen';
import OrderScreen from '../screens/waiter/OrderScreen';
import OrderSummaryScreen from '../screens/waiter/OrderSummaryScreen';
import BillingScreen from '../screens/waiter/BillingScreen';

// Owner sub-screens (pushed on top of tabs)
import TableManageScreen from '../screens/owner/TableManageScreen';
import InviteStaffScreen from '../screens/owner/InviteStaffScreen';
import StaffDetailScreen from '../screens/owner/StaffDetailScreen';
import AttendanceScreen from '../screens/owner/AttendanceScreen';

const RootStack = createNativeStackNavigator();

function AppContent() {
    const { isAuthenticated, user } = useAuthStore();
    useSocket();

    useEffect(() => {
        if (isAuthenticated && user?.restaurantId) {
            usePrintBridgeStore.getState().initialize();
        }
    }, [isAuthenticated, user?.restaurantId, user?.id]);

    if (!isAuthenticated || !user) {
        return <AuthStack />;
    }

    if (
        (user.role === 'OWNER' || user.role === 'SUPER_OWNER') &&
        !user.restaurantId
    ) {
        return (
            <RootStack.Navigator screenOptions={{ headerShown: false }}>
                <RootStack.Screen name="SetupRestaurant" component={SetupRestaurantScreen} />
            </RootStack.Navigator>
        );
    }

    let content: React.ReactNode;
    switch (user.role) {
        case 'SUPER_OWNER':
        case 'OWNER':
        case 'BRANCH_MANAGER':
        case 'MANAGER':
        case 'ACCOUNTANT':
            content = <OwnerStack />;
            break;
        case 'WAITER':
            content = <WaiterStack />;
            break;
        case 'KITCHEN_STAFF':
            content = <KitchenStack />;
            break;
        default:
            content = <OwnerStack />;
    }

    return (
        <>
            {content}
            <PrinterBridgeModal />
        </>
    );
}

const STACK_SCREEN_OPTIONS = {
    headerShown: false,
    gestureEnabled: true,
    fullScreenGestureEnabled: true,
    fullScreenGestureShadowEnabled: true,
    gestureResponseDistance: { start: 48 },
} as const;

function OwnerStack() {
    return (
        <RootStack.Navigator screenOptions={STACK_SCREEN_OPTIONS}>
            <RootStack.Screen name="OwnerHome" component={OwnerWorkspace} />
            <RootStack.Screen name="TableManage" component={TableManageScreen} />
            <RootStack.Screen name="InviteStaff" component={InviteStaffScreen} />
            <RootStack.Screen name="StaffDetail" component={StaffDetailScreen} />
            <RootStack.Screen name="Attendance" component={AttendanceScreen} />
            <RootStack.Screen name="TableOrder" component={TableOrderScreen} />
            <RootStack.Screen name="OrderScreen" component={OrderScreen} />
            <RootStack.Screen name="OrderSummary" component={OrderSummaryScreen} />
            <RootStack.Screen name="Billing" component={BillingScreen} />
        </RootStack.Navigator>
    );
}

function WaiterStack() {
    return (
        <RootStack.Navigator screenOptions={STACK_SCREEN_OPTIONS}>
            <RootStack.Screen name="WaiterHome" component={WaiterWorkspace} />
            <RootStack.Screen name="TableOrder" component={TableOrderScreen} />
            <RootStack.Screen name="OrderScreen" component={OrderScreen} />
            <RootStack.Screen name="OrderSummary" component={OrderSummaryScreen} />
            <RootStack.Screen name="Billing" component={BillingScreen} />
        </RootStack.Navigator>
    );
}

function KitchenStack() {
    return (
        <RootStack.Navigator screenOptions={STACK_SCREEN_OPTIONS}>
            <RootStack.Screen name="KitchenHome" component={KitchenNavigator} />
        </RootStack.Navigator>
    );
}

export const rootNavigationRef = createNavigationContainerRef<any>();

export function navigateFromPushData(data?: Record<string, unknown> | null) {
    if (!data || !rootNavigationRef.isReady()) return;
    const type = String(data.type || '');
    const orderId = data.orderId ? String(data.orderId) : '';
    const tableId = data.tableId ? String(data.tableId) : '';
    const tableNumber = data.tableNumber ? String(data.tableNumber) : '';
    if ((type === 'KOT_READY' || type === 'BILL_REQUESTED') && orderId) {
        rootNavigationRef.navigate('TableOrder', {
            tableId,
            tableNumber: tableNumber || 'Table',
            orderId,
        });
    }
}

export default function RootNavigator() {
    const isInitializing = useAuthStore((s) => s.isInitializing);

    if (isInitializing) {
        return (
            <View style={styles.splash}>
                <View style={styles.splashLogoWrap}>
                    <BrandAppLogo size={68} borderRadius={18} />
                </View>
                <ActivityIndicator size="large" color={Colors.saffron} />
            </View>
        );
    }

    return (
        <NavigationContainer ref={rootNavigationRef} linking={linking}>
            <AppContent />
        </NavigationContainer>
    );
}

const styles = StyleSheet.create({
    splash: { flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: Colors.cream },
    splashLogoWrap: { marginBottom: 24 },
    splashEmoji: { fontSize: 64, marginBottom: 24 },
});
