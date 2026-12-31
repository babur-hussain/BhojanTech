import React, { useMemo } from 'react';
import SidebarLayout from '../components/SidebarLayout';
import { SidebarCategory, SidebarNavItem } from '../components/SidebarDrawer';
import { Permission, hasAnyPermission, useCapabilities } from '../loyalty';
import { useAuthStore } from '../store/authStore';

import DashboardScreen from '../screens/owner/DashboardScreen';
import DirectPOSScreen from '../screens/owner/DirectPOSScreen';
import LiveOrdersScreen from '../screens/owner/LiveOrdersScreen';
import AllOrdersScreen from '../screens/owner/AllOrdersScreen';
import TableManageScreen from '../screens/owner/TableManageScreen';
import BookingsScreen from '../screens/owner/BookingsScreen';
import DeliveryOrdersScreen from '../screens/owner/DeliveryOrdersScreen';
import KDSScreen from '../screens/kitchen/KDSScreen';

import MenuManageScreen from '../screens/owner/MenuManageScreen';
import RetailItemsScreen from '../screens/owner/RetailItemsScreen';
import InventoryScreen from '../screens/owner/InventoryScreen';

import CustomersScreen from '../screens/owner/CustomersScreen';
import OutstandingScreen from '../screens/owner/OutstandingScreen';
import CustomerAnalyticsScreen from '../screens/owner/CustomerAnalyticsScreen';

import LiveAnalyticsScreen from '../screens/owner/LiveAnalyticsScreen';
import EODReportScreen from '../screens/owner/EODReportScreen';
import ReportsScreen from '../screens/owner/ReportsScreen';
import AccountingScreen from '../screens/owner/AccountingScreen';

import StaffScreen from '../screens/owner/StaffScreen';
import AttendanceScreen from '../screens/owner/AttendanceScreen';
import BranchesScreen from '../screens/owner/BranchesScreen';
import SettingsScreen from '../screens/owner/SettingsScreen';
import AIChatScreen from '../screens/owner/AIChatScreen';
import LoyaltyOverviewScreen from '../screens/owner/LoyaltyOverviewScreen';
import WalletTopupScreen from '../screens/owner/WalletTopupScreen';
import GiftCardIssueScreen from '../screens/owner/GiftCardIssueScreen';
import WalletApprovalsScreen from '../screens/owner/WalletApprovalsScreen';

const OWNER_CATEGORIES: SidebarCategory[] = [
    {
        id: 'operations',
        label: 'Operations',
        items: [
            { key: 'Dashboard', label: 'Dashboard', icon: 'dashboard' },
            { key: 'DirectPOS', label: 'Direct POS', icon: 'pos' },
            { key: 'Orders', label: 'Live Orders', icon: 'orders' },
            { key: 'AllOrders', label: 'All Orders', icon: 'all_orders' },
            { key: 'Tables', label: 'Tables', icon: 'tables' },
            { key: 'Bookings', label: 'Bookings', icon: 'bookings' },
            { key: 'Delivery', label: 'Delivery Orders', icon: 'delivery' },
            { key: 'KDS', label: 'Kitchen Display', icon: 'kds' },
        ],
    },
    {
        id: 'catalog_inventory',
        label: 'Catalog & Inventory',
        items: [
            { key: 'Menu', label: 'Menu & Items', icon: 'menu' },
            { key: 'Retail', label: 'Retail Counter', icon: 'retail' },
            { key: 'Inventory', label: 'Inventory & Stock', icon: 'inventory' },
        ],
    },
    {
        id: 'crm_loyalty',
        label: 'CRM & Loyalty',
        items: [
            { key: 'Customers', label: 'Customers', icon: 'customers' },
            { key: 'Outstanding', label: 'Outstanding Dues', icon: 'outstanding' },
            { key: 'CustomerAnalytics', label: 'Customer Insights', icon: 'insights' },
        ],
    },
    {
        id: 'finance_ca',
        label: 'Finance & CA',
        items: [
            { key: 'LiveAnalytics', label: 'Live Floor Pulse', icon: 'pulse' },
            { key: 'EODReport', label: 'EOD Closing', icon: 'eod' },
            { key: 'Reports', label: 'Reports & GST', icon: 'reports' },
            { key: 'Accounting', label: 'CA & Tax Suite', icon: 'accounting' },
        ],
    },
    {
        id: 'admin_team',
        label: 'Team & Administration',
        items: [
            { key: 'Staff', label: 'Staff Directory', icon: 'staff' },
            { key: 'Attendance', label: 'Attendance', icon: 'attendance' },
            { key: 'Branches', label: 'Outlets & Branches', icon: 'branches' },
            { key: 'Settings', label: 'Settings & Apps', icon: 'settings' },
            { key: 'AIChat', label: 'AI Assistant', icon: 'ai' },
        ],
    },
];

export default function OwnerWorkspace() {
    const user = useAuthStore((s) => s.user);
    const capabilities = useCapabilities();

    const categories = useMemo<SidebarCategory[]>(() => {
        const capPerms = capabilities.permissions;
        const canTopup =
            !capabilities.legacyMode &&
            capabilities.flags.walletEnabled &&
            hasAnyPermission(
                [Permission.WALLET_TOPUP, Permission.WALLET_MANAGE, Permission.SETTINGS_MANAGE],
                user,
                capPerms,
            );
        const canGiftCard =
            !capabilities.legacyMode &&
            capabilities.flags.giftCardsEnabled &&
            hasAnyPermission(
                [Permission.WALLET_MANAGE, Permission.WALLET_TOPUP, Permission.SETTINGS_MANAGE],
                user,
                capPerms,
            );
        const canApprovals =
            !capabilities.legacyMode &&
            capabilities.flags.walletEnabled &&
            hasAnyPermission(
                [Permission.WALLET_APPROVE, Permission.WALLET_MANAGE, Permission.SETTINGS_MANAGE],
                user,
                capPerms,
            );
        const canInsightsOverview =
            !capabilities.legacyMode &&
            hasAnyPermission([Permission.ANALYTICS_VIEW], user, capPerms);

        return OWNER_CATEGORIES.map((cat) => {
            if (cat.id !== 'crm_loyalty') return cat;
            const extraItems: SidebarNavItem[] = [];
            if (canInsightsOverview) {
                extraItems.push({
                    key: 'LoyaltyOverview',
                    label: 'Loyalty & Alerts',
                    icon: 'loyalty',
                });
            }
            if (canTopup) {
                extraItems.push({ key: 'WalletTopup', label: 'Wallet Top-up', icon: 'wallet' });
            }
            if (canGiftCard) {
                extraItems.push({ key: 'GiftCardIssue', label: 'Issue Gift Card', icon: 'giftcard' });
            }
            if (canApprovals) {
                extraItems.push({
                    key: 'WalletApprovals',
                    label: 'Wallet Approvals',
                    icon: 'approvals',
                });
            }
            return {
                ...cat,
                items: [...cat.items, ...extraItems],
            };
        });
    }, [user, capabilities.legacyMode, capabilities.permissions, capabilities.flags]);

    const renderScreen = (routeKey: string) => {
        switch (routeKey) {
            case 'LoyaltyOverview':
                return <LoyaltyOverviewScreen />;
            case 'WalletTopup':
                return <WalletTopupScreen />;
            case 'GiftCardIssue':
                return <GiftCardIssueScreen />;
            case 'WalletApprovals':
                return <WalletApprovalsScreen />;
            case 'DirectPOS':
                return <DirectPOSScreen />;
            case 'Orders':
                return <LiveOrdersScreen />;
            case 'AllOrders':
                return <AllOrdersScreen />;
            case 'Tables':
                return <TableManageScreen />;
            case 'Bookings':
                return <BookingsScreen />;
            case 'Delivery':
                return <DeliveryOrdersScreen />;
            case 'KDS':
                return <KDSScreen />;
            case 'Menu':
                return <MenuManageScreen />;
            case 'Retail':
                return <RetailItemsScreen />;
            case 'Inventory':
                return <InventoryScreen />;
            case 'Customers':
                return <CustomersScreen />;
            case 'Outstanding':
                return <OutstandingScreen />;
            case 'CustomerAnalytics':
                return <CustomerAnalyticsScreen />;
            case 'LiveAnalytics':
                return <LiveAnalyticsScreen />;
            case 'EODReport':
                return <EODReportScreen />;
            case 'Reports':
                return <ReportsScreen />;
            case 'Accounting':
                return <AccountingScreen />;
            case 'Staff':
                return <StaffScreen />;
            case 'Attendance':
                return <AttendanceScreen />;
            case 'Branches':
                return <BranchesScreen />;
            case 'Settings':
                return <SettingsScreen />;
            case 'AIChat':
                return <AIChatScreen />;
            case 'Dashboard':
            default:
                return <DashboardScreen />;
        }
    };

    return (
        <SidebarLayout
            categories={categories}
            initialRoute="Dashboard"
            renderScreen={renderScreen}
            showBranchPicker
        />
    );
}
