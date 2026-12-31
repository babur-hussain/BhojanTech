import { Response } from 'express';
import { AuthRequest } from '../middleware/auth.middleware';
import { RetailItem } from '../models/RetailItem';
import { MenuItem } from '../models/MenuItem';
import { StockLog } from '../models/StockLog';
import { getBaseQuery, getCreateBranchId } from '../utils/queryHelpers';
import { emitRetailCatalogSync } from '../utils/retailStock';
import { runInTransaction } from '../utils/transaction';
import mongoose from 'mongoose';

// ─── Shared: write one audit log row ─────────────────────────────────────────
async function writeStockLog(params: {
  req: AuthRequest;
  item: any;
  action: 'GRN' | 'MANUAL_ADD' | 'MANUAL_REMOVE' | 'SALE' | 'WASTAGE' | 'CORRECTION' | 'INITIAL';
  quantityBefore: number;
  quantityChanged: number;
  note?: string;
}) {
  const { req, item, action, quantityBefore, quantityChanged, note } = params;
  const user = req.user!;

  // Extract real client IP (handles proxies)
  const deviceIp =
    (req.headers['x-forwarded-for'] as string)?.split(',')[0]?.trim() ||
    req.socket?.remoteAddress ||
    'unknown';

  await StockLog.create({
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
  });
}

// ─── List all retail items ───────────────────────────────────────────────────
export const listRetailItems = async (req: AuthRequest, res: Response) => {
  try {
    // If Mongoose is not connected, return 503 so frontend knows to retry
    if (mongoose.connection.readyState !== 1) {
      console.warn('[listRetailItems] MongoDB not connected (readyState:', mongoose.connection.readyState, ')');
      return res.status(503).json({ error: 'Database temporarily unavailable' });
    }

    const base = getBaseQuery(req);
    const query: any = { restaurantId: base.restaurantId };

    // Branch scoping: honor x-branch-id / branchId / accessibleBranches while keeping legacy unscoped items
    if (base.branchId) {
      query.$or = [
        { branchId: base.branchId },
        { branchId: { $exists: false } },
        { branchId: null },
      ];
    }

    const items = await RetailItem.find(query).sort({ category: 1, name: 1 }).lean();

    // Disable caching — this is a mutable list. Express ETags were causing 304
    // responses that served stale data after items were added/deleted.
    res.set('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    res.set('Pragma', 'no-cache');
    res.set('Expires', '0');
    res.removeHeader('ETag');

    return res.json(items);
  } catch (err: any) {
    console.error('[listRetailItems] Failed:', {
      error: err?.message,
      restaurantId: req.user?.restaurantId,
      branchId: req.user?.branchId,
    });
    return res.status(500).json({ error: 'Server error fetching retail items' });
  }
};

// ─── Lookup by barcode ───────────────────────────────────────────────────────
export const lookupByBarcode = async (req: AuthRequest, res: Response) => {
  try {
    const rawBarcode = req.params.barcode;
    const barcode = typeof rawBarcode === 'string' ? rawBarcode.trim() : '';
    if (!barcode || barcode.length > 128) {
      return res.status(400).json({ error: 'Valid barcode is required' });
    }
    const base = getBaseQuery(req);
    const retailQuery: any = {
      restaurantId: base.restaurantId,
      isActive: true,
      $and: [
        { $or: [{ barcode }, { sku: barcode }] },
        ...(base.branchId
          ? [{ $or: [{ branchId: base.branchId }, { branchId: { $exists: false } }, { branchId: null }] }]
          : []),
      ],
    };

    const item = await RetailItem.findOne(retailQuery).lean();
    if (item) {
      return res.json({ found: true, kind: 'retail', item });
    }

    // Fallback to MenuItem barcode / shortCode if entered on Web Menu Manager
    const menuQuery: any = {
      restaurantId: base.restaurantId,
      isAvailable: true,
      $and: [
        { $or: [{ barcode }, { shortCode: barcode }] },
        ...(base.branchId
          ? [{ $or: [{ branchId: base.branchId }, { branchId: { $exists: false } }, { branchId: null }] }]
          : []),
      ],
    };
    const menuItem = await MenuItem.findOne(menuQuery).lean();
    if (menuItem) {
      return res.json({ found: true, kind: 'menu', menuItem });
    }

    return res.status(404).json({ found: false });
  } catch (err) {
    return res.status(500).json({ error: 'Server error' });
  }
};

// ─── Create retail item ──────────────────────────────────────────────────────
// PRODUCTION RULE: If the submitted barcode already exists for this branch,
// do NOT create a new item — return 409 DUPLICATE with the existing item so
// the frontend can open the Stock Receive (GRN) flow instead.
export const createRetailItem = async (req: AuthRequest, res: Response) => {
  try {
    const {
      name, description, brand, category,
      priceINR, costPriceINR, mrp, taxInclusive, gstSlab,
      unit, stock, lowStockAlert, sku, barcode, hsnCode,
    } = req.body;

    if (!name || typeof name !== 'string' || !name.trim() || priceINR == null) {
      return res.status(400).json({ error: 'name and priceINR are required' });
    }

    const parsedPrice = Number(priceINR);
    if (!Number.isFinite(parsedPrice) || parsedPrice < 0) {
      return res.status(400).json({ error: 'priceINR must be a non-negative number' });
    }

    const parsedStock = stock !== undefined ? Number(stock) : 0;
    if (!Number.isFinite(parsedStock) || parsedStock < 0) {
      return res.status(400).json({ error: 'stock must be a non-negative number' });
    }

    const parsedLowStock = lowStockAlert !== undefined ? Number(lowStockAlert) : 5;
    if (!Number.isFinite(parsedLowStock) || parsedLowStock < 0) {
      return res.status(400).json({ error: 'lowStockAlert must be a non-negative number' });
    }

    if (costPriceINR !== undefined && costPriceINR !== null && (!Number.isFinite(Number(costPriceINR)) || Number(costPriceINR) < 0)) {
      return res.status(400).json({ error: 'costPriceINR must be a non-negative number' });
    }
    if (mrp !== undefined && mrp !== null && (!Number.isFinite(Number(mrp)) || Number(mrp) < 0)) {
      return res.status(400).json({ error: 'mrp must be a non-negative number' });
    }
    if (barcode !== undefined && typeof barcode === 'string' && barcode.trim().length > 128) {
      return res.status(400).json({ error: 'barcode must be 128 characters or fewer' });
    }

    const branchId = getCreateBranchId(req);
    const base = { restaurantId: req.user!.restaurantId, branchId: branchId || undefined };

    // ── BARCODE DUPLICATE CHECK ──────────────────────────────────────────────
    if (barcode && typeof barcode === 'string' && barcode.trim()) {
      const existing = await RetailItem.findOne({
        restaurantId: base.restaurantId,
        ...(branchId ? { branchId } : {}),
        barcode: barcode.trim(),
      }).lean();

      if (existing) {
        // Return 409 with the existing item so frontend can open GRN modal
        return res.status(409).json({
          error: 'BARCODE_EXISTS',
          message: `Barcode already registered to "${existing.name}". Use stock receive instead.`,
          existingItem: existing,
        });
      }
    }
    // ────────────────────────────────────────────────────────────────────────

    const item = await RetailItem.create({
      ...base,
      name: name.trim(),
      description: description || undefined,
      brand: brand || undefined,
      category: category || 'General',
      priceINR: parsedPrice,
      costPriceINR: costPriceINR != null ? Number(costPriceINR) : undefined,
      mrp: mrp != null ? Number(mrp) : undefined,
      taxInclusive: taxInclusive !== undefined ? taxInclusive : true,
      gstSlab: gstSlab ?? 18,
      unit: unit || 'pcs',
      stock: parsedStock,
      lowStockAlert: parsedLowStock,
      sku: sku || undefined,
      barcode: typeof barcode === 'string' ? barcode.trim() || undefined : undefined,
      hsnCode: hsnCode || undefined,
    });

    // Log initial stock if stock > 0
    if (parsedStock > 0) {
      await writeStockLog({
        req, item,
        action: 'INITIAL',
        quantityBefore: 0,
        quantityChanged: parsedStock,
        note: 'Initial stock on item creation',
      });
    }

    emitRetailCatalogSync(
      item.restaurantId?.toString(),
      item.branchId?.toString(),
      'RETAIL_ITEM_CREATED'
    );
    return res.status(201).json(item);
  } catch (err: any) {
    if (err.code === 11000) {
      // MongoDB unique index violation (race condition safety net)
      const existing = await RetailItem.findOne({
        restaurantId: req.user!.restaurantId,
        barcode: req.body.barcode?.trim(),
      }).lean();
      return res.status(409).json({
        error: 'BARCODE_EXISTS',
        message: 'Barcode already exists.',
        existingItem: existing,
      });
    }
    console.error('[createRetailItem]', err);
    return res.status(500).json({ error: 'Server error' });
  }
};

// ─── Update retail item metadata ─────────────────────────────────────────────
export const updateRetailItem = async (req: AuthRequest, res: Response) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ error: 'Invalid retail item ID' });
    }
    const { stock: newStockRaw } = req.body;

    // First fetch current item so we can detect stock changes
    const itemBefore = await RetailItem.findOne({ _id: id, restaurantId: req.user!.restaurantId });
    if (!itemBefore) return res.status(404).json({ error: 'Item not found' });

    const allowedFields = [
      'name', 'category', 'barcode', 'sku', 'unit', 'priceINR',
      'costPriceINR', 'mrpINR', 'gstSlab', 'hsnCode', 'lowStockAlert',
      'description', 'imageUrl', 'isActive',
    ];
    const numericNonNegFields = new Set(['priceINR', 'costPriceINR', 'mrpINR', 'gstSlab', 'lowStockAlert']);
    const updatePayload: any = {};
    for (const field of allowedFields) {
      if (req.body[field] !== undefined) {
        if (numericNonNegFields.has(field) && req.body[field] !== null) {
          const val = Number(req.body[field]);
          if (!Number.isFinite(val) || val < 0 || (field === 'gstSlab' && val > 100)) {
            return res.status(400).json({ error: `Invalid numeric value for ${field}` });
          }
          updatePayload[field] = val;
        } else if (field === 'imageUrl' && typeof req.body[field] === 'string' && req.body[field].trim()) {
          const trimmedUrl = req.body[field].trim();
          if (!/^(https?:\/\/|\/uploads\/)/i.test(trimmedUrl)) {
            return res.status(400).json({ error: 'Invalid imageUrl scheme' });
          }
          updatePayload[field] = trimmedUrl;
        } else {
          updatePayload[field] = req.body[field];
        }
      }
    }

    // Allow stock override via edit form — log as CORRECTION
    if (newStockRaw != null && newStockRaw !== '') {
      const parsedNewStock = Number(newStockRaw);
      if (!Number.isFinite(parsedNewStock) || parsedNewStock < 0) {
        return res.status(400).json({ error: 'stock must be a non-negative number' });
      }
      if (parsedNewStock !== itemBefore.stock) {
        updatePayload.stock = parsedNewStock;
      }
    }

    const item = await RetailItem.findOneAndUpdate(
      { _id: id, restaurantId: req.user!.restaurantId },
      { $set: updatePayload },
      { new: true }
    );
    if (!item) return res.status(404).json({ error: 'Item not found' });

    // Write CORRECTION log if stock changed
    const stockBefore = itemBefore.stock;
    const stockAfter = item.stock;
    if (stockAfter !== stockBefore) {
      await writeStockLog({
        req, item,
        action: 'CORRECTION',
        quantityBefore: stockBefore,
        quantityChanged: stockAfter - stockBefore,
        note: 'Stock corrected via item edit form',
      });
    }

    emitRetailCatalogSync(
      item.restaurantId?.toString(),
      item.branchId?.toString(),
      'RETAIL_ITEM_UPDATED'
    );
    return res.json(item);
  } catch (err) {
    console.error('[updateRetailItem]', err);
    return res.status(500).json({ error: 'Server error' });
  }
};

// ─── Delete (soft deactivate) retail item ────────────────────────────────────
export const deleteRetailItem = async (req: AuthRequest, res: Response) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ error: 'Invalid retail item ID' });
    }
    const updated = await RetailItem.findOneAndUpdate(
      { _id: id, restaurantId: req.user!.restaurantId },
      { isActive: false },
      { new: true }
    );
    if (!updated) return res.status(404).json({ error: 'Item not found' });
    emitRetailCatalogSync(
      updated.restaurantId?.toString(),
      updated.branchId?.toString(),
      'RETAIL_ITEM_DELETED'
    );
    return res.json({ success: true });
  } catch (err) {
    return res.status(500).json({ error: 'Server error' });
  }
};

// ─── Adjust stock (GRN / manual) — FULL AUDIT LOG ───────────────────────────
// action: 'GRN' (scanner/receive), 'MANUAL_ADD', 'MANUAL_REMOVE', 'WASTAGE', 'CORRECTION'
const ALLOWED_STOCK_ACTIONS = new Set(['GRN', 'MANUAL_ADD', 'MANUAL_REMOVE', 'SALE', 'WASTAGE', 'CORRECTION', 'INITIAL']);
export const adjustStock = async (req: AuthRequest, res: Response) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ error: 'Invalid retail item ID' });
    }
    const { delta, action = 'MANUAL_ADD', note } = req.body;
    if (!ALLOWED_STOCK_ACTIONS.has(String(action))) {
      return res.status(400).json({ error: 'Invalid stock adjustment action' });
    }
    if (delta == null || !Number.isFinite(Number(delta)) || Number(delta) === 0) {
      return res.status(400).json({ error: 'Valid non-zero numeric delta is required' });
    }
    const deltaNum = Number(delta);

    const { updatedItem, stockBefore } = await runInTransaction(async (session) => {
      const filter: any = { _id: id, restaurantId: req.user!.restaurantId };
      if (deltaNum < 0) {
        filter.stock = { $gte: Math.abs(deltaNum) };
      }

      const beforeDoc = await RetailItem.findOneAndUpdate(
        filter,
        { $inc: { stock: deltaNum } },
        { new: false, ...(session ? { session } : {}) }
      );

      if (!beforeDoc) {
        const exists = await RetailItem.exists({ _id: id, restaurantId: req.user!.restaurantId });
        throw new Error(exists ? 'INSUFFICIENT_STOCK' : 'NOT_FOUND');
      }

      const afterItem = await RetailItem.findById(id, null, session ? { session } : undefined);
      return { updatedItem: afterItem!, stockBefore: beforeDoc.stock };
    });

    // Write immutable audit log
    await writeStockLog({
      req,
      item: updatedItem,
      action: action as any,
      quantityBefore: stockBefore,
      quantityChanged: deltaNum,
      note,
    });

    emitRetailCatalogSync(
      updatedItem.restaurantId?.toString(),
      updatedItem.branchId?.toString(),
      'RETAIL_STOCK_ADJUSTED'
    );

    return res.json({
      item: updatedItem,
      log: {
        action,
        quantityBefore: stockBefore,
        quantityChanged: deltaNum,
        quantityAfter: updatedItem.stock,
      },
    });
  } catch (err: any) {
    if (err?.message === 'NOT_FOUND') return res.status(404).json({ error: 'Item not found' });
    if (err?.message === 'INSUFFICIENT_STOCK') return res.status(400).json({ error: 'Insufficient stock for deduction' });
    console.error('[adjustStock]', err);
    return res.status(500).json({ error: 'Server error' });
  }
};

// ─── GRN via barcode (scanner receive flow) ──────────────────────────────────
// Called when scanner finds existing item: receives qty and logs as GRN
export const receiveStockByBarcode = async (req: AuthRequest, res: Response) => {
  try {
    const rawBarcode = req.params.barcode;
    const barcode = typeof rawBarcode === 'string' ? rawBarcode.trim() : '';
    if (!barcode || barcode.length > 128) {
      return res.status(400).json({ error: 'Valid barcode is required' });
    }
    const { quantity, note, costPriceINR } = req.body;

    const qty = Number(quantity);
    if (!Number.isFinite(qty) || qty <= 0) {
      return res.status(400).json({ error: 'quantity must be a positive number' });
    }
    if (costPriceINR != null && (!Number.isFinite(Number(costPriceINR)) || Number(costPriceINR) < 0)) {
      return res.status(400).json({ error: 'costPriceINR must be a non-negative number' });
    }

    const base = getBaseQuery(req);

    const { item, stockBefore } = await runInTransaction(async (session) => {
      const updateOps: any = { $inc: { stock: qty } };
      if (costPriceINR != null) {
        updateOps.$set = { costPriceINR: Number(costPriceINR) };
      }

      const beforeDoc = await RetailItem.findOneAndUpdate(
        { ...base, barcode, isActive: true },
        updateOps,
        { new: false, ...(session ? { session } : {}) }
      );
      if (!beforeDoc) throw new Error('NOT_FOUND');

      const afterDoc = await RetailItem.findById(beforeDoc._id, null, session ? { session } : undefined);
      return { item: afterDoc!, stockBefore: beforeDoc.stock };
    });

    await writeStockLog({
      req, item,
      action: 'GRN',
      quantityBefore: stockBefore,
      quantityChanged: qty,
      note: note || 'Stock received via barcode scan',
    });

    emitRetailCatalogSync(
      item.restaurantId?.toString(),
      item.branchId?.toString(),
      'RETAIL_GRN_RECEIVED'
    );

    return res.json({
      success: true,
      item,
      log: { action: 'GRN', quantityBefore: stockBefore, quantityChanged: qty, quantityAfter: item.stock },
    });
  } catch (err) {
    console.error('[receiveStockByBarcode]', err);
    return res.status(500).json({ error: 'Server error' });
  }
};

// ─── Get stock audit log for an item ─────────────────────────────────────────
export const getStockLog = async (req: AuthRequest, res: Response) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ error: 'Invalid retail item ID' });
    }
    const page = Math.max(1, Math.floor(Number(req.query.page) || 1));
    const limit = Math.min(200, Math.max(1, Math.floor(Number(req.query.limit) || 50)));

    const [logs, total] = await Promise.all([
      StockLog.find({ retailItemId: id, restaurantId: req.user!.restaurantId })
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      StockLog.countDocuments({ retailItemId: id, restaurantId: req.user!.restaurantId }),
    ]);

    return res.json({ logs, total, page, limit });
  } catch (err) {
    return res.status(500).json({ error: 'Server error' });
  }
};
