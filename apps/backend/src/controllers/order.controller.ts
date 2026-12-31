import { Response } from 'express';
import { Order } from '../models/Order';
import { Table } from '../models/Table';
import { KOT } from '../models/KOT';
import { Invoice } from '../models/Invoice';
import { MenuItem } from '../models/MenuItem';
import { MenuCategory } from '../models/MenuCategory';
import { emitToRoom } from '../utils/socket';
import { AuthRequest } from '../middleware/auth.middleware';
import { getBaseQuery, getCreateBranchId } from '../utils/queryHelpers';
import { clearAnalyticsCache } from './analytics.controller';
import { sweepRestaurantOpenOrders } from '../services/autoCloseOrders.service';
import { withIdempotency } from '../utils/idempotency';
import { resolveCatalogItems } from '../utils/pricing';
import { AppError } from '../utils/AppError';
import { getZonedDayRange } from '../utils/timezoneDate';
import { resolveOutletContext } from '../utils/outletContext';
import { AuditLog } from '../models/AuditLog';
import { reverseOrderLoyaltyAndOffers } from '../services/razorpayDisputeService';
import {
  ACTIVE_TABLE_LOCK_STATUSES,
  assertWaiterCanAccessOrder,
} from '../utils/orderAccess';
import { UserRole } from '@restaurant/types';
import mongoose from 'mongoose';

// Escape special regex characters to prevent ReDoS
const escapeRegex = (str: string): string => str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export const getActiveOrders = async (req: AuthRequest, res: Response) => {
  try {
    // Enforce configurable end-of-day auto-close rules immediately on read
    if (req.user?.restaurantId) {
      await sweepRestaurantOpenOrders(req.user.restaurantId).catch((err) => {
        console.warn('[getActiveOrders] Auto-close sweep skipped:', (err as Error)?.message || err);
      });
    }

    const query = getBaseQuery(req);
    query.status = { $in: ['OPEN', 'BILLED', 'PAID'] };
    if (req.user?.role === UserRole.WAITER) {
      query.waiterId = req.user.userId;
    }

    const orders = await Order.find(query).sort({ createdAt: -1 }).limit(500).lean();
    return res.json(orders);
  } catch (error) {
    return res.status(500).json({ error: 'Server error' });
  }
};

export const getAllOrders = async (req: AuthRequest, res: Response) => {
  try {
    const { status, type, dateFrom, dateTo, search, page = '1', limit = '50' } = req.query as any;

    const query: any = getBaseQuery(req);
    if (req.user?.role === UserRole.WAITER) {
      query.waiterId = req.user.userId;
    }

    if (typeof status === 'string' && status.trim() && status !== 'all') query.status = status.trim();
    if (type === 'online') query.isOnlineOrder = true;
    if (type === 'dine-in') query.isOnlineOrder = { $ne: true };
    if (type === 'takeaway') query.tableNumber = 'TAKEAWAY';

    if (dateFrom || dateTo) {
      const outletCtx = await resolveOutletContext(req.user!.restaurantId!, req.user!.branchId?.toString() || null);
      query.createdAt = {};
      if (dateFrom) {
        if (isNaN(Date.parse(String(dateFrom)))) return res.status(400).json({ error: 'Invalid dateFrom' });
        query.createdAt.$gte = getZonedDayRange(String(dateFrom), outletCtx.timezone).start;
      }
      if (dateTo) {
        if (isNaN(Date.parse(String(dateTo)))) return res.status(400).json({ error: 'Invalid dateTo' });
        query.createdAt.$lte = getZonedDayRange(String(dateTo), outletCtx.timezone).end;
      }
    }

    if (typeof search === 'string' && search.trim()) {
      const escapedSearch = escapeRegex(search.trim());
      query.$or = [
        { tableNumber: { $regex: escapedSearch, $options: 'i' } },
        { waiterName: { $regex: escapedSearch, $options: 'i' } },
        { customerName: { $regex: escapedSearch, $options: 'i' } },
        { customerPhone: { $regex: escapedSearch, $options: 'i' } },
      ];
    }

    const pageNum = Math.max(1, parseInt(String(page), 10) || 1);
    const limitNum = Math.min(200, Math.max(1, parseInt(String(limit), 10) || 50));
    const skip = (pageNum - 1) * limitNum;
    const [orders, total] = await Promise.all([
      Order.find(query)
        .populate('branchId', 'name')
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limitNum)
        .lean(),
      Order.countDocuments(query),
    ]);

    return res.json({ orders, total, page: pageNum, limit: limitNum });
  } catch (error) {
    return res.status(500).json({ error: 'Server error' });
  }
};

export const getOrderDetails = async (req: AuthRequest, res: Response) => {
  try {
    const { id } = req.params;
    const restaurantId = req.user!.restaurantId;

    if (!id || !mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ error: 'Invalid order ID' });
    }

    const query: any = { _id: id, restaurantId };
    if (req.user!.branchId) {
      query.branchId = req.user!.branchId;
    }

    const order = await Order.findOne(query)
      .populate('branchId', 'name address contactNumber')
      .populate('tableId', 'number name section')
      .lean();

    if (!order) {
      return res.status(404).json({ error: 'Order not found' });
    }

    assertWaiterCanAccessOrder(req, order, { restrictCompletedForOtherWaiter: true });

    const [invoice, kots] = await Promise.all([
      Invoice.findOne({ orderId: order._id, restaurantId }).lean(),
      KOT.find({ orderId: order._id, restaurantId }).sort({ createdAt: 1 }).lean(),
    ]);

    return res.json({ order, invoice, kots });
  } catch (error) {
    if (error instanceof AppError) {
      return res.status(error.statusCode).json({ error: error.message, code: error.errorCode });
    }
    console.error('getOrderDetails error:', error);
    return res.status(500).json({ error: 'Server error' });
  }
};

async function dispatchKOTForOrderItems(restaurantId: any, order: any, itemsToSend: any[]) {
  const menuItemsOnly = itemsToSend.filter((i: any) => i.menuItemId && !(i as any).isRetailItem);
  if (menuItemsOnly.length === 0) return null;

  const menuItemIds = menuItemsOnly
    .map((i: any) => i.menuItemId)
    .filter((id: any) => id && mongoose.Types.ObjectId.isValid(id.toString()));

  const dbMenuItems = await MenuItem.find({ _id: { $in: menuItemIds }, restaurantId })
    .select('categoryId')
    .lean();
  const categoryIds = dbMenuItems.map((m) => m.categoryId);
  const categories = await MenuCategory.find({ _id: { $in: categoryIds }, restaurantId })
    .select('station')
    .lean();
  const menuItemMap = new Map(dbMenuItems.map((m) => [m._id.toString(), m]));
  const categoryMap = new Map(categories.map((c) => [c._id.toString(), c]));

  const kot = await KOT.create({
    restaurantId,
    branchId: order.branchId,
    orderId: order._id,
    tableNumber: order.tableNumber,
    waiterName: order.waiterName,
    items: menuItemsOnly.map((i: any) => {
      const menuItem = menuItemMap.get(i.menuItemId!.toString());
      const category = menuItem?.categoryId ? categoryMap.get(menuItem.categoryId.toString()) : undefined;
      return {
        orderItemId: i._id,
        menuItemId: i.menuItemId,
        categoryId: menuItem?.categoryId || new mongoose.Types.ObjectId(),
        station: category?.station || 'General',
        name: i.name,
        variantName: i.variantName,
        quantity: i.quantity,
        notes: i.notes,
        status: 'PENDING',
      };
    }),
  });

  emitToRoom(`restaurant_${restaurantId}_branch_${order.branchId}`, 'kot_created', kot);
  return kot;
}

export const createOrder = async (req: AuthRequest, res: Response) => {
  try {
    const { tableId, items, sendToKitchen, guestCount, customerName, customerPhone } = req.body;
    const restaurantId = req.user!.restaurantId;
    const branchId = getCreateBranchId(req);
    if (!branchId) return res.status(400).json({ error: 'Branch ID is required' });
    if (!tableId || !mongoose.Types.ObjectId.isValid(String(tableId))) {
      return res.status(400).json({ error: 'Valid tableId is required' });
    }

    const table = await Table.findOne({ _id: tableId, restaurantId, branchId });
    if (!table) return res.status(404).json({ error: 'Table not found' });

    const existingActiveOrder = await Order.findOne({
      tableId,
      restaurantId,
      status: { $in: ACTIVE_TABLE_LOCK_STATUSES },
    })
      .select('_id status waiterId waiterName')
      .lean();
    if (existingActiveOrder) {
      if (
        req.user?.role === UserRole.WAITER &&
        existingActiveOrder.waiterId &&
        String(existingActiveOrder.waiterId) !== String(req.user.userId)
      ) {
        return res.status(409).json({
          error: `Table ${table.number} is currently locked by ${existingActiveOrder.waiterName || 'another waiter'}. Wait until that order is completed.`,
          code: 'TABLE_LOCKED_BY_OTHER_WAITER',
        });
      }
      return res.status(409).json({
        error: 'Table already has an active order; add items to it instead',
        existingOrderId: existingActiveOrder._id,
      });
    }

    if (table.status === 'OCCUPIED') {
      return res.status(409).json({
        error: `Table ${table.number} is currently occupied.`,
        code: 'TABLE_OCCUPIED',
      });
    }

    const shouldSendKOT = sendToKitchen === true;

    // Server-side price & GST validation from catalog
    const validatedItems = await resolveCatalogItems(
      restaurantId!,
      branchId?.toString(),
      items,
      { allowCustomItems: false, defaultSentToKitchen: shouldSendKOT }
    );

    const totalAmountINR = +validatedItems
      .reduce((sum, item) => sum + item.priceAtOrderTime * item.quantity, 0)
      .toFixed(2);

    const cleanCustomerName =
      typeof customerName === 'string' && customerName.trim() ? customerName.trim() : undefined;
    const cleanCustomerPhone =
      typeof customerPhone === 'string' && customerPhone.trim() ? customerPhone.trim() : undefined;

    // Atomically lock the table before creating the order so two concurrent waiters cannot double-book it
    const claimedPrevTable = await Table.findOneAndUpdate(
      {
        _id: tableId,
        restaurantId,
        branchId,
        status: { $in: ['AVAILABLE', 'RESERVED'] },
        $or: [{ currentOrderId: null }, { currentOrderId: { $exists: false } }],
      },
      { $set: { status: 'OCCUPIED', seatedAt: new Date() } },
      { new: false }
    );

    if (!claimedPrevTable) {
      const raceOrder = await Order.findOne({
        tableId,
        restaurantId,
        status: { $in: ACTIVE_TABLE_LOCK_STATUSES },
      })
        .select('_id waiterId waiterName')
        .lean();
      if (
        raceOrder &&
        req.user?.role === UserRole.WAITER &&
        raceOrder.waiterId &&
        String(raceOrder.waiterId) !== String(req.user.userId)
      ) {
        return res.status(409).json({
          error: `Table ${table.number} was just taken by ${raceOrder.waiterName || 'another waiter'}.`,
          code: 'TABLE_LOCKED_BY_OTHER_WAITER',
        });
      }
      return res.status(409).json({
        error: `Table ${table.number} is no longer available`,
        existingOrderId: raceOrder?._id,
      });
    }

    let order;
    try {
      order = await Order.create({
        restaurantId,
        branchId,
        tableId,
        tableNumber: table.number,
        waiterId: req.user!.userId,
        waiterName: req.user!.name || 'Waiter',
        ...(guestCount !== undefined ? { guestCount } : {}),
        ...(cleanCustomerName ? { customerName: cleanCustomerName } : {}),
        ...(cleanCustomerPhone ? { customerPhone: cleanCustomerPhone } : {}),
        items: validatedItems,
        totalAmountINR,
      });

      await Table.updateOne(
        { _id: tableId, restaurantId },
        { $set: { status: 'OCCUPIED', currentOrderId: order._id } }
      );
    } catch (createErr) {
      await Table.updateOne(
        { _id: tableId, restaurantId },
        {
          $set: { status: claimedPrevTable.status },
          $unset: { currentOrderId: '', seatedAt: '' },
        }
      ).catch(() => {});
      throw createErr;
    }

    const updatedTable = await Table.findById(tableId).lean();

    if (shouldSendKOT) {
      await dispatchKOTForOrderItems(restaurantId, order, order.items);
    }

    await clearAnalyticsCache(restaurantId);

    emitToRoom(`restaurant_${restaurantId}_branch_${branchId}`, 'table_update', {
      type: 'ORDER_STARTED',
      table: updatedTable || table,
    });
    emitToRoom(`restaurant_${restaurantId}_branch_${branchId}`, 'order_update', { type: 'NEW_ORDER', order });

    return res.status(201).json(order);
  } catch (error) {
    if (error instanceof AppError) return res.status(error.statusCode).json({ error: error.message, code: error.errorCode });
    return res.status(500).json({ error: 'Server error' });
  }
};

export const addItemsToOrder = async (req: AuthRequest, res: Response) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ error: 'Invalid order ID' });
    }
    const { items, sendToKitchen, guestCount, customerName, customerPhone } = req.body;
    const query = getBaseQuery(req);
    query._id = req.params.id;
    const order = await Order.findOne(query);
    
    if (!order) return res.status(404).json({ error: 'Order not found' });
    assertWaiterCanAccessOrder(req, order);
    if (order.status === 'CANCELLED' || order.status === 'COMPLETED' || order.status === 'PAID') {
      return res.status(400).json({ error: `Cannot add items to a ${order.status.toLowerCase()} order` });
    }

    const shouldSendKOT = sendToKitchen === true;

    const formattedItems = await resolveCatalogItems(
      req.user!.restaurantId!,
      order.branchId?.toString(),
      items,
      { allowCustomItems: false, defaultSentToKitchen: shouldSendKOT }
    );

    const newItemsAmount = +formattedItems
      .reduce((sum, item) => sum + item.priceAtOrderTime * item.quantity, 0)
      .toFixed(2);
    order.totalAmountINR = +(order.totalAmountINR + newItemsAmount).toFixed(2);
    if (order.status === 'BILLED') {
      // Guest ordered more after provisional bill was printed — reopen running order until paid
      order.status = 'OPEN';
    }
    if (guestCount !== undefined) {
      order.guestCount = guestCount;
    }
    if (typeof customerName === 'string' && customerName.trim()) {
      order.customerName = customerName.trim();
    }
    if (typeof customerPhone === 'string' && customerPhone.trim()) {
      order.customerPhone = customerPhone.trim();
    }
    const prevLength = order.items.length;
    order.items.push(...(formattedItems as any));
    
    await order.save();

    if (shouldSendKOT) {
      const newlyAppended = order.items.slice(prevLength);
      await dispatchKOTForOrderItems(req.user!.restaurantId!, order, newlyAppended);
    }

    await clearAnalyticsCache(req.user!.restaurantId);

    const room = order.branchId
      ? `restaurant_${req.user!.restaurantId}_branch_${order.branchId}`
      : `restaurant_${req.user!.restaurantId}`;
    emitToRoom(room, 'order_update', { type: 'ITEMS_ADDED', order });

    return res.json(order);
  } catch (error) {
    if (error instanceof AppError) return res.status(error.statusCode).json({ error: error.message });
    return res.status(500).json({ error: 'Server error' });
  }
};

function getOrderRoom(restaurantId: any, branchId?: any): string {
  return branchId
    ? `restaurant_${restaurantId}_branch_${branchId}`
    : `restaurant_${restaurantId}`;
}

async function loadMutableUnsentOrderItem(req: AuthRequest) {
  if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
    throw new AppError('Invalid order ID', 400, 'INVALID_ORDER_ID');
  }
  if (!mongoose.Types.ObjectId.isValid(req.params.itemId)) {
    throw new AppError('Invalid item ID', 400, 'INVALID_ITEM_ID');
  }
  const query = getBaseQuery(req);
  query._id = req.params.id;
  const order = await Order.findOne(query);
  if (!order) {
    throw new AppError('Order not found', 404, 'ORDER_NOT_FOUND');
  }
  assertWaiterCanAccessOrder(req, order);
  if (order.status !== 'OPEN' && order.status !== 'BILLED') {
    throw new AppError(`Cannot modify items of a ${order.status.toLowerCase()} order`, 400, 'INVALID_ORDER_STATUS');
  }
  const itemIdx = order.items.findIndex((i: any) => i._id?.toString() === req.params.itemId);
  if (itemIdx === -1) {
    throw new AppError('Order item not found', 404, 'ITEM_NOT_FOUND');
  }
  const item = order.items[itemIdx];
  if (item.sentToKitchen) {
    throw new AppError('Cannot modify or remove an item already sent to kitchen', 400, 'ALREADY_SENT_TO_KITCHEN');
  }
  return { order, itemIdx, item };
}

function recalculateOrderTotal(order: any): number {
  const total = +order.items
    .reduce((sum: number, i: any) => sum + Number(i.priceAtOrderTime || 0) * Number(i.quantity || 0), 0)
    .toFixed(2);
  order.totalAmountINR = total;
  return total;
}

export const updateOrderItem = async (req: AuthRequest, res: Response) => {
  try {
    const { order, item } = await loadMutableUnsentOrderItem(req);
    const { quantity, notes } = req.body;

    if (quantity !== undefined) {
      item.quantity = Number(quantity);
    }
    if (notes !== undefined) {
      item.notes = typeof notes === 'string' ? notes.trim().slice(0, 500) : undefined;
    }

    recalculateOrderTotal(order);
    await order.save();
    await clearAnalyticsCache(req.user!.restaurantId);

    emitToRoom(getOrderRoom(req.user!.restaurantId, order.branchId), 'order_update', {
      type: 'ITEMS_UPDATED',
      order,
    });

    return res.json(order);
  } catch (error) {
    if (error instanceof AppError) return res.status(error.statusCode).json({ error: error.message });
    return res.status(500).json({ error: 'Server error' });
  }
};

export const removeOrderItem = async (req: AuthRequest, res: Response) => {
  try {
    const { order, itemIdx } = await loadMutableUnsentOrderItem(req);

    order.items.splice(itemIdx, 1);
    recalculateOrderTotal(order);
    await order.save();
    await clearAnalyticsCache(req.user!.restaurantId);

    emitToRoom(getOrderRoom(req.user!.restaurantId, order.branchId), 'order_update', {
      type: 'ITEMS_UPDATED',
      order,
    });

    return res.json(order);
  } catch (error) {
    if (error instanceof AppError) return res.status(error.statusCode).json({ error: error.message });
    return res.status(500).json({ error: 'Server error' });
  }
};

export const requestBill = async (req: AuthRequest, res: Response) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ error: 'Invalid order ID' });
    }
    const query = getBaseQuery(req);
    query._id = req.params.id;
    const order = await Order.findOne(query);
    if (!order) return res.status(404).json({ error: 'Order not found' });
    assertWaiterCanAccessOrder(req, order);
    if (order.status !== 'OPEN') {
      return res.status(400).json({ error: `Cannot request bill for an order with status ${order.status}` });
    }

    order.billRequested = true;
    order.billRequestedAt = new Date();
    order.billRequestedBy = req.user!.name || 'Waiter';
    await order.save();

    const room = getOrderRoom(req.user!.restaurantId, order.branchId);
    emitToRoom(room, 'order_update', { type: 'BILL_REQUESTED', order });
    emitToRoom(room, 'waiter_notification', {
      type: 'BILL_REQUESTED',
      orderId: order._id,
      tableId: order.tableId,
      tableNumber: order.tableNumber,
      waiterId: order.waiterId,
      waiterName: order.billRequestedBy,
      branchId: order.branchId,
      message: `Bill requested for Table ${order.tableNumber}`,
    });

    return res.json({ success: true, order });
  } catch (error) {
    if (error instanceof AppError) return res.status(error.statusCode).json({ error: error.message, code: error.errorCode });
    console.error('requestBill error:', error);
    return res.status(500).json({ error: 'Server error' });
  }
};

export const transferOrderTable = async (req: AuthRequest, res: Response) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ error: 'Invalid order ID' });
    }
    const { targetTableId } = req.body;
    if (!targetTableId || !mongoose.Types.ObjectId.isValid(String(targetTableId))) {
      return res.status(400).json({ error: 'Valid targetTableId is required' });
    }

    const query = getBaseQuery(req);
    query._id = req.params.id;
    const order = await Order.findOne(query);
    if (!order) return res.status(404).json({ error: 'Order not found' });
    assertWaiterCanAccessOrder(req, order);
    if (order.status === 'CANCELLED' || order.status === 'COMPLETED' || order.status === 'PAID') {
      return res.status(400).json({ error: `Cannot transfer a ${order.status.toLowerCase()} order` });
    }

    const activeOrderOnTarget = await Order.exists({
      tableId: targetTableId,
      restaurantId: req.user!.restaurantId,
      status: { $in: ACTIVE_TABLE_LOCK_STATUSES },
    });
    if (activeOrderOnTarget) {
      return res.status(409).json({ error: 'Target table already has an active order' });
    }

    const targetTable = await Table.findOneAndUpdate(
      {
        _id: targetTableId,
        restaurantId: req.user!.restaurantId,
        ...(order.branchId ? { branchId: order.branchId } : {}),
        status: { $in: ['AVAILABLE', 'RESERVED'] },
        $or: [{ currentOrderId: null }, { currentOrderId: { $exists: false } }],
      },
      {
        $set: {
          status: 'OCCUPIED',
          currentOrderId: order._id as any,
          seatedAt: (order as any).createdAt || new Date(),
        },
      },
      { new: true }
    );
    if (!targetTable) {
      return res.status(409).json({ error: 'Target table is unavailable or already occupied' });
    }

    const previousTableId = order.tableId;
    order.tableId = targetTable._id as any;
    order.tableNumber = targetTable.number;
    await order.save();

    await KOT.updateMany(
      { orderId: order._id, restaurantId: req.user!.restaurantId },
      { $set: { tableNumber: targetTable.number } }
    );

    if (previousTableId) {
      await Table.findOneAndUpdate(
        { _id: previousTableId, restaurantId: req.user!.restaurantId },
        { $set: { status: 'AVAILABLE' }, $unset: { currentOrderId: '', seatedAt: '' } }
      );
    }

    const room = order.branchId
      ? `restaurant_${req.user!.restaurantId}_branch_${order.branchId}`
      : `restaurant_${req.user!.restaurantId}`;

    emitToRoom(room, 'table_update', { type: 'TABLE_TRANSFERRED', targetTable, previousTableId });
    emitToRoom(room, 'order_update', { type: 'ORDER_TRANSFERRED', order });

    return res.json({ success: true, order, targetTable });
  } catch (error) {
    if (error instanceof AppError) return res.status(error.statusCode).json({ error: error.message, code: error.errorCode });
    console.error('transferOrderTable error:', error);
    return res.status(500).json({ error: 'Server error' });
  }
};

export const completeOrder = async (req: AuthRequest, res: Response) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ error: 'Invalid order ID' });
    }
    const query = getBaseQuery(req);
    query._id = req.params.id;
    const order = await Order.findOne(query);
    if (!order) return res.status(404).json({ error: 'Order not found' });
    assertWaiterCanAccessOrder(req, order);
    if (order.status === 'CANCELLED') {
      return res.status(400).json({ error: 'Cannot complete a cancelled order' });
    }

    order.status = 'COMPLETED';
    await order.save();
    await clearAnalyticsCache(req.user!.restaurantId);

    const room = order.branchId
      ? `restaurant_${req.user!.restaurantId}_branch_${order.branchId}`
      : `restaurant_${req.user!.restaurantId}`;
      
    emitToRoom(room, 'order_update', { type: 'ORDER_COMPLETED', orderId: order._id });
    
    return res.json(order);
  } catch (error) {
    if (error instanceof AppError) return res.status(error.statusCode).json({ error: error.message, code: error.errorCode });
    return res.status(500).json({ error: 'Server error' });
  }
};

export const cancelOrder = async (req: AuthRequest, res: Response) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ error: 'Invalid order ID' });
    }
    const query = getBaseQuery(req);
    query._id = req.params.id;
    const order = await Order.findOne(query);
    if (!order) return res.status(404).json({ error: 'Order not found' });
    assertWaiterCanAccessOrder(req, order);
    if (order.status === 'PAID' || order.status === 'COMPLETED') {
      return res.status(400).json({ error: 'Cannot cancel a paid or completed order' });
    }

    order.status = 'CANCELLED';
    await order.save();
    await reverseOrderLoyaltyAndOffers({
      restaurantId: req.user!.restaurantId as string,
      orderId: order._id.toString(),
      actorUserId: req.user!.userId?.toString(),
      reason: 'Order cancelled',
    });
    await clearAnalyticsCache(req.user!.restaurantId);

    await KOT.updateMany(
      { orderId: order._id, restaurantId: req.user!.restaurantId, status: { $ne: 'COMPLETED' } },
      { $set: { status: 'COMPLETED' } }
    );

    if (order.tableId) {
      await Table.findOneAndUpdate(
        { _id: order.tableId, restaurantId: req.user!.restaurantId, currentOrderId: order._id },
        { $set: { status: 'AVAILABLE' }, $unset: { currentOrderId: '', seatedAt: '' } }
      );
    }

    const room = order.branchId
      ? `restaurant_${req.user!.restaurantId}_branch_${order.branchId}`
      : `restaurant_${req.user!.restaurantId}`;

    emitToRoom(room, 'order_update', { type: 'ORDER_CANCELLED', orderId: order._id, order });
    if (order.isOnlineOrder && order.externalOrderId) {
      emitToRoom(room, 'delivery_order_cancelled', { externalOrderId: order.externalOrderId, orderId: order._id });
    }

    return res.json({ success: true, order });
  } catch (error) {
    if (error instanceof AppError) return res.status(error.statusCode).json({ error: error.message, code: error.errorCode });
    return res.status(500).json({ error: 'Server error' });
  }
};

export const reverseOrderLoyalty = async (req: AuthRequest, res: Response) => {
  try {
    const orderId = String(req.params.id || '');
    if (!mongoose.Types.ObjectId.isValid(orderId)) {
      return res.status(400).json({ error: 'Invalid order id' });
    }
    const baseQuery = getBaseQuery(req);
    const order = await Order.findOne({ _id: orderId, ...baseQuery });
    if (!order) {
      return res.status(404).json({ error: 'Order not found' });
    }

    const reasonRaw = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';
    const reason = reasonRaw.slice(0, 300) || 'Admin external refund/dispute reversal';

    const result = await reverseOrderLoyaltyAndOffers({
      restaurantId: order.restaurantId.toString(),
      orderId: order._id.toString(),
      actorUserId: req.user!.userId?.toString(),
      reason,
    });

    await AuditLog.create({
      restaurantId: order.restaurantId,
      actorUserId: new mongoose.Types.ObjectId(req.user!.userId),
      action: 'ORDER_LOYALTY_REVERSED',
      targetType: 'ORDER',
      targetId: order._id,
      metadata: {
        reason,
        loyaltyReversedCount: result.loyaltyReversed.reversedCount,
        loyaltyNetDelta: result.loyaltyReversed.netPointsDelta,
        couponReleased: result.couponReleased.released,
        voucherReleased: result.voucherReleased.released,
        stampsReversed: result.stampsReversed.reversedEntries,
        walletReversedPaise: result.walletSpendReversed.reversedPaise,
      },
      at: new Date(),
    });

    await clearAnalyticsCache(order.restaurantId);
    return res.json({ success: true, orderId: order._id, result });
  } catch (error) {
    return res.status(500).json({ error: 'Server error' });
  }
};

export const createTakeawayOrder = async (req: AuthRequest, res: Response) => {
  try {
    const { items, customerName, customerPhone, sendToKitchen } = req.body;
    const shouldSendToKitchen = sendToKitchen !== false && sendToKitchen !== 'false';
    const restaurantId = req.user!.restaurantId;
    const branchId = getCreateBranchId(req); // undefined is OK for OWNER role

    const hasMenuItems = Array.isArray(items) && items.length > 0;
    const hasRetailItems = Array.isArray(req.body.retailItems) && req.body.retailItems.length > 0;
    if (!hasMenuItems && !hasRetailItems) {
      return res.status(400).json({ error: 'At least one item is required' });
    }

    return await withIdempotency(req, res, 'takeaway_order', async () => {
      const menuItemsInput = hasMenuItems ? items : [];
      const retailItemsInput = (hasRetailItems ? req.body.retailItems : []).map((r: any) => ({
        ...r,
        retailItemId: r.retailItemId || r._id,
        isRetailItem: true,
      }));

      const formattedItems = await resolveCatalogItems(
        restaurantId!,
        branchId?.toString(),
        [...menuItemsInput, ...retailItemsInput],
        { allowCustomItems: true, defaultSentToKitchen: shouldSendToKitchen }
      );

      const totalAmountINR = +formattedItems
        .reduce((sum, item) => sum + item.priceAtOrderTime * item.quantity, 0)
        .toFixed(2);

      const order = await Order.create({
        restaurantId,
        ...(branchId ? { branchId } : {}),
        // Takeaway orders have no table — use null/undefined instead of a fake ObjectId
        tableNumber: 'TAKEAWAY',
        waiterId: req.user!.userId,
        waiterName: req.user!.name || 'Staff',
        items: formattedItems,
        totalAmountINR,
        customerName,
        customerPhone,
        status: 'OPEN',
        isOnlineOrder: false,
      });

      // Create KOT only for real menu items and only when sendToKitchen is enabled
      const menuItems = formattedItems.filter((item: any) => !!item.menuItemId);
      if (shouldSendToKitchen && menuItems.length > 0) {
        const menuItemIds = menuItems.map((i: any) => i.menuItemId).filter((id: any) => id && mongoose.Types.ObjectId.isValid(id));
        
        const dbMenuItems = await MenuItem.find({ _id: { $in: menuItemIds } }).select('categoryId').lean();
        const categoryIds = dbMenuItems.map(m => m.categoryId);
        const categories = await MenuCategory.find({ _id: { $in: categoryIds } }).select('station').lean();
        const menuItemMap = new Map(dbMenuItems.map(m => [m._id.toString(), m]));
        const categoryMap = new Map(categories.map(c => [c._id.toString(), c]));

        const kotItems = menuItems.map((item: any) => {
          const menuItem = menuItemMap.get(item.menuItemId.toString());
          const category = menuItem?.categoryId ? categoryMap.get(menuItem.categoryId.toString()) : undefined;
          return {
            orderItemId: item._id,
            menuItemId: mongoose.Types.ObjectId.isValid(item.menuItemId) ? item.menuItemId : new mongoose.Types.ObjectId(),
            categoryId: menuItem?.categoryId || new mongoose.Types.ObjectId(),
            station: category?.station || 'General',
            name: item.name,
            variantName: item.variantName,
            quantity: item.quantity,
            status: 'PENDING',
          };
        });

        const newKOT = new KOT({
          restaurantId: order.restaurantId,
          branchId: order.branchId,
          orderId: order._id,
          tableNumber: order.tableNumber,
          waiterName: order.waiterName,
          isOnlineOrder: false,
          customerName: order.customerName,
          items: kotItems,
          status: 'PENDING',
        });
        await newKOT.save();

        const room = branchId
          ? `restaurant_${restaurantId}_branch_${branchId}`
          : `restaurant_${restaurantId}`;
        emitToRoom(room, 'kot_created', newKOT);
      }

      await clearAnalyticsCache(restaurantId);

      const room = branchId
        ? `restaurant_${restaurantId}_branch_${branchId}`
        : `restaurant_${restaurantId}`;
      emitToRoom(room, 'order_update', { type: 'NEW_ORDER', order });

      return { statusCode: 201, body: order };
    });
  } catch (error) {
    if (error instanceof AppError) return res.status(error.statusCode).json({ error: error.message });
    console.error('Error creating takeaway order:', error);
    return res.status(500).json({ error: 'Server error' });
  }
};

export const generateKOT = async (req: AuthRequest, res: Response) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ error: 'Invalid order ID' });
    }
    const { itemIds } = req.body; // Array of orderItem _ids to send
    if (!Array.isArray(itemIds) || itemIds.length === 0) {
      return res.status(400).json({ error: 'itemIds array is required' });
    }
    const query = getBaseQuery(req);
    query._id = req.params.id;
    const order = await Order.findOne(query);
    
    if (!order) return res.status(404).json({ error: 'Order not found' });
    assertWaiterCanAccessOrder(req, order);

    const itemsToSend = order.items.filter(i => itemIds.includes(i._id.toString()) && !i.sentToKitchen && !(i as any).isRetailItem);
    if (itemsToSend.length === 0) return res.status(400).json({ error: 'No valid items to send to kitchen (retail items are excluded)' });

    // Mark items as sent
    order.items.forEach(i => {
      if (itemIds.includes(i._id.toString())) {
        i.sentToKitchen = true;
      }
    });
    await order.save();

    // Fetch menu items to get category/station
    const menuItemIds = itemsToSend.map(i => i.menuItemId!);
    
    const menuItems = await MenuItem.find({ _id: { $in: menuItemIds }, restaurantId: req.user!.restaurantId }).select('categoryId').lean();
    const categoryIds = menuItems.map(m => m.categoryId);
    const categories = await MenuCategory.find({ _id: { $in: categoryIds }, restaurantId: req.user!.restaurantId }).select('station').lean();
    const menuItemMap = new Map(menuItems.map(m => [m._id.toString(), m]));
    const categoryMap = new Map(categories.map(c => [c._id.toString(), c]));

    const kot = await KOT.create({
      restaurantId: req.user!.restaurantId,
      branchId: order.branchId,
      orderId: order._id,
      tableNumber: order.tableNumber,
      waiterName: order.waiterName,
      items: itemsToSend.map(i => {
        const menuItem = menuItemMap.get(i.menuItemId!.toString());
        const category = menuItem?.categoryId ? categoryMap.get(menuItem.categoryId.toString()) : undefined;
        return {
          orderItemId: i._id,
          menuItemId: i.menuItemId,
          categoryId: menuItem?.categoryId || new mongoose.Types.ObjectId(),
          station: category?.station || 'General',
          name: i.name,
          variantName: i.variantName,
          quantity: i.quantity,
          notes: i.notes,
          status: 'PENDING'
        };
      }),
    });

    emitToRoom(`restaurant_${req.user!.restaurantId}_branch_${order.branchId}`, 'kot_created', kot);
    emitToRoom(`restaurant_${req.user!.restaurantId}_branch_${order.branchId}`, 'order_update', { type: 'KOT_SENT', order });

    return res.status(201).json(kot);
  } catch (error) {
    if (error instanceof AppError) return res.status(error.statusCode).json({ error: error.message, code: error.errorCode });
    console.error(error);
    return res.status(500).json({ error: 'Server error' });
  }
};
