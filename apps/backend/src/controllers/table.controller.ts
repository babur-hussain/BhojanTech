import { Response } from 'express';
import mongoose from 'mongoose';
import { Table } from '../models/Table';
import { Branch } from '../models/Branch';
import { Order } from '../models/Order';
import { getIO } from '../utils/socket';
import { AuthRequest } from '../middleware/auth.middleware';
import { getBaseQuery, getCreateBranchId } from '../utils/queryHelpers';
import {
  ACTIVE_TABLE_LOCK_STATUSES,
  assertWaiterCanAccessOrder,
  sanitizePopulatedOrderForTable,
} from '../utils/orderAccess';
import { AppError } from '../utils/AppError';

const ALLOWED_TABLE_STATUSES = new Set(['AVAILABLE', 'OCCUPIED', 'RESERVED', 'CLEANING']);

export const getTables = async (req: AuthRequest, res: Response) => {
  try {
    const query = getBaseQuery(req);
    const tables = await Table.find(query).populate('currentOrderId').lean();
    const safeTables = tables.map((t: any) => ({
      ...t,
      currentOrderId: sanitizePopulatedOrderForTable(t.currentOrderId, req.user),
    }));
    return res.json(safeTables);
  } catch (error) {
    return res.status(500).json({ error: 'Server error' });
  }
};

export const createTable = async (req: AuthRequest, res: Response) => {
  try {
    const { number, capacity, section } = req.body;
    const branchId = getCreateBranchId(req);
    if (!branchId) return res.status(400).json({ error: 'Branch ID is required' });

    const trimmedSection = typeof section === 'string' && section.trim() ? section.trim().slice(0, 60) : 'Main Hall';
    const table = await Table.create({
      restaurantId: req.user!.restaurantId,
      branchId,
      number,
      section: trimmedSection,
      capacity,
    });

    getIO()?.to(`restaurant_${req.user!.restaurantId}_branch_${branchId}`).emit('table_update', { type: 'TABLE_ADDED', table });
    return res.status(201).json(table);
  } catch (error) {
    return res.status(500).json({ error: 'Server error' });
  }
};

export const updateTableStatus = async (req: AuthRequest, res: Response) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ error: 'Invalid table ID' });
    }
    const { status } = req.body;
    if (typeof status !== 'string' || !ALLOWED_TABLE_STATUSES.has(status)) {
      return res.status(400).json({ error: 'Invalid table status' });
    }
    const query = getBaseQuery(req);
    query._id = req.params.id;
    const existingTable = await Table.findOne(query);
    if (!existingTable) return res.status(404).json({ error: 'Not found' });

    if (existingTable.status === 'OCCUPIED' && existingTable.currentOrderId) {
      const activeOrder = await Order.findOne({
        _id: existingTable.currentOrderId,
        restaurantId: req.user!.restaurantId,
        status: { $in: ACTIVE_TABLE_LOCK_STATUSES },
      })
        .select('_id status waiterId waiterName tableNumber isOnlineOrder')
        .lean();
      if (activeOrder) {
        assertWaiterCanAccessOrder(req, activeOrder);
        if (status === 'AVAILABLE') {
          return res.status(400).json({
            error: 'Cannot mark table as AVAILABLE while an active order exists. Please settle or cancel the active order first.',
          });
        }
      }
    }

    const updateOp =
      status === 'AVAILABLE'
        ? { $set: { status: 'AVAILABLE' }, $unset: { currentOrderId: '', seatedAt: '' } }
        : { $set: { status } };

    const table = await Table.findOneAndUpdate(query, updateOp, { new: true }).populate('currentOrderId');

    if (!table) return res.status(404).json({ error: 'Not found' });

    getIO()?.to(`restaurant_${req.user!.restaurantId}_branch_${table.branchId}`).emit('table_update', { type: 'STATUS_CHANGED', table });
    return res.json(table);
  } catch (error) {
    if (error instanceof AppError) {
      return res.status(error.statusCode).json({ error: error.message, code: error.errorCode });
    }
    return res.status(500).json({ error: 'Server error' });
  }
};

export const updateTable = async (req: AuthRequest, res: Response) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ error: 'Invalid table ID' });
    }
    const { number, capacity, branchId, section } = req.body;
    if (branchId !== undefined) {
      if (typeof branchId !== 'string' || !mongoose.Types.ObjectId.isValid(branchId)) {
        return res.status(400).json({ error: 'Invalid branchId' });
      }
      const ownedBranch = await Branch.exists({ _id: branchId, restaurantId: req.user!.restaurantId });
      if (!ownedBranch) {
        return res.status(403).json({ error: 'Forbidden: Branch does not belong to your restaurant' });
      }
    }
    const query = getBaseQuery(req);
    query._id = req.params.id;
    const updateFields: Record<string, any> = {};
    if (number !== undefined) updateFields.number = number;
    if (capacity !== undefined) updateFields.capacity = capacity;
    if (branchId !== undefined) updateFields.branchId = branchId;
    if (typeof section === 'string') {
      updateFields.section = section.trim().slice(0, 60) || 'Main Hall';
    }

    const table = await Table.findOneAndUpdate(
      query,
      updateFields,
      { new: true }
    );

    if (!table) return res.status(404).json({ error: 'Table not found' });

    getIO()?.to(`restaurant_${req.user!.restaurantId}_branch_${table.branchId}`).emit('table_update', { type: 'TABLE_UPDATED', table });
    return res.json(table);
  } catch (error) {
    if (error instanceof AppError) {
      return res.status(error.statusCode).json({ error: error.message, code: error.errorCode });
    }
    return res.status(500).json({ error: 'Server error' });
  }
};

export const deleteTable = async (req: AuthRequest, res: Response) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ error: 'Invalid table ID' });
    }
    const query = getBaseQuery(req);
    query._id = req.params.id;
    
    const table = await Table.findOneAndDelete(query);
    if (!table) return res.status(404).json({ error: 'Table not found' });

    getIO()?.to(`restaurant_${req.user!.restaurantId}_branch_${table.branchId}`).emit('table_update', { type: 'TABLE_DELETED', tableId: table._id });
    return res.json({ success: true });
  } catch (error) {
    return res.status(500).json({ error: 'Server error' });
  }
};

export const bulkUpdateTableSection = async (req: AuthRequest, res: Response) => {
  try {
    const { tableIds, renameFrom, section } = req.body || {};
    if (typeof section !== 'string' || !section.trim()) {
      return res.status(400).json({ error: 'Target group name is required' });
    }
    const targetSection = section.trim().slice(0, 60);
    const query = getBaseQuery(req);

    if (Array.isArray(tableIds) && tableIds.length > 0) {
      const validIds = tableIds.filter((id) => typeof id === 'string' && mongoose.Types.ObjectId.isValid(id));
      if (validIds.length === 0) {
        return res.status(400).json({ error: 'No valid table IDs provided' });
      }
      query._id = { $in: validIds };
    } else if (typeof renameFrom === 'string' && renameFrom.trim()) {
      const fromName = renameFrom.trim();
      if (fromName === 'Main Hall') {
        query.$or = [
          { section: 'Main Hall' },
          { section: { $exists: false } },
          { section: null },
          { section: '' },
        ];
      } else {
        query.section = fromName;
      }
    } else {
      return res.status(400).json({ error: 'Provide tableIds or renameFrom' });
    }

    const affected = await Table.find(query).select('_id branchId').lean();
    const result = await Table.updateMany(query, { $set: { section: targetSection } });

    const branchIds = Array.from(new Set(affected.map((t) => String(t.branchId)).filter(Boolean)));
    const io = getIO();
    for (const bId of branchIds) {
      io?.to(`restaurant_${req.user!.restaurantId}_branch_${bId}`).emit('table_update', {
        type: 'TABLE_GROUP_UPDATED',
        section: targetSection,
      });
    }

    return res.json({
      success: true,
      updatedCount: result.modifiedCount ?? affected.length,
      section: targetSection,
    });
  } catch (error) {
    return res.status(500).json({ error: 'Server error' });
  }
};
