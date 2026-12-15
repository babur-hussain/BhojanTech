import React from 'react';
import SidebarLayout from '../components/SidebarLayout';
import { SidebarCategory } from '../components/SidebarDrawer';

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

const OWNER_CATEGORIES: SidebarCategory[] = [
    {
        id: 'operations',
        label: 'Operations',
        items: [
            { key: 'Dashboard', label: 'Dashboard', icon: '📊' },
            { key: 'DirectPOS', label: 'Direct POS', icon: '💳' },
            { key: 'Orders', label: 'Live Orders', icon: '🔥' },
            { key: 'AllOrders', label: 'All Orders', icon: '📋' },
            { key: 'Tables', label: 'Tables', icon: '🪑' },
            { key: 'Bookings', label: 'Bookings', icon: '📅' },
            { key: 'Delivery', label: 'Delivery Orders', icon: '🛵' },
            { key: 'KDS', label: 'Kitchen Display', icon: '🍳' },
        ],
    },
    {
        id: 'catalog_inventory',
        label: 'Catalog & Inventory',
        items: [
            { key: 'Menu', label: 'Menu & Items', icon: '🍽️' },
            { key: 'Retail', label: 'Retail Counter', icon: '🛍️' },
            { key: 'Inventory', label: 'Inventory & Stock', icon: '📦' },
        ],
    },
    {
        id: 'crm_loyalty',
        label: 'CRM & Loyalty',
        items: [
            { key: 'Customers', label: 'Customers', icon: '👥' },
            { key: 'Outstanding', label: 'Outstanding Dues', icon: '📒' },
            { key: 'CustomerAnalytics', label: 'Customer Insights', icon: '✨' },
        ],
    },
    {
        id: 'finance_ca',
        label: 'Finance & CA',
        items: [
            { key: 'LiveAnalytics', label: 'Live Floor Pulse', icon: '⚡' },
            { key: 'EODReport', label: 'EOD Closing', icon: '🧾' },
            { key: 'Reports', label: 'Reports & GST', icon: '📈' },
            { key: 'Accounting', label: 'CA & Tax Suite', icon: '🏦' },
        ],
    },
    {
        id: 'admin_team',
        label: 'Team & Administration',
        items: [
            { key: 'Staff', label: 'Staff Directory', icon: '🪪' },
            { key: 'Attendance', label: 'Attendance', icon: '⏰' },
            { key: 'Branches', label: 'Outlets & Branches', icon: '🏢' },
            { key: 'Settings', label: 'Settings & Apps', icon: '⚙️' },
            { key: 'AIChat', label: 'AI Assistant', icon: '🤖' },
        ],
    },
];

export default function OwnerWorkspace() {
    const renderScreen = (routeKey: string) => {
        switch (routeKey) {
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
            categories={OWNER_CATEGORIES}
            initialRoute="Dashboard"
            renderScreen={renderScreen}
            showBranchPicker
        />
    );
}
