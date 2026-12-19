import { Response } from 'express';
import mongoose from 'mongoose';
import { AuthRequest } from '../middleware/auth.middleware';
import { ExpenseModel } from '../models/Expense';
import { getBaseQuery, getCreateBranchId } from '../utils/queryHelpers';

export const getExpenses = async (req: AuthRequest, res: Response) => {
    try {
        const { month, year } = req.query;
        let query = getBaseQuery(req);

        if (month && year) {
            const m = parseInt(month as string, 10) - 1;
            const y = parseInt(year as string, 10);
            if (!Number.isInteger(m) || m < 0 || m > 11 || !Number.isInteger(y) || y < 2000 || y > 2100) {
                return res.status(400).json({ error: 'Invalid month or year filter' });
            }
            query.date = {
                $gte: new Date(y, m, 1),
                $lte: new Date(y, m + 1, 0, 23, 59, 59)
            };
        }

        const expenses = await ExpenseModel.find(query).sort({ date: -1 }).limit(500).lean();
        return res.json(expenses);
    } catch (error) {
        return res.status(500).json({ error: 'Failed to fetch expenses.' });
    }
};

export const createExpense = async (req: AuthRequest, res: Response) => {
    try {
        const branchId = getCreateBranchId(req);
        if (!branchId) return res.status(400).json({ error: 'Branch ID is required' });

        const { category, amount, date, isGstEligible, description } = req.body;
        const parsedAmount = Number(amount);
        if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
            return res.status(400).json({ error: 'Expense amount must be a positive number' });
        }
        const parsedDate = date ? new Date(date) : new Date();
        if (Number.isNaN(parsedDate.getTime())) {
            return res.status(400).json({ error: 'Invalid expense date' });
        }
        const expense = new ExpenseModel({
            category,
            amount: parsedAmount,
            date: parsedDate,
            isGstEligible: !!isGstEligible,
            description: typeof description === 'string' ? description.trim().slice(0, 500) : '',
            restaurantId: req.user!.restaurantId,
            branchId,
            recordedBy: req.user!.userId
        });
        await expense.save();
        return res.status(201).json(expense);
    } catch (error) {
        return res.status(500).json({ error: 'Failed to create expense.' });
    }
};

export const deleteExpense = async (req: AuthRequest, res: Response) => {
    try {
        if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
            return res.status(400).json({ error: 'Invalid expense ID' });
        }
        const query = getBaseQuery(req);
        query._id = req.params.id;
        const deleted = await ExpenseModel.findOneAndDelete(query);
        if (!deleted) return res.status(404).json({ error: 'Expense not found' });
        return res.json({ success: true });
    } catch (error) {
        return res.status(500).json({ error: 'Failed to delete expense.' });
    }
};
