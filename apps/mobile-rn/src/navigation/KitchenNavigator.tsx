import React from 'react';
import SidebarLayout from '../components/SidebarLayout';
import { SidebarCategory } from '../components/SidebarDrawer';
import KDSScreen from '../screens/kitchen/KDSScreen';

const KITCHEN_CATEGORIES: SidebarCategory[] = [
    {
        id: 'kitchen',
        label: 'Kitchen',
        items: [{ key: 'KDS', label: 'Kitchen Display', icon: 'kds' }],
    },
];

export default function KitchenNavigator() {
    return (
        <SidebarLayout
            categories={KITCHEN_CATEGORIES}
            initialRoute="KDS"
            renderScreen={() => <KDSScreen />}
            darkHeader
        />
    );
}
