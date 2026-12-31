import React, { useMemo } from 'react';
import SidebarLayout from '../components/SidebarLayout';
import { SidebarCategory, SidebarNavItem } from '../components/SidebarDrawer';
import { Permission, hasAnyPermission, useCapabilities } from '../loyalty';
import { useAuthStore } from '../store/authStore';
import WalletTopupScreen from '../screens/owner/WalletTopupScreen';
import GiftCardIssueScreen from '../screens/owner/GiftCardIssueScreen';

import TablesScreen from '../screens/waiter/TablesScreen';
import DirectPOSScreen from '../screens/owner/DirectPOSScreen';
import MyOrdersScreen from '../screens/waiter/MyOrdersScreen';
import BookingsScreen from '../screens/owner/BookingsScreen';
import ProfileScreen from '../screens/waiter/ProfileScreen';

const WAITER_CATEGORIES: SidebarCategory[] = [
    {
        id: 'service',
        label: 'Floor & Service',
        items: [
            { key: 'Tables', label: 'Tables & POS', icon: 'tables' },
            { key: 'DirectPOS', label: 'Counter Takeaway', icon: 'pos' },
            { key: 'MyOrders', label: 'My Orders', icon: 'all_orders' },
            { key: 'Bookings', label: 'Reservations', icon: 'bookings' },
        ],
    },
    {
        id: 'account',
        label: 'Shift & Profile',
        items: [{ key: 'Profile', label: 'Profile & Duty', icon: 'profile' }],
    },
];

export default function WaiterWorkspace() {
    const user = useAuthStore((s) => s.user);
    const capabilities = useCapabilities();

    const categories = useMemo<SidebarCategory[]>(() => {
        if (capabilities.legacyMode) return WAITER_CATEGORIES;
        const capPerms = capabilities.permissions;
        const extra: SidebarNavItem[] = [];
        if (
            capabilities.flags.walletEnabled &&
            hasAnyPermission(
                [Permission.WALLET_TOPUP, Permission.WALLET_MANAGE, Permission.SETTINGS_MANAGE],
                user,
                capPerms,
            )
        ) {
            extra.push({ key: 'WalletTopup', label: 'Wallet Top-up', icon: 'wallet' });
        }
        if (
            capabilities.flags.giftCardsEnabled &&
            hasAnyPermission(
                [Permission.WALLET_MANAGE, Permission.WALLET_TOPUP, Permission.SETTINGS_MANAGE],
                user,
                capPerms,
            )
        ) {
            extra.push({ key: 'GiftCardIssue', label: 'Issue Gift Card', icon: 'giftcard' });
        }
        if (extra.length === 0) return WAITER_CATEGORIES;
        return [
            WAITER_CATEGORIES[0],
            { id: 'wallet_counter', label: 'Counter Wallet', items: extra },
            ...WAITER_CATEGORIES.slice(1),
        ];
    }, [user, capabilities.legacyMode, capabilities.permissions, capabilities.flags]);

    const renderScreen = (routeKey: string) => {
        switch (routeKey) {
            case 'WalletTopup':
                return <WalletTopupScreen />;
            case 'GiftCardIssue':
                return <GiftCardIssueScreen />;
            case 'DirectPOS':
                return <DirectPOSScreen />;
            case 'MyOrders':
                return <MyOrdersScreen />;
            case 'Bookings':
                return <BookingsScreen />;
            case 'Profile':
                return <ProfileScreen />;
            case 'Tables':
            default:
                return <TablesScreen />;
        }
    };

    return (
        <SidebarLayout
            categories={categories}
            initialRoute="Tables"
            renderScreen={renderScreen}
        />
    );
}
