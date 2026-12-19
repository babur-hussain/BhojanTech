import { Response } from 'express';
import mongoose from 'mongoose';
import { AuthRequest } from '../middleware/auth.middleware';
import { TdsLogModel } from '../models/TdsLog';
import { getBaseQuery, getCreateBranchId } from '../utils/queryHelpers';

export const getTdsLogs = async (req: AuthRequest, res: Response) => {
    try {
        const query: any = getBaseQuery(req);
        const logs = await TdsLogModel.find(query).sort({ paymentDate: -1 }).limit(500).lean();
        return res.json(logs);
    } catch (error) {
        return res.status(500).json({ error: 'Failed to fetch TDS logs.' });
    }
};

export const createTdsLog = async (req: AuthRequest, res: Response) => {
    try {
        const { vendorName, panNumber, section, tdsAmount, tdsRate, paymentDate } = req.body;
        const branchId = getCreateBranchId(req);
        if (!branchId) return res.status(400).json({ error: 'Branch ID is required' });
        const parsedAmount = Number(tdsAmount);
        const parsedRate = Number(tdsRate);
        if (!Number.isFinite(parsedAmount) || parsedAmount < 0 || !Number.isFinite(parsedRate) || parsedRate < 0 || parsedRate > 100) {
            return res.status(400).json({ error: 'Valid non-negative tdsAmount and tdsRate (0-100) are required' });
        }
        const parsedDate = paymentDate ? new Date(paymentDate) : new Date();
        if (Number.isNaN(parsedDate.getTime())) {
            return res.status(400).json({ error: 'Invalid paymentDate' });
        }
        const log = new TdsLogModel({
            vendorName,
            panNumber,
            section,
            tdsAmount: parsedAmount,
            tdsRate: parsedRate,
            paymentDate: parsedDate,
            branchId,
            restaurantId: req.user!.restaurantId,
            recordedBy: req.user!.userId
        });
        await log.save();
        return res.status(201).json(log);
    } catch (error) {
        return res.status(500).json({ error: 'Failed to create TDS log.' });
    }
};

export const deleteTdsLog = async (req: AuthRequest, res: Response) => {
    try {
        if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
            return res.status(400).json({ error: 'Invalid TDS log ID' });
        }
        const query = getBaseQuery(req);
        query._id = req.params.id;
        const deleted = await TdsLogModel.findOneAndDelete(query);
        if (!deleted) return res.status(404).json({ error: 'TDS log not found' });
        return res.json({ success: true });
    } catch (error) {
        return res.status(500).json({ error: 'Failed to delete TDS log.' });
    }
};
