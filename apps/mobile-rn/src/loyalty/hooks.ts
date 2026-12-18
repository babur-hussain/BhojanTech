/**
 * React Hooks for Capabilities & Permissions in Mobile Loyalty
 */

import { useAuthStore } from '../store/authStore';
import { useCapabilitiesStore } from './capabilitiesStore';
import {
    canSeeUnmaskedPhone,
    hasAnyPermission,
    hasPermission,
    type Permission,
} from './permissions';

export function useCapabilities() {
    return useCapabilitiesStore();
}

export function useCan(permission: Permission | string): boolean {
    const user = useAuthStore((s) => s.user);
    const capPerms = useCapabilitiesStore((s) => s.permissions);
    return hasPermission(permission, user, capPerms);
}

export function useCanAny(permissions: Array<Permission | string>): boolean {
    const user = useAuthStore((s) => s.user);
    const capPerms = useCapabilitiesStore((s) => s.permissions);
    return hasAnyPermission(permissions, user, capPerms);
}

export function useCanSeeUnmaskedPhone(): boolean {
    const user = useAuthStore((s) => s.user);
    const capPerms = useCapabilitiesStore((s) => s.permissions);
    return canSeeUnmaskedPhone(user, capPerms);
}
