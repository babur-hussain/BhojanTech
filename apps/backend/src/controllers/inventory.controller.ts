import { Response } from 'express';
import ExcelJS from 'exceljs';
import mongoose from 'mongoose';
import { AuthRequest } from '../middleware/auth.middleware';
import { InventoryItem } from '../models/InventoryItem';
import { Supplier } from '../models/Supplier';
import { PurchaseLog } from '../models/PurchaseLog';
import { WastageLog } from '../models/WastageLog';
import { getBaseQuery, getCreateBranchId } from '../utils/queryHelpers';
import { runInTransaction } from '../utils/transaction';
import { resolveOutletContext } from '../utils/outletContext';

// ─── Helpers ──────────────────────────────────────────────────────────────────

function stockStatus(item: { currentQty: number; minThreshold: number }): 'HEALTHY' | 'LOW' | 'CRITICAL' {
  if (item.currentQty <= 0) return 'CRITICAL';
  if (item.currentQty <= item.minThreshold) return 'LOW';
  if (item.currentQty <= item.minThreshold * 1.5) return 'LOW';
  return 'HEALTHY';
}

async function fireAlertIfLow(item: any, restaurantId: string) {
  if (stockStatus(item) !== 'HEALTHY') {
    // Real: call Firebase Admin SDK messaging.sendMulticast to OWNER + MANAGER FCM tokens
    console.log(`[LOW STOCK ALERT] ${item.name}: ${item.currentQty} ${item.unit} remaining (threshold: ${item.minThreshold})`);
  }
}

// ─── Inventory Items ──────────────────────────────────────────────────────────

export const getItems = async (req: AuthRequest, res: Response) => {
  try {
    const query = getBaseQuery(req);
    query.isActive = true;
    const items = await InventoryItem.find(query).sort('category name');
    const enriched = items.map(i => ({
      ...i.toObject(),
      status: stockStatus(i),
    }));
    return res.json(enriched);
  } catch { return res.status(500).json({ error: 'Server error' }); }
};

export const createItem = async (req: AuthRequest, res: Response) => {
  try {
    const branchId = getCreateBranchId(req);
    if (!branchId) return res.status(400).json({ error: 'Branch ID is required' });
    const { name, category, unit, currentQty, minThreshold, reorderQty, costPerUnit, supplierId, supplierName } = req.body;

    const item = await InventoryItem.create({
      name, category, unit, currentQty, minThreshold, reorderQty, costPerUnit, supplierId, supplierName,
      restaurantId: req.user!.restaurantId,
      branchId,
    });
    return res.status(201).json({ ...item.toObject(), status: stockStatus(item) });
  } catch { return res.status(500).json({ error: 'Server error' }); }
};

export const updateItem = async (req: AuthRequest, res: Response) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ error: 'Invalid inventory item ID' });
    }
    const query = getBaseQuery(req);
    query._id = req.params.id;
    // Whitelist updatable fields — prevent overwriting restaurantId/branchId/_id
    const { name, category, unit, currentQty, minThreshold, reorderQty, costPerUnit, supplierId, supplierName, isActive } = req.body;
    const updateData: any = {};
    if (name !== undefined) updateData.name = name;
    if (category !== undefined) updateData.category = category;
    if (unit !== undefined) updateData.unit = unit;
    for (const [k, v] of Object.entries({ currentQty, minThreshold, reorderQty, costPerUnit })) {
      if (v !== undefined) {
        const num = Number(v);
        if (!Number.isFinite(num) || num < 0) {
          return res.status(400).json({ error: `${k} must be a non-negative number` });
        }
        updateData[k] = num;
      }
    }
    if (supplierId !== undefined) updateData.supplierId = supplierId;
    if (supplierName !== undefined) updateData.supplierName = supplierName;
    if (isActive !== undefined) updateData.isActive = Boolean(isActive);

    const item = await InventoryItem.findOneAndUpdate(
      query,
      { $set: updateData }, { new: true }
    );
    if (!item) return res.status(404).json({ error: 'Not found' });
    return res.json({ ...item.toObject(), status: stockStatus(item) });
  } catch { return res.status(500).json({ error: 'Server error' }); }
};

export const deleteItem = async (req: AuthRequest, res: Response) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ error: 'Invalid inventory item ID' });
    }
    const query = getBaseQuery(req);
    query._id = req.params.id;
    await InventoryItem.findOneAndUpdate(
      query,
      { isActive: false }
    );
    return res.json({ success: true });
  } catch { return res.status(500).json({ error: 'Server error' }); }
};

// ─── Purchase (Stock Addition) ────────────────────────────────────────────────

export const addStock = async (req: AuthRequest, res: Response) => {
  try {
    const {
      inventoryItemId, quantityAdded, costPerUnit, supplierName,
      supplierId, invoiceNumber, purchaseDate,
    } = req.body;
    if (!inventoryItemId || !mongoose.Types.ObjectId.isValid(inventoryItemId)) {
      return res.status(400).json({ error: 'Valid inventoryItemId is required' });
    }

    const qty = Number(quantityAdded);
    const unitCost = Number(costPerUnit);
    if (!Number.isFinite(qty) || qty <= 0 || !Number.isFinite(unitCost) || unitCost < 0) {
      return res.status(400).json({ error: 'Positive quantityAdded and non-negative costPerUnit required' });
    }

    const query = getBaseQuery(req);
    query._id = inventoryItemId;
    const totalCost = +(qty * unitCost).toFixed(2);

    const { item, log } = await runInTransaction(async (session) => {
      const updateSet: any = { costPerUnit: unitCost };
      if (supplierId) updateSet.supplierId = supplierId;
      if (supplierName) updateSet.supplierName = supplierName;

      const updated = await InventoryItem.findOneAndUpdate(
        query,
        { $inc: { currentQty: qty }, $set: updateSet },
        { new: true, ...(session ? { session } : {}) }
      );
      if (!updated) throw new Error('NOT_FOUND');

      const [createdLog] = await PurchaseLog.create(
        [{
          restaurantId: req.user!.restaurantId,
          branchId: updated.branchId,
          inventoryItemId: updated._id,
          itemName: updated.name,
          supplierId,
          supplierName,
          quantityAdded: qty,
          unit: updated.unit,
          costPerUnit: unitCost,
          totalCost,
          invoiceNumber,
          purchaseDate: purchaseDate ? new Date(purchaseDate) : new Date(),
          recordedBy: req.user!.name || req.user!.userId,
        }],
        session ? { session } : undefined
      );
      return { item: updated, log: createdLog };
    });

    return res.status(201).json({ item: { ...item.toObject(), status: stockStatus(item) }, log });
  } catch (err: any) {
    if (err?.message === 'NOT_FOUND') return res.status(404).json({ error: 'Item not found' });
    return res.status(500).json({ error: 'Server error' });
  }
};

// ─── Wastage ──────────────────────────────────────────────────────────────────

export const logWastage = async (req: AuthRequest, res: Response) => {
  try {
    const { inventoryItemId, quantity, reason, notes } = req.body;
    if (!inventoryItemId || !mongoose.Types.ObjectId.isValid(inventoryItemId)) {
      return res.status(400).json({ error: 'Valid inventoryItemId is required' });
    }
    const qty = Number(quantity);
    if (!Number.isFinite(qty) || qty <= 0) {
      return res.status(400).json({ error: 'Positive quantity required' });
    }

    const query = getBaseQuery(req);
    query._id = inventoryItemId;

    const { item, log } = await runInTransaction(async (session) => {
      const updated = await InventoryItem.findOneAndUpdate(
        { ...query, currentQty: { $gte: qty } },
        { $inc: { currentQty: -qty } },
        { new: true, ...(session ? { session } : {}) }
      );
      if (!updated) {
        const exists = await InventoryItem.exists(query);
        throw new Error(exists ? 'INSUFFICIENT_STOCK' : 'NOT_FOUND');
      }

      const [createdLog] = await WastageLog.create(
        [{
          restaurantId: req.user!.restaurantId,
          branchId: updated.branchId,
          inventoryItemId: updated._id,
          itemName: updated.name,
          quantity: qty,
          unit: updated.unit,
          reason,
          notes,
          estimatedCost: +(qty * updated.costPerUnit).toFixed(2),
          recordedBy: req.user!.name || req.user!.userId,
        }],
        session ? { session } : undefined
      );
      return { item: updated, log: createdLog };
    });

    await fireAlertIfLow(item, req.user!.restaurantId!);
    return res.status(201).json({ item: { ...item.toObject(), status: stockStatus(item) }, log });
  } catch (err: any) {
    if (err?.message === 'NOT_FOUND') return res.status(404).json({ error: 'Item not found' });
    if (err?.message === 'INSUFFICIENT_STOCK') return res.status(400).json({ error: 'Insufficient stock to log wastage' });
    return res.status(500).json({ error: 'Server error' });
  }
};

// ─── Suppliers ────────────────────────────────────────────────────────────────

export const getSuppliers = async (req: AuthRequest, res: Response) => {
  try {
    const query = getBaseQuery(req);
    const suppliers = await Supplier.find(query).sort('name');
    return res.json(suppliers);
  } catch { return res.status(500).json({ error: 'Server error' }); }
};

export const createSupplier = async (req: AuthRequest, res: Response) => {
  try {
    const branchId = getCreateBranchId(req);
    const { name, contactName, phone, email, address, notes } = req.body;
    const supplier = await Supplier.create({ name, contactName, phone, email, address, notes, restaurantId: req.user!.restaurantId, branchId });
    return res.status(201).json(supplier);
  } catch { return res.status(500).json({ error: 'Server error' }); }
};

export const updateSupplier = async (req: AuthRequest, res: Response) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ error: 'Invalid supplier ID' });
    }
    const query = getBaseQuery(req);
    query._id = req.params.id;
    // Whitelist updatable fields
    const { name, contactName, phone, email, address, notes } = req.body;
    const updateData: any = {};
    if (name !== undefined) updateData.name = name;
    if (contactName !== undefined) updateData.contactName = contactName;
    if (phone !== undefined) updateData.phone = phone;
    if (email !== undefined) updateData.email = email;
    if (address !== undefined) updateData.address = address;
    if (notes !== undefined) updateData.notes = notes;

    const supplier = await Supplier.findOneAndUpdate(
      query,
      { $set: updateData }, { new: true }
    );
    if (!supplier) return res.status(404).json({ error: 'Not found' });
    return res.json(supplier);
  } catch { return res.status(500).json({ error: 'Server error' }); }
};

// ─── Low Stock Summary ────────────────────────────────────────────────────────

export const getLowStockSummary = async (req: AuthRequest, res: Response) => {
  try {
    const query = getBaseQuery(req);
    query.isActive = true;
    const items = await InventoryItem.find(query);
    const low = items.filter(i => stockStatus(i) === 'LOW');
    const critical = items.filter(i => stockStatus(i) === 'CRITICAL');
    return res.json({ lowCount: low.length, criticalCount: critical.length, items: [...critical, ...low] });
  } catch { return res.status(500).json({ error: 'Server error' }); }
};

// ─── Reports ──────────────────────────────────────────────────────────────────

const dateRange = (months: number) => {
  const end = new Date();
  const start = new Date();
  start.setMonth(start.getMonth() - months);
  return { $gte: start, $lte: end };
};

export const exportPurchaseReport = async (req: AuthRequest, res: Response) => {
  try {
    const query = getBaseQuery(req);
    query.createdAt = dateRange(1);
    const branchId = req.user!.branchId?.toString() || null;
    const [logs, outletCtx] = await Promise.all([
      PurchaseLog.find(query).sort('-purchaseDate'),
      resolveOutletContext(req.user!.restaurantId!, branchId),
    ]);

    const cur = outletCtx.currencyCode;
    const sym = outletCtx.currencySymbol;
    const numFmt = outletCtx.decimals === 0
      ? `"${sym}"#,##0`
      : `"${sym}"#,##0.${'0'.repeat(outletCtx.decimals)}`;

    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Purchase Report');

    ws.columns = [
      { header: 'Date', key: 'date', width: 16 },
      { header: 'Item', key: 'item', width: 24 },
      { header: 'Supplier', key: 'supplier', width: 20 },
      { header: 'Qty Added', key: 'qty', width: 12 },
      { header: 'Unit', key: 'unit', width: 10 },
      { header: `Cost/Unit (${cur})`, key: 'cpu', width: 16 },
      { header: `Total Cost (${cur})`, key: 'total', width: 16 },
      { header: 'Invoice #', key: 'inv', width: 16 },
    ];

    ws.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
    ws.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF800000' } };

    for (const l of logs) {
      ws.addRow({
        date: l.purchaseDate.toLocaleDateString(outletCtx.locale, { timeZone: outletCtx.timezone }),
        item: l.itemName,
        supplier: l.supplierName || '',
        qty: l.quantityAdded,
        unit: l.unit,
        cpu: l.costPerUnit,
        total: l.totalCost,
        inv: l.invoiceNumber || '',
      });
    }

    const totals = ws.addRow({ item: 'TOTAL', total: logs.reduce((s, l) => s + l.totalCost, 0) });
    totals.font = { bold: true };
    totals.getCell('total').numFmt = numFmt;

    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="purchase-report-${new Date().toISOString().slice(0, 10)}.xlsx"`);
    await wb.xlsx.write(res);
    return res.end();
  } catch { return res.status(500).json({ error: 'Server error' }); }
};

export const exportWastageReport = async (req: AuthRequest, res: Response) => {
  try {
    const query = getBaseQuery(req);
    query.createdAt = dateRange(1);
    const branchId = req.user!.branchId?.toString() || null;
    const [logs, outletCtx] = await Promise.all([
      WastageLog.find(query).sort('-createdAt'),
      resolveOutletContext(req.user!.restaurantId!, branchId),
    ]);

    const cur = outletCtx.currencyCode;

    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Wastage Report');

    ws.columns = [
      { header: 'Date', key: 'date', width: 16 },
      { header: 'Item', key: 'item', width: 24 },
      { header: 'Qty Wasted', key: 'qty', width: 12 },
      { header: 'Unit', key: 'unit', width: 10 },
      { header: 'Reason', key: 'reason', width: 14 },
      { header: 'Notes', key: 'notes', width: 28 },
      { header: `Est. Cost (${cur})`, key: 'cost', width: 16 },
      { header: 'Recorded By', key: 'by', width: 18 },
    ];

    ws.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
    ws.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFCC0000' } };

    for (const l of logs) {
      ws.addRow({
        date: ((l as any).createdAt as Date).toLocaleDateString(outletCtx.locale, { timeZone: outletCtx.timezone }),
        item: l.itemName,
        qty: l.quantity,
        unit: l.unit,
        reason: l.reason,
        notes: l.notes || '',
        cost: l.estimatedCost,
        by: l.recordedBy,
      });
    }

    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="wastage-report-${new Date().toISOString().slice(0, 10)}.xlsx"`);
    await wb.xlsx.write(res);
    return res.end();
  } catch { return res.status(500).json({ error: 'Server error' }); }
};
