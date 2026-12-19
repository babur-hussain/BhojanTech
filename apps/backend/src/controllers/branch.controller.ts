import { Response } from 'express';
import { AuthRequest } from '../middleware/auth.middleware';
import mongoose from 'mongoose';
import { Branch } from '../models/Branch';
import { User } from '../models/User';

export const listBranches = async (req: AuthRequest, res: Response) => {
    try {
        const restaurantId = new mongoose.Types.ObjectId(req.user!.restaurantId);
        
        let query: any = { restaurantId };
        
        if (req.user?.role === 'BRANCH_MANAGER' && req.user.accessibleBranches && req.user.accessibleBranches.length > 0) {
            query._id = { $in: req.user.accessibleBranches };
        } else if (req.user?.role !== 'SUPER_OWNER' && req.user?.role !== 'OWNER' && req.user?.branchId) {
            // Waiters, Kitchen Staff, or Branch Managers without explicit accessibleBranches list
            query._id = req.user.branchId;
        }

        // Include manager info if needed
        const branches = await Branch.find(query).populate('managerId', 'name email').sort({ createdAt: -1 }).lean();
        return res.json(branches);
    } catch (err: any) {
        console.error('List Branches Error:', err);
        return res.status(500).json({ error: 'Server error fetching branches' });
    }
};

export const createBranch = async (req: AuthRequest, res: Response) => {
    try {
        if (!req.user?.restaurantId) {
            return res.status(400).json({ error: 'Please set up a restaurant first' });
        }
        const restaurantId = new mongoose.Types.ObjectId(req.user.restaurantId);

        // Auto-uppercase prefix
        const invoicePrefix = req.body.invoicePrefix?.toUpperCase() || 'BR';

        const { name, address, city, pincode, phone, gstin, fssaiNumber, managerId } = req.body;
        const branch = new Branch({
            name,
            address,
            city,
            pincode,
            phone,
            gstin,
            fssaiNumber,
            managerId: managerId || undefined,
            restaurantId,
            invoicePrefix,
            isActive: true,
        });

        await branch.save();
        const populated = await Branch.findById(branch._id).populate('managerId', 'name email').lean();
        return res.status(201).json(populated);
    } catch (err: any) {
        console.error('Create Branch Error:', err);
        return res.status(500).json({ error: 'Error creating branch' });
    }
};

export const updateBranch = async (req: AuthRequest, res: Response) => {
    try {
        const restaurantId = new mongoose.Types.ObjectId(req.user!.restaurantId);
        const branchId = new mongoose.Types.ObjectId(req.params.id);

        // Whitelist updatable fields — prevent overwriting restaurantId/_id
        const { name, address, city, pincode, phone, gstin, fssaiNumber, invoicePrefix, managerId, isActive } = req.body;
        const updateData: any = {};
        if (name !== undefined) updateData.name = name;
        if (address !== undefined) updateData.address = address;
        if (city !== undefined) updateData.city = city;
        if (pincode !== undefined) updateData.pincode = pincode;
        if (phone !== undefined) updateData.phone = phone;
        if (gstin !== undefined) updateData.gstin = gstin;
        if (fssaiNumber !== undefined) updateData.fssaiNumber = fssaiNumber;
        if (invoicePrefix !== undefined) updateData.invoicePrefix = invoicePrefix?.toUpperCase();
        if (managerId !== undefined) updateData.managerId = managerId || null;
        if (isActive !== undefined) updateData.isActive = isActive;

        const branch = await Branch.findOneAndUpdate(
            { _id: branchId, restaurantId },
            { $set: updateData },
            { new: true }
        ).populate('managerId', 'name email');

        if (!branch) return res.status(404).json({ error: 'Branch not found' });
        return res.json(branch);
    } catch (err: any) {
        console.error('Update Branch Error:', err);
        return res.status(500).json({ error: 'Error updating branch' });
    }
};

/**
 * Persist the user's selected branch so it syncs across devices.
 * Accepts { branchId: "<ObjectId>" | "all" }
 */
export const selectBranch = async (req: AuthRequest, res: Response) => {
    try {
        const userId = req.user!.userId;
        const { branchId } = req.body;

        if (!branchId) {
            return res.status(400).json({ error: 'branchId is required' });
        }

        // 'all' is only valid for OWNER / SUPER_OWNER
        if (branchId === 'all') {
            const role = req.user!.role;
            if (role !== 'OWNER' && role !== 'SUPER_OWNER') {
                return res.status(403).json({ error: 'Only owners can select consolidated view' });
            }
        } else {
            // Validate the branch exists and belongs to the user's restaurant
            const restaurantId = req.user!.restaurantId;
            if (!restaurantId) {
                return res.status(400).json({ error: 'No restaurant associated with your account' });
            }
            const branch = await Branch.findOne({
                _id: new mongoose.Types.ObjectId(branchId),
                restaurantId: new mongoose.Types.ObjectId(restaurantId),
            });
            if (!branch) {
                return res.status(404).json({ error: 'Branch not found in your restaurant' });
            }
        }

        await User.findByIdAndUpdate(userId, { selectedBranchId: branchId });

        return res.json({ message: 'Branch selection saved', selectedBranchId: branchId });
    } catch (err: any) {
        console.error('Select Branch Error:', err);
        return res.status(500).json({ error: 'Error saving branch selection' });
    }
};
