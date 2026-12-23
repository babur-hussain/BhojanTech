import mongoose from 'mongoose';
import { Order } from '../models/Order';
import { Table } from '../models/Table';
import { KOT } from '../models/KOT';
import { Restaurant, IAutoCloseSettings } from '../models/Restaurant';
import { DEFAULT_AUTO_CLOSE_SETTINGS } from '../controllers/restaurant.controller';
import { clearAnalyticsCache } from '../controllers/analytics.controller';
import { mostRecentZonedOccurrence } from '../utils/timezoneDate';
import { emitToRoom } from '../utils/socket';

function parseHHmm(val: unknown, fallbackHH: number, fallbackMM: number): { hh: number; mm: number } {
  if (typeof val === 'string') {
    const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(val.trim());
    if (m) return { hh: Number(m[1]), mm: Number(m[2]) };
  }
  return { hh: fallbackHH, mm: fallbackMM };
}

function getRoom(restaurantId: string, branchId?: unknown): string {
  const bId = branchId ? String(branchId) : '';
  return bId ? `restaurant_${restaurantId}_branch_${bId}` : `restaurant_${restaurantId}`;
}

/**
 * Computes the effective auto-close cutoff timestamp for a restaurant's settings and closes
 * eligible open orders, freeing linked tables and clearing lingering KOTs from Kitchen Display.
 */
const SWEEP_THROTTLE_MS = 60_000;
const lastSweepAt = new Map<string, number>();

export async function sweepRestaurantOpenOrders(
  restaurantId: string | mongoose.Types.ObjectId,
  settingsInput?: Partial<IAutoCloseSettings> | null,
  now: Date = new Date()
): Promise<number> {
  const ridStr = restaurantId.toString();
  if (!settingsInput) {
    const prev = lastSweepAt.get(ridStr) || 0;
    if (now.getTime() - prev < SWEEP_THROTTLE_MS) {
      return 0;
    }
    if (lastSweepAt.size > 5000) lastSweepAt.clear();
    lastSweepAt.set(ridStr, now.getTime());
  }
  let mergedSettings: IAutoCloseSettings = {
    ...DEFAULT_AUTO_CLOSE_SETTINGS,
    ...(settingsInput || {}),
  };

  let outletTimezone = 'Asia/Kolkata';
  if (!settingsInput) {
    const rest = await Restaurant.findById(ridStr).select('autoCloseSettings timezone').lean() as any;
    if (!rest) return 0;
    outletTimezone = rest.timezone || 'Asia/Kolkata';
    mergedSettings = {
      ...DEFAULT_AUTO_CLOSE_SETTINGS,
      ...(rest.autoCloseSettings || {}),
    };
  }

  if (mergedSettings.autoCloseEnabled === false) {
    return 0;
  }

  const storeClose = parseHHmm(mergedSettings.storeCloseTime, 0, 0);
  const finalSweep = parseHHmm(mergedSettings.finalSweepTime, 3, 0);
  const minAgeHours = Number.isFinite(Number(mergedSettings.firstSweepMinAgeHours))
    ? Math.max(0, Math.min(24, Number(mergedSettings.firstSweepMinAgeHours)))
    : 2;

  const lastFirstSweepAt = mostRecentZonedOccurrence(now, storeClose.hh, storeClose.mm, outletTimezone);
  const lastFinalSweepAt = mostRecentZonedOccurrence(now, finalSweep.hh, finalSweep.mm, outletTimezone);
  const firstSweepOrderCutoff = new Date(lastFirstSweepAt.getTime() - minAgeHours * 60 * 60 * 1000);

  // An order is eligible if it crossed the first-sweep age threshold at store close OR was open before final sweep.
  const closeCutoff = new Date(Math.max(firstSweepOrderCutoff.getTime(), lastFinalSweepAt.getTime()));

  const staleOrders = await Order.find({
    restaurantId: ridStr,
    status: { $in: ['OPEN', 'BILLED', 'PAID'] },
    createdAt: { $lte: closeCutoff },
  })
    .select('_id branchId tableId tableNumber')
    .lean();

  const orderIds = staleOrders.map((o) => o._id);

  if (staleOrders.length > 0) {
    await Order.updateMany(
      { _id: { $in: orderIds }, status: { $in: ['OPEN', 'BILLED', 'PAID'] } },
      { $set: { status: 'COMPLETED' } }
    );

    await Table.updateMany(
      { restaurantId: ridStr, currentOrderId: { $in: orderIds } },
      { $set: { status: 'AVAILABLE', currentOrderId: null, seatedAt: null } }
    );
  }

  // Also sweep active KOTs tied to closed orders OR any orphaned/historical KOTs older than closeCutoff
  const kotOrFilter: Record<string, any>[] = [{ createdAt: { $lte: closeCutoff } }];
  if (orderIds.length > 0) {
    kotOrFilter.push({ orderId: { $in: orderIds } });
  }

  const openKots = await KOT.find({
    restaurantId: ridStr,
    status: { $in: ['PENDING', 'PREPARING', 'READY'] },
    $or: kotOrFilter,
  })
    .select('_id branchId orderId')
    .lean();

  if (openKots.length > 0) {
    await KOT.updateMany(
      { _id: { $in: openKots.map((k) => k._id) } },
      { $set: { status: 'COMPLETED', 'items.$[].status': 'COMPLETED' } }
    );
  }

  if (staleOrders.length === 0 && openKots.length === 0) return 0;

  // Emit real-time updates to connected dashboards, KDS, and tables
  const freedTableRooms = new Set<string>();
  const affectedKotRooms = new Set<string>();

  for (const ord of staleOrders) {
    const room = getRoom(ridStr, ord.branchId);
    emitToRoom(room, 'order_update', {
      type: 'ORDER_COMPLETED',
      orderId: ord._id,
      branchId: ord.branchId,
      autoClosed: true,
    });
    if (ord.tableId) {
      freedTableRooms.add(room);
    }
  }
  for (const room of Array.from(freedTableRooms)) {
    emitToRoom(room, 'table_update', { type: 'TABLE_FREED' });
  }

  if (openKots.length <= 25) {
    for (const kot of openKots) {
      const room = getRoom(ridStr, kot.branchId);
      emitToRoom(room, 'kot_update', {
        type: 'KOT_COMPLETED',
        kotId: kot._id,
        branchId: kot.branchId,
        kot: { _id: kot._id, branchId: kot.branchId, status: 'COMPLETED' },
      });
    }
  } else {
    for (const kot of openKots) {
      affectedKotRooms.add(getRoom(ridStr, kot.branchId));
    }
    for (const room of Array.from(affectedKotRooms)) {
      emitToRoom(room, 'kot_update', { type: 'KOT_REFRESH' });
    }
  }

  if (staleOrders.length > 0) {
    await clearAnalyticsCache(ridStr);
  }

  return staleOrders.length + openKots.length;
}

/**
 * Runs the auto-close sweep across all restaurants that have auto-close enabled.
 */
export async function runAutoCloseSweepAllRestaurants(): Promise<number> {
  const restaurants = await Restaurant.find({
    'autoCloseSettings.autoCloseEnabled': { $ne: false },
  })
    .select('_id autoCloseSettings')
    .lean() as Array<{ _id: mongoose.Types.ObjectId; autoCloseSettings?: IAutoCloseSettings }>;

  let totalClosed = 0;
  const now = new Date();

  for (const restaurant of restaurants) {
    try {
      totalClosed += await sweepRestaurantOpenOrders(
        restaurant._id,
        restaurant.autoCloseSettings,
        now
      );
    } catch (err) {
      console.error(`[AutoClose] Failed sweep for restaurant ${restaurant._id}:`, err);
    }
  }

  if (totalClosed > 0) {
    console.log(`[AutoClose] Automatically closed ${totalClosed} open order(s)`);
  }
  return totalClosed;
}
