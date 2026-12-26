// Socket.io event names — matched to backend io.to(...).emit(...) calls
export const SocketEvents = {
    // Connection
    JOIN_RESTAURANT: 'join_restaurant',

    // Orders
    ORDER_UPDATE: 'order_update',
    BILL_REQUESTED: 'bill_requested',

    // KOT / Kitchen
    KOT_CREATED: 'kot_created',
    KOT_UPDATE: 'kot_update',
    WAITER_NOTIFICATION: 'waiter_notification',

    // Tables & Menu
    TABLE_UPDATE: 'table_update',
    MENU_UPDATE: 'menu_update',

    // Delivery
    DELIVERY_ORDER_PLACED: 'delivery_order_placed',
    DELIVERY_ORDER_CANCELLED: 'delivery_order_cancelled',

    // Paired Web Print Bridge
    PRINT_BRIDGE_SUBSCRIBE_MOBILE: 'print_bridge:subscribe_mobile',
    PRINT_BRIDGE_STATUS: 'print_bridge:status',
    PRINT_BRIDGE_UNPAIRED: 'print_bridge:unpaired',
    PRINT_BRIDGE_JOB_RESULT: 'print_bridge:job_result',
} as const;
