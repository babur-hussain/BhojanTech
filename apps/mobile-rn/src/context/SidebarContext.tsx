import React, { createContext, useContext } from 'react';

interface SidebarContextValue {
    activeRoute: string;
    navigateTo: (route: string) => void;
    openDrawer: () => void;
    closeDrawer: () => void;
    isOpen: boolean;
}

const SidebarContext = createContext<SidebarContextValue>({
    activeRoute: 'Dashboard',
    navigateTo: () => {},
    openDrawer: () => {},
    closeDrawer: () => {},
    isOpen: false,
});

export const SidebarProvider = SidebarContext.Provider;

export function useSidebar() {
    return useContext(SidebarContext);
}
