/**
 * Permissions & Role-Gating Helpers for Mobile Loyalty
 * Mirrors `packages/types/src/index.ts` (Permission & DEFAULT_ROLE_PERMISSIONS).
 * Uses server-returned `capabilities.permissions` first with role-default fallback.
 */

export const Permission = {
    INVENTORY_VIEW: 'INVENTORY_VIEW',
    INVENTORY_CREATE: 'INVENTORY_CREATE',
    INVENTORY_EDIT: 'INVENTORY_EDIT',
    INVENTORY_DELETE: 'INVENTORY_DELETE',

    RETAIL_VIEW: 'RETAIL_VIEW',
    RETAIL_CREATE: 'RETAIL_CREATE',
    RETAIL_EDIT: 'RETAIL_EDIT',
    RETAIL_DELETE: 'RETAIL_DELETE',

    POS_ACCESS: 'POS_ACCESS',
    INVOICE_VIEW: 'INVOICE_VIEW',
    INVOICE_CREATE: 'INVOICE_CREATE',
    INVOICE_EDIT: 'INVOICE_EDIT',
    APPLY_DISCOUNT: 'APPLY_DISCOUNT',

    MENU_VIEW: 'MENU_VIEW',
    MENU_CREATE: 'MENU_CREATE',
    MENU_EDIT: 'MENU_EDIT',
    MENU_DELETE: 'MENU_DELETE',

    ORDER_VIEW: 'ORDER_VIEW',
    ORDER_MANAGE: 'ORDER_MANAGE',
    LIVE_ORDERS_VIEW: 'LIVE_ORDERS_VIEW',
    BOOKINGS_VIEW: 'BOOKINGS_VIEW',
    TABLE_MANAGE: 'TABLE_MANAGE',
    KITCHEN_DISPLAY_ACCESS: 'KITCHEN_DISPLAY_ACCESS',

    CUSTOMER_VIEW: 'CUSTOMER_VIEW',
    CAMPAIGN_VIEW: 'CAMPAIGN_VIEW',
    CUSTOMER_ANALYTICS_VIEW: 'CUSTOMER_ANALYTICS_VIEW',
    MARKETING_MANAGE: 'MARKETING_MANAGE',

    DASHBOARD_VIEW: 'DASHBOARD_VIEW',
    ANALYTICS_VIEW: 'ANALYTICS_VIEW',
    ANALYTICS_EXPORT: 'ANALYTICS_EXPORT',
    STAFF_VIEW: 'STAFF_VIEW',
    STAFF_MANAGE: 'STAFF_MANAGE',
    PAYROLL_MANAGE: 'PAYROLL_MANAGE',
    REPORTS_VIEW: 'REPORTS_VIEW',
    EOD_REPORT_VIEW: 'EOD_REPORT_VIEW',
    SETTINGS_MANAGE: 'SETTINGS_MANAGE',
    LOYALTY_MANAGE: 'LOYALTY_MANAGE',
    COUPON_MANAGE: 'COUPON_MANAGE',
    WALLET_MANAGE: 'WALLET_MANAGE',
    WALLET_TOPUP: 'WALLET_TOPUP',
    WALLET_REFUND: 'WALLET_REFUND',
    WALLET_APPROVE: 'WALLET_APPROVE',
    BRANCH_MANAGE: 'BRANCH_MANAGE',
} as const;

export type Permission = (typeof Permission)[keyof typeof Permission];

const ALL_PERMISSIONS = Object.values(Permission) as Permission[];

export const DEFAULT_ROLE_PERMISSIONS: Record<string, Permission[]> = {
    SUPER_OWNER: ALL_PERMISSIONS,
    OWNER: ALL_PERMISSIONS,
    BRANCH_MANAGER: [
        Permission.INVENTORY_VIEW, Permission.INVENTORY_CREATE, Permission.INVENTORY_EDIT,
        Permission.RETAIL_VIEW, Permission.RETAIL_CREATE, Permission.RETAIL_EDIT,
        Permission.POS_ACCESS, Permission.INVOICE_VIEW, Permission.INVOICE_CREATE, Permission.INVOICE_EDIT, Permission.APPLY_DISCOUNT,
        Permission.WALLET_TOPUP,
        Permission.MENU_VIEW, Permission.MENU_CREATE, Permission.MENU_EDIT,
        Permission.ORDER_VIEW, Permission.ORDER_MANAGE, Permission.LIVE_ORDERS_VIEW, Permission.BOOKINGS_VIEW, Permission.TABLE_MANAGE, Permission.KITCHEN_DISPLAY_ACCESS,
        Permission.CUSTOMER_VIEW, Permission.CAMPAIGN_VIEW, Permission.CUSTOMER_ANALYTICS_VIEW,
        Permission.DASHBOARD_VIEW, Permission.ANALYTICS_VIEW, Permission.STAFF_VIEW, Permission.REPORTS_VIEW, Permission.EOD_REPORT_VIEW,
    ],
    MANAGER: [
        Permission.INVENTORY_VIEW, Permission.RETAIL_VIEW,
        Permission.POS_ACCESS, Permission.INVOICE_VIEW, Permission.INVOICE_CREATE, Permission.APPLY_DISCOUNT,
        Permission.WALLET_TOPUP,
        Permission.MENU_VIEW, Permission.ORDER_VIEW, Permission.ORDER_MANAGE, Permission.LIVE_ORDERS_VIEW, Permission.BOOKINGS_VIEW, Permission.TABLE_MANAGE,
        Permission.CUSTOMER_VIEW, Permission.DASHBOARD_VIEW, Permission.ANALYTICS_VIEW, Permission.REPORTS_VIEW,
    ],
    WAITER: [
        Permission.POS_ACCESS, Permission.MENU_VIEW, Permission.ORDER_VIEW, Permission.ORDER_MANAGE, Permission.TABLE_MANAGE,
    ],
    KITCHEN_STAFF: [
        Permission.KITCHEN_DISPLAY_ACCESS, Permission.ORDER_VIEW,
    ],
    ACCOUNTANT: [
        Permission.REPORTS_VIEW, Permission.ANALYTICS_VIEW, Permission.INVOICE_VIEW, Permission.EOD_REPORT_VIEW,
    ],
};

export interface PermissionUserLike {
    role?: string | null;
    permissions?: string[] | null;
}

export function resolveEffectivePermissions(
    user?: PermissionUserLike | null,
    capabilityPermissions?: string[] | null,
): string[] {
    if (Array.isArray(capabilityPermissions) && capabilityPermissions.length > 0) {
        return capabilityPermissions;
    }
    if (Array.isArray(user?.permissions) && user.permissions.length > 0) {
        return user.permissions;
    }
    const role = user?.role ? String(user.role).toUpperCase() : '';
    return DEFAULT_ROLE_PERMISSIONS[role] || [];
}

export function hasPermission(
    permission: Permission | string,
    user?: PermissionUserLike | null,
    capabilityPermissions?: string[] | null,
): boolean {
    if (!user && (!capabilityPermissions || capabilityPermissions.length === 0)) {
        return false;
    }
    if (user?.role === 'SUPER_OWNER' || user?.role === 'OWNER') {
        return true;
    }
    const list = resolveEffectivePermissions(user, capabilityPermissions);
    return list.includes(permission);
}

export function hasAnyPermission(
    permissions: Array<Permission | string>,
    user?: PermissionUserLike | null,
    capabilityPermissions?: string[] | null,
): boolean {
    return permissions.some((p) => hasPermission(p, user, capabilityPermissions));
}

/**
 * Matches web customer-phone visibility gating: only users with ANALYTICS_EXPORT,
 * SETTINGS_MANAGE, LOYALTY_MANAGE, or WALLET_MANAGE see unmasked customer phone numbers
 * in customer lists/analytics tables.
 */
export function canSeeUnmaskedPhone(
    user?: PermissionUserLike | null,
    capabilityPermissions?: string[] | null,
): boolean {
    return hasAnyPermission(
        [
            Permission.ANALYTICS_EXPORT,
            Permission.LOYALTY_MANAGE,
            Permission.WALLET_MANAGE,
            Permission.SETTINGS_MANAGE,
        ],
        user,
        capabilityPermissions,
    );
}
