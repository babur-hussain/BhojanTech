// ─── Base URL ───────────────────────────────────────────────────────────────
// Points to production API by default. Swap to http://10.0.2.2:8080 when testing against a local backend.
export const API_BASE_URL = 'https://server.bhojantech.lfvs.in';

export function getMediaUrl(url?: string | null): string {
    if (!url) return '';
    if (url.startsWith('/api/media/')) {
        return `${API_BASE_URL}${url}`;
    }
    const s3Match = url.match(/https?:\/\/[^/]*\.s3[^/]*\.amazonaws\.com\/(.+)$/);
    if (s3Match) {
        return `${API_BASE_URL}/api/media/${s3Match[1]}`;
    }
    return url;
}

// ─── Endpoint Paths ─────────────────────────────────────────────────────────
export const Endpoints = {
    // Auth
    AUTH_LOGIN: '/api/auth/login',
    AUTH_LOGOUT: '/api/auth/logout',
    AUTH_REFRESH: '/api/auth/refresh',
    AUTH_PREFERENCES: '/api/auth/preferences',
    AUTH_INVITE_STAFF: '/api/auth/invite-staff',

    // Restaurant & Branches
    RESTAURANT_CREATE: '/api/restaurant',
    RESTAURANT_INFO: '/api/restaurant/info',
    RESTAURANT_PRINT_INFO: '/api/restaurant/print-info',
    BRANCHES: '/api/branches',
    BRANCH_BY_ID: (branchId: string) => `/api/branches/${branchId}`,
    BRANCH_SELECT: '/api/branches/select',

    // Menu & Retail Items
    MENU_CATEGORIES: '/api/menu/categories',
    MENU_ITEMS: '/api/menu/items',
    MENU_ITEM_BY_ID: (itemId: string) => `/api/menu/items/${itemId}`,
    MENU_ITEM_AVAILABILITY: (itemId: string) => `/api/menu/items/${itemId}/availability`,
    MENU_CATEGORY_BY_ID: (catId: string) => `/api/menu/categories/${catId}`,
    MENU_UPLOAD_URL: '/api/menu/upload-url',
    RETAIL_ITEMS: '/api/retail-items',
    RETAIL_ITEM_BY_ID: (itemId: string) => `/api/retail-items/${itemId}`,
    RETAIL_ITEM_STOCK: (itemId: string) => `/api/retail-items/${itemId}/stock`,

    // Tables & Bookings
    TABLES: '/api/tables',
    TABLE_BY_ID: (tableId: string) => `/api/tables/${tableId}`,
    TABLE_STATUS: (tableId: string) => `/api/tables/${tableId}/status`,
    BOOKINGS: '/api/bookings',
    BOOKING_STATUS: (bookingId: string) => `/api/bookings/${bookingId}/status`,
    BOOKING_BY_ID: (bookingId: string) => `/api/bookings/${bookingId}`,

    // Orders
    ORDERS: '/api/orders',
    ORDER_TAKEAWAY: '/api/orders/takeaway',
    ORDER_DETAILS: (orderId: string) => `/api/orders/${orderId}/details`,
    ORDER_ITEMS: (orderId: string) => `/api/orders/${orderId}/items`,
    ORDER_KOT: (orderId: string) => `/api/orders/${orderId}/kot`,
    ORDER_COMPLETE: (orderId: string) => `/api/orders/${orderId}/complete`,
    ORDER_CANCEL: (orderId: string) => `/api/orders/${orderId}/cancel`,
    ORDERS_ACTIVE: '/api/orders/active',
    ORDERS_ALL: '/api/orders/all',

    // KOT
    KOT_ACTIVE: '/api/kots/active',
    KOT_ITEM_STATUS: (kotId: string, itemId: string) =>
        `/api/kots/${kotId}/items/${itemId}/status`,
    KOT_NOTIFY: (kotId: string) => `/api/kots/${kotId}/notify`,
    KOT_RECALL: (kotId: string) => `/api/kots/${kotId}/recall`,

    // Billing
    BILLING_PREVIEW: (orderId: string) => `/api/billing/preview/${orderId}`,
    BILLING_INVOICE: (invoiceId: string) => `/api/billing/invoice/${invoiceId}`,
    BILLING_CUSTOMER: (phone: string) => `/api/billing/customer/${phone}`,
    BILLING_GENERATE: (orderId: string) => `/api/billing/generate/${orderId}`,
    BILLING_PAY: '/api/billing/pay',
    BILLING_DIRECT: '/api/billing/direct',
    BILLING_WHATSAPP: (orderId: string) => `/api/billing/whatsapp/${orderId}`,
    BILLING_EOD: '/api/billing/eod',
    BILLING_RAZORPAY: '/api/billing/razorpay/order',

    // Inventory
    INVENTORY_ITEMS: '/api/inventory/items',
    INVENTORY_LOW_STOCK: '/api/inventory/alerts/low-stock',
    INVENTORY_ADD_STOCK: '/api/inventory/stock/add',
    INVENTORY_WASTAGE: '/api/inventory/stock/wastage',
    INVENTORY_SUPPLIERS: '/api/inventory/suppliers',

    // Customers & Ledger
    CUSTOMERS: '/api/customers',
    CUSTOMER_BY_ID: (id: string) => `/api/customers/${id}`,
    CUSTOMERS_ANALYTICS: '/api/customers/analytics',
    CUSTOMERS_SEGMENTS_SUMMARY: '/api/customers/segments/summary',
    CUSTOMERS_BIRTHDAYS: '/api/customers/birthdays/this-month',
    CUSTOMER_LEDGER_OUTSTANDING: '/api/customer-ledger/reports/outstanding',
    CUSTOMER_LEDGER_RECEIVABLES: '/api/customer-ledger/reports/receivables',
    CUSTOMER_LEDGER_PAYMENT: '/api/customer-ledger/payment',

    // Accounting, CA, Expenses & TDS
    ACCOUNTING_DASHBOARD: '/api/accounting/dashboard',
    ACCOUNTING_PNL: '/api/accounting/pnl',
    ACCOUNTING_GSTR1: '/api/accounting/gstr1',
    ACCOUNTING_GSTR3B: '/api/accounting/gstr3b',
    ACCOUNTING_INVOICES: '/api/accounting/invoices',
    EXPENSES: '/api/expenses',
    EXPENSE_BY_ID: (id: string) => `/api/expenses/${id}`,
    TDS: '/api/tds',
    TDS_BY_ID: (id: string) => `/api/tds/${id}`,

    // Integrations
    INTEGRATIONS: '/api/integrations',
    INTEGRATION_PAUSE: (id: string) => `/api/integrations/${id}/pause`,
    INTEGRATION_SYNC_MENU: (id: string) => `/api/integrations/${id}/sync-menu`,
    INTEGRATIONS_RECONCILIATION: '/api/integrations/reconciliation',

    // Staff
    STAFF: '/api/staff',
    STAFF_BY_ID: (staffId: string) => `/api/staff/${staffId}`,
    STAFF_DETAIL: (staffId: string) => `/api/staff/detail/${staffId}`,
    STAFF_CLOCK_IN: '/api/staff/attendance/clock-in',
    STAFF_CLOCK_OUT: '/api/staff/attendance/clock-out',
    STAFF_TODAY_DUTY: '/api/staff/duty/today',
    STAFF_ATTENDANCE_MONTH: (staffId: string, month: string) =>
        `/api/staff/attendance/${staffId}/${month}`,
    STAFF_ATTENDANCE_TODAY: '/api/staff/attendance/today',
    STAFF_SCHEDULE: (weekStart: string) => `/api/staff/schedule/${weekStart}`,
    STAFF_PAYROLL: (month: string) => `/api/staff/payroll/${month}`,
    STAFF_PERFORMANCE: (month: string) => `/api/staff/performance/${month}`,

    // Analytics
    ANALYTICS_LIVE_ACTIVITY: '/api/analytics/live-activity',
    ANALYTICS_DASHBOARD: '/api/analytics/dashboard',
    ANALYTICS_REVENUE_TREND: '/api/analytics/revenue-trend',
    ANALYTICS_HOURLY: '/api/analytics/hourly-volume',
    ANALYTICS_CATEGORY: '/api/analytics/revenue-by-category',
    ANALYTICS_MONTHLY: '/api/analytics/monthly-comparison',
    ANALYTICS_SALES_REPORT: '/api/analytics/sales-report',
    ANALYTICS_GST_REPORT: '/api/analytics/gst-report',

    // AI
    AI_CHAT: '/api/ai/chat',
    AI_INSIGHTS: '/api/ai/insights',
    AI_MENU_SUGGESTIONS: '/api/ai/menu-intelligence',
} as const;
