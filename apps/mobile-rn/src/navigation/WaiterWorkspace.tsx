import React, { useEffect, useMemo } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import SidebarLayout from '../components/SidebarLayout';
import { SidebarCategory, SidebarNavItem } from '../components/SidebarDrawer';
import { AppIcon } from '../components/AppIcon';
import { AppleColors, AppleRadius, AppleShadows } from '../constants/appleTheme';
import { Permission, hasAnyPermission, hasPermission, useCapabilities } from '../loyalty';
import { useAuthStore } from '../store/authStore';
import { useNotificationsStore } from '../store/notificationsStore';
import { useTablesStore } from '../store/tablesStore';
import WalletTopupScreen from '../screens/owner/WalletTopupScreen';
import GiftCardIssueScreen from '../screens/owner/GiftCardIssueScreen';

import TablesScreen from '../screens/waiter/TablesScreen';
import DirectPOSScreen from '../screens/owner/DirectPOSScreen';
import MyOrdersScreen from '../screens/waiter/MyOrdersScreen';
import BookingsScreen from '../screens/owner/BookingsScreen';
import ProfileScreen from '../screens/waiter/ProfileScreen';

export default function WaiterWorkspace() {
    const insets = useSafeAreaInsets();
    const user = useAuthStore((s) => s.user);
    const capabilities = useCapabilities();
    const navigation = useNavigation<any>();
    const latestBanner = useNotificationsStore((s) => s.latestBanner);
    const dismissBanner = useNotificationsStore((s) => s.dismissBanner);
    const clearReadyForTarget = useNotificationsStore((s) => s.clearReadyForTarget);
    const tables = useTablesStore((s) => s.tables);

    useEffect(() => {
        if (!latestBanner) return;
        const timer = setTimeout(() => {
            dismissBanner();
        }, 8000);
        return () => clearTimeout(timer);
    }, [latestBanner, dismissBanner]);

    const categories = useMemo<SidebarCategory[]>(() => {
        const capPerms = capabilities.permissions;
        const serviceItems: SidebarNavItem[] = [
            { key: 'Tables', label: 'Tables & Orders', icon: 'tables' },
        ];

        if (hasPermission(Permission.INVOICE_CREATE, user, capPerms)) {
            serviceItems.push({ key: 'DirectPOS', label: 'Counter Takeaway', icon: 'pos' });
        }

        serviceItems.push({ key: 'MyOrders', label: 'My Orders', icon: 'all_orders' });

        if (hasPermission(Permission.BOOKINGS_VIEW, user, capPerms)) {
            serviceItems.push({ key: 'Bookings', label: 'Reservations', icon: 'bookings' });
        }

        const baseCategories: SidebarCategory[] = [
            {
                id: 'service',
                label: 'Floor & Service',
                items: serviceItems,
            },
            {
                id: 'account',
                label: 'Shift & Profile',
                items: [{ key: 'Profile', label: 'Profile & Duty', icon: 'profile' }],
            },
        ];

        if (capabilities.legacyMode) return baseCategories;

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
        if (extra.length === 0) return baseCategories;

        return [
            baseCategories[0],
            { id: 'wallet_counter', label: 'Counter Wallet', items: extra },
            ...baseCategories.slice(1),
        ];
    }, [user, capabilities.legacyMode, capabilities.permissions, capabilities.flags]);

    const handleBannerPress = () => {
        if (!latestBanner) return;
        const matchedTable = tables.find(
            (t) =>
                (latestBanner.tableId && t.id === latestBanner.tableId) ||
                (latestBanner.tableNumber && t.number === latestBanner.tableNumber),
        );
        const resolvedTableId = latestBanner.tableId || matchedTable?.id;
        const resolvedTableNumber = latestBanner.tableNumber || matchedTable?.number;
        const resolvedOrderId = latestBanner.orderId || matchedTable?.currentOrderId;

        clearReadyForTarget({
            tableId: resolvedTableId,
            tableNumber: resolvedTableNumber,
            orderId: resolvedOrderId,
        });
        dismissBanner();

        if (resolvedOrderId && resolvedTableId && resolvedTableNumber) {
            navigation.navigate('TableOrder', {
                tableId: resolvedTableId,
                tableNumber: resolvedTableNumber,
                orderId: resolvedOrderId,
            });
        }
    };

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

    const isReadyBanner = latestBanner?.type === 'KOT_READY';

    return (
        <View style={styles.wrapper}>
            <SidebarLayout
                categories={categories}
                initialRoute="Tables"
                renderScreen={renderScreen}
            />
            {latestBanner && (
                <View
                    pointerEvents="box-none"
                    style={[styles.bannerHost, { top: Math.max(insets.top, 12) + 58 }]}
                >
                    <TouchableOpacity
                        style={[
                            styles.banner,
                            isReadyBanner ? styles.bannerReady : styles.bannerBill,
                        ]}
                        onPress={handleBannerPress}
                        activeOpacity={0.86}
                    >
                        <View
                            style={[
                                styles.bannerIconWrap,
                                {
                                    backgroundColor: isReadyBanner
                                        ? AppleColors.greenSoft
                                        : AppleColors.peachBg,
                                },
                            ]}
                        >
                            <AppIcon
                                name={isReadyBanner ? 'bell' : 'eod'}
                                size={16}
                                color={isReadyBanner ? AppleColors.mintInk : AppleColors.peachInk}
                                strokeWidth={2.2}
                            />
                        </View>
                        <View style={styles.bannerBody}>
                            <Text style={styles.bannerTitle} numberOfLines={1}>
                                {latestBanner.title}
                            </Text>
                            <Text style={styles.bannerMessage} numberOfLines={1}>
                                {latestBanner.message}
                            </Text>
                        </View>
                        <TouchableOpacity
                            style={styles.dismissBtn}
                            onPress={(e) => {
                                e.stopPropagation?.();
                                dismissBanner();
                            }}
                            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                        >
                            <AppIcon
                                name="close"
                                size={14}
                                color={AppleColors.labelSecondary}
                                strokeWidth={2.3}
                            />
                        </TouchableOpacity>
                    </TouchableOpacity>
                </View>
            )}
        </View>
    );
}

const styles = StyleSheet.create({
    wrapper: { flex: 1 },
    bannerHost: {
        position: 'absolute',
        top: 64,
        left: 14,
        right: 14,
        zIndex: 40,
    },
    banner: {
        flexDirection: 'row',
        alignItems: 'center',
        backgroundColor: AppleColors.surface,
        borderRadius: AppleRadius.card,
        paddingHorizontal: 12,
        paddingVertical: 10,
        gap: 10,
        borderWidth: 1,
        ...AppleShadows.sheet,
    },
    bannerReady: {
        borderColor: 'rgba(52, 199, 89, 0.35)',
    },
    bannerBill: {
        borderColor: 'rgba(234, 88, 12, 0.30)',
    },
    bannerIconWrap: {
        width: 34,
        height: 34,
        borderRadius: 11,
        alignItems: 'center',
        justifyContent: 'center',
    },
    bannerBody: { flex: 1 },
    bannerTitle: {
        fontSize: 13,
        fontWeight: '800',
        color: AppleColors.label,
        letterSpacing: -0.2,
    },
    bannerMessage: {
        fontSize: 12,
        fontWeight: '500',
        color: AppleColors.labelSecondary,
        marginTop: 1,
    },
    dismissBtn: {
        width: 28,
        height: 28,
        borderRadius: 14,
        backgroundColor: AppleColors.surfaceSecondary,
        alignItems: 'center',
        justifyContent: 'center',
    },
});
