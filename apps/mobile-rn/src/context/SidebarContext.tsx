import React, { createContext, useContext } from 'react';

interface SidebarContextValue {
    activeRoute: string;
    canGoBack: boolean;
    navigateTo: (route: string) => void;
    goBack: () => boolean;
    openDrawer: () => void;
    closeDrawer: () => void;
    isOpen: boolean;
}

const SidebarContext = createContext<SidebarContextValue>({
    activeRoute: 'Dashboard',
    canGoBack: false,
    navigateTo: () => {},
    goBack: () => false,
    openDrawer: () => {},
    closeDrawer: () => {},
    isOpen: false,
});

export const SidebarProvider = SidebarContext.Provider;

export function useSidebar() {
    return useContext(SidebarContext);
}
