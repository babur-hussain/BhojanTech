import { Response } from 'express';
import mongoose from 'mongoose';
import { KOT } from '../models/KOT';
import { Order } from '../models/Order';
import { MenuItem } from '../models/MenuItem';
import { getIO } from '../utils/socket';
import { AuthRequest } from '../middleware/auth.middleware';
import { getBaseQuery } from '../utils/queryHelpers';
import { sweepRestaurantOpenOrders } from '../services/autoCloseOrders.service';
import { dispatchKitchenReadyPush } from '../services/pushNotificationService';

export const getActiveKOTs = async (req: AuthRequest, res: Response) => {
  try {
    if (req.user?.restaurantId) {
      await sweepRestaurantOpenOrders(req.user.restaurantId).catch((err) => {
        console.warn('[getActiveKOTs] Auto-close sweep skipped:', (err as Error)?.message || err);
      });
    }

    const query = getBaseQuery(req);
    query.status = { $in: ['PENDING', 'PREPARING', 'READY'] };
    let kots = await KOT.find(query).sort('createdAt').limit(200).lean();

    // Filter out orphaned KOTs (missing/cancelled order, or completed direct bills with no kitchen-sent items)
    const orderIds = Array.from(new Set(kots.map((k: any) => k.orderId?.toString()).filter(Boolean)));
    let staleUpdatePromise: Promise<any> | null = null;
    if (orderIds.length > 0) {
      const parentOrders = await Order.find({
        _id: { $in: orderIds },
        restaurantId: req.user!.restaurantId,
      })
        .select('_id status items.sentToKitchen')
        .lean();
      const orderMap = new Map(parentOrders.map((o: any) => [o._id.toString(), o]));
      const staleKotIds = kots
        .filter((k: any) => {
          const ordId = k.orderId?.toString();
          if (!ordId) return false;
          const parent = orderMap.get(ordId);
          if (!parent) return true;
          if (parent.status === 'CANCELLED') return true;
          if (
            parent.status === 'COMPLETED' &&
            Array.isArray(parent.items) &&
            parent.items.every((i: any) => !i.sentToKitchen)
          ) {
            return true;
          }
          return false;
        })
        .map((k: any) => k._id);
      if (staleKotIds.length > 0) {
        const staleSet = new Set(staleKotIds.map((id: any) => id.toString()));
        staleUpdatePromise = KOT.updateMany(
          { _id: { $in: staleKotIds } },
          { $set: { status: 'COMPLETED', 'items.$[].status': 'COMPLETED' } }
        );
        kots = kots.filter((k: any) => !staleSet.has(k._id.toString()));
      }
    }

    // Attach MenuItem.preparationTime for accurate per-item SLA timers on KDS
    const menuItemIds = Array.from(
      new Set(
        kots.flatMap((k: any) =>
          (k.items || []).map((i: any) => i.menuItemId?.toString()).filter(Boolean)
        )
      )
    );
    let prepMap = new Map<string, number>();
    const [items] = await Promise.all([
      menuItemIds.length > 0
        ? MenuItem.find(
            { _id: { $in: menuItemIds }, restaurantId: req.user!.restaurantId },
            'preparationTime'
          ).lean()
        : Promise.resolve([]),
      staleUpdatePromise ?? Promise.resolve(),
    ]);
    if (items.length > 0) {
      prepMap = new Map(
        items
          .filter((m: any) => typeof m.preparationTime === 'number' && m.preparationTime > 0)
          .map((m: any) => [m._id.toString(), m.preparationTime])
      );
    }

    const enriched = kots.map((k: any) => ({
      ...k,
      items: (k.items || []).map((item: any) => ({
        ...item,
        preparationTime: item.menuItemId ? prepMap.get(item.menuItemId.toString()) : undefined,
      })),
    }));

    return res.json(enriched);
  } catch (error) {
    return res.status(500).json({ error: 'Server error' });
  }
};

const ALLOWED_KOT_STATUSES = new Set(['PENDING', 'PREPARING', 'READY', 'COMPLETED']);

export const updateKOTItemStatus = async (req: AuthRequest, res: Response) => {
  try {
    const { kotId, itemId } = req.params;
    const { status } = req.body;
    if (!mongoose.Types.ObjectId.isValid(kotId) || !mongoose.Types.ObjectId.isValid(itemId)) {
      return res.status(400).json({ error: 'Invalid KOT or item ID' });
    }
    if (typeof status !== 'string' || !ALLOWED_KOT_STATUSES.has(status)) {
      return res.status(400).json({ error: 'Invalid KOT item status' });
    }

    const kot = await KOT.findOne({ _id: kotId, restaurantId: req.user!.restaurantId });
    if (!kot) return res.status(404).json({ error: 'KOT not found' });

    const item = kot.items.find((i: any) => i._id.toString() === itemId);
    if (!item) return res.status(404).json({ error: 'Item not found' });

    const prevStatus = item.status;
    item.status = status as 'PENDING' | 'PREPARING' | 'READY' | 'COMPLETED';

    // Check if all items are ready
    const allReady = kot.items.every(i => i.status === 'READY');
    if (allReady) {
      kot.status = 'READY';
    } else if (kot.items.some(i => i.status === 'PREPARING' || i.status === 'READY')) {
      kot.status = 'PREPARING';
    }

    await kot.save();

    const branchId = kot.branchId?.toString() || req.user!.branchId;
    const room = branchId
      ? `restaurant_${req.user!.restaurantId}_branch_${branchId}`
      : `restaurant_${req.user!.restaurantId}`;
    getIO()?.to(room).emit('kot_update', { type: 'ITEM_STATUS_CHANGED', kot });

    if (status === 'READY' && prevStatus !== 'READY') {
      const parentOrder = kot.orderId
        ? await Order.findById(kot.orderId).select('tableId waiterId').lean().catch(() => null)
        : null;
      const waiterId = (parentOrder as any)?.waiterId ? String((parentOrder as any).waiterId) : null;
      const readyMessage = `${item.name} is ready for Table ${kot.tableNumber || 'Online'}`;
      getIO()?.to(room).emit('waiter_notification', {
        type: 'KOT_READY',
        kotId: kot._id,
        orderId: kot.orderId,
        tableId: (parentOrder as any)?.tableId,
        tableNumber: kot.tableNumber,
        itemName: item.name,
        waiterId,
        waiterName: kot.waiterName,
        branchId: kot.branchId,
        message: readyMessage,
      });
      dispatchKitchenReadyPush({
        restaurantId: String(req.user!.restaurantId),
        branchId: branchId?.toString() || null,
        kotId: String(kot._id),
        orderId: kot.orderId ? String(kot.orderId) : null,
        tableId: (parentOrder as any)?.tableId ? String((parentOrder as any).tableId) : null,
        tableNumber: kot.tableNumber || null,
        itemName: item.name,
        waiterId,
        waiterName: kot.waiterName || null,
        message: readyMessage,
      }).catch(() => {});
    }

    return res.json(kot);
  } catch (error) {
    return res.status(500).json({ error: 'Server error' });
  }
};

export const notifyWaiter = async (req: AuthRequest, res: Response) => {
  try {
    const { kotId } = req.params;
    if (!mongoose.Types.ObjectId.isValid(kotId)) {
      return res.status(400).json({ error: 'Invalid KOT ID' });
    }
    const kot = await KOT.findOne({ _id: kotId, restaurantId: req.user!.restaurantId });
    if (!kot) return res.status(404).json({ error: 'KOT not found' });
    
    // Mark as completed so it clears from the KDS screen
    kot.status = 'COMPLETED';
    kot.items.forEach(item => {
      item.status = 'COMPLETED';
    });
    await kot.save();

    const branchId = kot.branchId?.toString() || req.user!.branchId;
    const room = branchId
      ? `restaurant_${req.user!.restaurantId}_branch_${branchId}`
      : `restaurant_${req.user!.restaurantId}`;

    const parentOrder = kot.orderId
      ? await Order.findById(kot.orderId).select('tableId waiterId').lean().catch(() => null)
      : null;
    const waiterId = (parentOrder as any)?.waiterId ? String((parentOrder as any).waiterId) : null;
    const readyMessage = `Table ${kot.tableNumber || 'Online'} order is ready to serve`;

    getIO()?.to(room).emit('waiter_notification', {
      type: 'KOT_READY',
      kotId: kot._id,
      orderId: kot.orderId,
      tableId: (parentOrder as any)?.tableId,
      tableNumber: kot.tableNumber,
      waiterId,
      waiterName: kot.waiterName,
      branchId: kot.branchId,
      message: readyMessage,
    });

    dispatchKitchenReadyPush({
      restaurantId: String(req.user!.restaurantId),
      branchId: branchId?.toString() || null,
      kotId: String(kot._id),
      orderId: kot.orderId ? String(kot.orderId) : null,
      tableId: (parentOrder as any)?.tableId ? String((parentOrder as any).tableId) : null,
      tableNumber: kot.tableNumber || null,
      waiterId,
      waiterName: kot.waiterName || null,
      message: readyMessage,
    }).catch(() => {});
    
    getIO()?.to(room).emit('kot_update', {
      type: 'KOT_COMPLETED',
      kot
    });

    return res.json({ success: true, kot });
  } catch (error) {
    return res.status(500).json({ error: 'Server error' });
  }
};

export const recallKOT = async (req: AuthRequest, res: Response) => {
  try {
    const { kotId } = req.params;
    if (!mongoose.Types.ObjectId.isValid(kotId)) {
      return res.status(400).json({ error: 'Invalid KOT ID' });
    }
    const kot = await KOT.findOne({ _id: kotId, restaurantId: req.user!.restaurantId });
    if (!kot) return res.status(404).json({ error: 'KOT not found' });

    kot.status = 'READY';
    kot.items.forEach((item) => {
      if (item.status === 'COMPLETED') {
        item.status = 'READY';
      }
    });
    await kot.save();

    const branchId = kot.branchId?.toString() || req.user!.branchId;
    const room = branchId
      ? `restaurant_${req.user!.restaurantId}_branch_${branchId}`
      : `restaurant_${req.user!.restaurantId}`;

    getIO()?.to(room).emit('kot_update', {
      type: 'KOT_RECALLED',
      kot,
    });

    return res.json({ success: true, kot });
  } catch (error) {
    return res.status(500).json({ error: 'Server error' });
  }
};
