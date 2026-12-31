import { UserRole } from '@restaurant/types';
import { AuthRequest } from '../middleware/auth.middleware';
import { AppError } from './AppError';

export const ACTIVE_TABLE_LOCK_STATUSES = ['OPEN', 'BILLED', 'PAID'];

export function isOrderActiveStatus(status?: string | null): boolean {
  return Boolean(status && ACTIVE_TABLE_LOCK_STATUSES.includes(String(status)));
}

/**
 * Enforces single-waiter ownership on active table orders:
 * when a WAITER owns an active order, no other WAITER can view or mutate it
 * until that order is COMPLETED or CANCELLED. Owners and managers retain override access.
 */
export function assertWaiterCanAccessOrder(
  req: AuthRequest,
  order: {
    waiterId?: any;
    waiterName?: string;
    tableNumber?: string;
    isOnlineOrder?: boolean;
    status?: string;
  } | null | undefined,
  opts?: { restrictCompletedForOtherWaiter?: boolean }
): void {
  if (!order || !req.user) return;
  if (req.user.role !== UserRole.WAITER) return;
  if (order.isOnlineOrder) return;
  if (!order.waiterId) return;

  const isOwnerWaiter = String(order.waiterId) === String(req.user.userId);
  if (isOwnerWaiter) return;

  if (isOrderActiveStatus(order.status) || opts?.restrictCompletedForOtherWaiter) {
    const waiterLabel = order.waiterName || 'another waiter';
    const tableLabel =
      order.tableNumber && order.tableNumber !== 'TAKEAWAY'
        ? `Table ${order.tableNumber}`
        : 'This order';
    throw new AppError(
      `${tableLabel} is currently locked by ${waiterLabel}. Wait until their order is completed or ask a manager.`,
      403,
      'TABLE_LOCKED_BY_OTHER_WAITER'
    );
  }
}

/**
 * Strips private order items and customer details from populated table.currentOrderId
 * when returning the floor plan to another WAITER, preserving only occupancy/lock state.
 */
export function sanitizePopulatedOrderForTable(
  orderObj: any,
  user?: AuthRequest['user']
): any {
  if (!orderObj || typeof orderObj !== 'object') return orderObj;
  if (!user || user.role !== UserRole.WAITER) return orderObj;
  if (orderObj.isOnlineOrder) return orderObj;
  if (!orderObj.waiterId || String(orderObj.waiterId) === String(user.userId)) {
    return orderObj;
  }

  return {
    _id: orderObj._id,
    id: orderObj.id || String(orderObj._id),
    tableId: orderObj.tableId,
    tableNumber: orderObj.tableNumber,
    status: orderObj.status,
    waiterId: orderObj.waiterId,
    waiterName: orderObj.waiterName,
    guestCount: orderObj.guestCount,
    billRequested: Boolean(orderObj.billRequested),
    createdAt: orderObj.createdAt,
    totalAmountINR: 0,
    items: [],
    isLockedByOtherWaiter: true,
  };
}
