import mongoose, { ClientSession } from 'mongoose';
import { AuthRequest } from '../middleware/auth.middleware';
import { RetailItem } from '../models/RetailItem';
import { StockLog } from '../models/StockLog';
import { AppError } from './AppError';
import { emitToRoom } from './socket';

export interface RetailStockLineInput {
  retailItemId: string;
  quantity: number;
  name?: string;
}

export async function writeRetailStockLog(params: {
  req: AuthRequest;
  item: any;
  action: 'GRN' | 'MANUAL_ADD' | 'MANUAL_REMOVE' | 'SALE' | 'WASTAGE' | 'CORRECTION' | 'INITIAL';
  quantityBefore: number;
  quantityChanged: number;
  note?: string;
  session?: ClientSession | null;
}) {
  const { req, item, action, quantityBefore, quantityChanged, note, session } = params;
  const user = req.user!;
  const deviceIp =
    (req.headers['x-forwarded-for'] as string)?.split(',')[0]?.trim() ||
    req.socket?.remoteAddress ||
    'unknown';

  const docPayload = {
    restaurantId: item.restaurantId,
    branchId: item.branchId,
    retailItemId: item._id,
    itemName: item.name,
    barcode: item.barcode,
    sku: item.sku,
    action,
    quantityBefore,
    quantityChanged,
    quantityAfter: quantityBefore + quantityChanged,
    userId: new mongoose.Types.ObjectId(user.userId),
    userName: user.name || 'Unknown',
    userRole: user.role || 'STAFF',
    note,
    deviceIp,
    userAgent: req.headers['user-agent'] || '',
  };

  if (session) {
    await StockLog.create([docPayload], { session });
  } else {
    await StockLog.create(docPayload);
  }
}

/**
 * Atomically deducts retail stock inside an active transaction/session (with stock >= qty guard)
 * and appends an immutable SALE StockLog row.
 */
export async function deductRetailStockWithLog(params: {
  req: AuthRequest;
  restaurantId: string;
  lines: RetailStockLineInput[];
  note: string;
  session?: ClientSession | null;
}): Promise<boolean> {
  const { req, restaurantId, lines, note, session } = params;
  if (!lines || lines.length === 0) return false;

  const aggregated = new Map<string, { quantity: number; name?: string }>();
  for (const line of lines) {
    const id = line.retailItemId?.toString();
    if (!id || !mongoose.Types.ObjectId.isValid(id)) continue;
    const qty = Math.floor(Number(line.quantity));
    if (!Number.isFinite(qty) || qty <= 0) continue;
    const prev = aggregated.get(id);
    aggregated.set(id, {
      quantity: (prev?.quantity || 0) + qty,
      name: line.name || prev?.name,
    });
  }

  if (aggregated.size === 0) return false;

  const sessionOpt = session ? { session } : {};
  for (const [retailItemId, entry] of Array.from(aggregated.entries())) {
    const updated = await RetailItem.findOneAndUpdate(
      {
        _id: retailItemId,
        restaurantId,
        isActive: { $ne: false },
        stock: { $gte: entry.quantity },
      },
      { $inc: { stock: -entry.quantity } },
      { new: true, ...sessionOpt }
    );
    if (!updated) {
      throw new AppError(
        `Insufficient retail stock for ${entry.name || 'checkout item'}`,
        400,
        'INSUFFICIENT_STOCK'
      );
    }

    await writeRetailStockLog({
      req,
      item: updated,
      action: 'SALE',
      quantityBefore: updated.stock + entry.quantity,
      quantityChanged: -entry.quantity,
      note,
      session,
    });
  }

  return true;
}

/**
 * Reconciles net stock differences when an existing invoice is edited:
 * - Restores stock for reduced/removed retail items (CORRECTION log)
 * - Atomically validates stock >= extraQty and deducts for added/increased items (SALE log)
 */
export async function applyRetailEditStockDelta(params: {
  req: AuthRequest;
  restaurantId: string;
  oldOrderItems: any[];
  newRetailItems: any[];
  note: string;
  session?: ClientSession | null;
}): Promise<boolean> {
  const { req, restaurantId, oldOrderItems, newRetailItems, note, session } = params;
  const oldMap = new Map<string, number>();
  for (const oldItem of oldOrderItems || []) {
    if ((oldItem as any)?.isRetailItem && (oldItem as any)?.retailItemId) {
      const id = (oldItem as any).retailItemId.toString();
      oldMap.set(id, (oldMap.get(id) || 0) + Math.floor(Number(oldItem.quantity || 0)));
    }
  }

  const newMap = new Map<string, { quantity: number; name?: string }>();
  for (const r of newRetailItems || []) {
    const rawId = r?._id || r?.retailItemId;
    if (!rawId) continue;
    const id = rawId.toString();
    const qty = Math.floor(Number(r.quantity || 0));
    if (!Number.isFinite(qty) || qty <= 0) continue;
    const prev = newMap.get(id);
    newMap.set(id, { quantity: (prev?.quantity || 0) + qty, name: r.name || prev?.name });
  }

  const allIds = Array.from(
    new Set<string>([...Array.from(oldMap.keys()), ...Array.from(newMap.keys())])
  );
  if (allIds.length === 0) return false;

  const sessionOpt = session ? { session } : {};
  let mutated = false;

  for (const id of allIds) {
    const oldQty = oldMap.get(id) || 0;
    const newEntry = newMap.get(id);
    const newQty = newEntry?.quantity || 0;
    const netDelta = newQty - oldQty; // positive = need to deduct more, negative = restore stock
    if (netDelta === 0) continue;

    mutated = true;
    if (netDelta > 0) {
      const updated = await RetailItem.findOneAndUpdate(
        {
          _id: id,
          restaurantId,
          isActive: { $ne: false },
          stock: { $gte: netDelta },
        },
        { $inc: { stock: -netDelta } },
        { new: true, ...sessionOpt }
      );
      if (!updated) {
        throw new AppError(
          `Insufficient stock for ${newEntry?.name || 'retail item'}`,
          400,
          'INSUFFICIENT_STOCK'
        );
      }
      await writeRetailStockLog({
        req,
        item: updated,
        action: 'SALE',
        quantityBefore: updated.stock + netDelta,
        quantityChanged: -netDelta,
        note,
        session,
      });
    } else {
      const restoreQty = Math.abs(netDelta);
      const updated = await RetailItem.findOneAndUpdate(
        { _id: id, restaurantId },
        { $inc: { stock: restoreQty } },
        { new: true, ...sessionOpt }
      );
      if (updated) {
        await writeRetailStockLog({
          req,
          item: updated,
          action: 'CORRECTION',
          quantityBefore: updated.stock - restoreQty,
          quantityChanged: restoreQty,
          note: `${note} (returned to stock)`,
          session,
        });
      }
    }
  }

  return mutated;
}

/**
 * Broadcasts catalog/stock updates so Web & Mobile POS reload live inventory.
 */
export function emitRetailCatalogSync(
  restaurantId: string | undefined,
  branchId?: string | null,
  reason = 'RETAIL_STOCK_UPDATE'
): void {
  if (!restaurantId) return;
  const payload = { type: reason, timestamp: new Date().toISOString() };
  if (branchId) {
    emitToRoom(`restaurant_${restaurantId}_branch_${branchId}`, 'menu_update', payload);
  }
  emitToRoom(`restaurant_${restaurantId}`, 'menu_update', payload);
}
