import { Response } from 'express';
import mongoose from 'mongoose';
import { Table } from '../models/Table';
import { Branch } from '../models/Branch';
import { getIO } from '../utils/socket';
import { AuthRequest } from '../middleware/auth.middleware';
import { getBaseQuery, getCreateBranchId } from '../utils/queryHelpers';

const ALLOWED_TABLE_STATUSES = new Set(['AVAILABLE', 'OCCUPIED', 'RESERVED', 'CLEANING']);

export const getTables = async (req: AuthRequest, res: Response) => {
  try {
    const query = getBaseQuery(req);
    const tables = await Table.find(query).populate('currentOrderId').lean();
    return res.json(tables);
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
    const table = await Table.findOneAndUpdate(
      query,
      { status },
      { new: true }
    ).populate('currentOrderId');

    if (!table) return res.status(404).json({ error: 'Not found' });

    getIO()?.to(`restaurant_${req.user!.restaurantId}_branch_${table.branchId}`).emit('table_update', { type: 'STATUS_CHANGED', table });
    return res.json(table);
  } catch (error) {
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
    const updateFields: Record<string, any> = { number, capacity, branchId };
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
