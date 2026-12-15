import React from 'react';
import SidebarLayout from '../components/SidebarLayout';
import { SidebarCategory } from '../components/SidebarDrawer';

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
            { key: 'Tables', label: 'Tables & POS', icon: '🪑' },
            { key: 'DirectPOS', label: 'Counter Takeaway', icon: '💳' },
            { key: 'MyOrders', label: 'My Orders', icon: '📋' },
            { key: 'Bookings', label: 'Reservations', icon: '📅' },
        ],
    },
    {
        id: 'account',
        label: 'Shift & Profile',
        items: [{ key: 'Profile', label: 'Profile & Duty', icon: '👤' }],
    },
];

export default function WaiterWorkspace() {
    const renderScreen = (routeKey: string) => {
        switch (routeKey) {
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
            categories={WAITER_CATEGORIES}
            initialRoute="Tables"
            renderScreen={renderScreen}
        />
    );
}
