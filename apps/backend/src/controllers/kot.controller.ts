import { Response } from 'express';
import { KOT } from '../models/KOT';
import { MenuItem } from '../models/MenuItem';
import { io } from '../index';
import { AuthRequest } from '../middleware/auth.middleware';
import { getBaseQuery } from '../utils/queryHelpers';

export const getActiveKOTs = async (req: AuthRequest, res: Response) => {
  try {
    const query = getBaseQuery(req);
    query.status = { $in: ['PENDING', 'PREPARING', 'READY'] };
    const kots = await KOT.find(query).sort('createdAt').lean();

    // Attach MenuItem.preparationTime for accurate per-item SLA timers on KDS
    const menuItemIds = kots.flatMap((k: any) =>
      (k.items || []).map((i: any) => i.menuItemId).filter(Boolean)
    );
    let prepMap = new Map<string, number>();
    if (menuItemIds.length > 0) {
      const items = await MenuItem.find(
        { _id: { $in: menuItemIds }, restaurantId: req.user!.restaurantId },
        'preparationTime'
      ).lean();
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

export const updateKOTItemStatus = async (req: AuthRequest, res: Response) => {
  try {
    const { kotId, itemId } = req.params;
    const { status } = req.body;

    const kot = await KOT.findOne({ _id: kotId, restaurantId: req.user!.restaurantId });
    if (!kot) return res.status(404).json({ error: 'KOT not found' });

    const item = kot.items.find((i: any) => i._id.toString() === itemId);
    if (!item) return res.status(404).json({ error: 'Item not found' });

    item.status = status;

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
    io.to(room).emit('kot_update', { type: 'ITEM_STATUS_CHANGED', kot });

    return res.json(kot);
  } catch (error) {
    return res.status(500).json({ error: 'Server error' });
  }
};

export const notifyWaiter = async (req: AuthRequest, res: Response) => {
  try {
    const { kotId } = req.params;
    const kot = await KOT.findOne({ _id: kotId, restaurantId: req.user!.restaurantId });
    if (!kot) return res.status(404).json({ error: 'KOT not found' });
    
    // Mark as completed so it clears from the KDS screen
    kot.status = 'COMPLETED';
    kot.items.forEach(item => {
      item.status = 'COMPLETED';
    });
    await kot.save();

    // Real implementation: trigger FCM push notification to the waiter's device using firebase-admin
    const branchId = kot.branchId?.toString() || req.user!.branchId;
    const room = branchId
      ? `restaurant_${req.user!.restaurantId}_branch_${branchId}`
      : `restaurant_${req.user!.restaurantId}`;

    io.to(room).emit('waiter_notification', {
      type: 'KOT_READY',
      kotId
    });
    
    io.to(room).emit('kot_update', {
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

    io.to(room).emit('kot_update', {
      type: 'KOT_RECALLED',
      kot,
    });

    return res.json({ success: true, kot });
  } catch (error) {
    return res.status(500).json({ error: 'Server error' });
  }
};
