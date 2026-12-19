import { Response } from 'express';
import { Request } from 'express';
import { AuthRequest } from '../middleware/auth.middleware';
import { Feedback } from '../models/Feedback';
import { Customer, decryptPopulatedCustomerList, withEncryptedPhoneSelect } from '../models/Customer';
import { creditLoyaltyPoints } from '../services/loyaltyService';
import mongoose from 'mongoose';

// ─── Submit feedback (public, no auth — called from SMS link) ────────────────

export const submitFeedback = async (req: Request, res: Response) => {
    try {
        const { orderId } = req.params;
        if (!mongoose.Types.ObjectId.isValid(orderId)) {
            return res.status(400).json({ error: 'Invalid order ID' });
        }
        const { rating, comment, phone } = req.body || {};
        const numericRating = Number(rating);
        if (!Number.isInteger(numericRating) || numericRating < 1 || numericRating > 5) {
            return res.status(400).json({ error: 'Rating must be an integer between 1 and 5' });
        }

        const feedback = await Feedback.findOne({ orderId });
        if (!feedback) return res.status(404).json({ error: 'Feedback request not found' });
        if (feedback.status === 'SUBMITTED') return res.status(400).json({ error: 'Already submitted' });

        feedback.rating = numericRating;
        feedback.comment = typeof comment === 'string' ? comment.trim().slice(0, 1000) : '';
        feedback.submittedAt = new Date();
        feedback.status = 'SUBMITTED';
        feedback.isLowRating = numericRating <= 2;

        // Attach customer
        if (typeof phone === 'string' && phone.trim()) {
            const customer = await Customer.findByPhone(feedback.restaurantId, phone.trim().slice(0, 20));
            if (customer) feedback.customerId = customer._id as any;
        }

        await feedback.save();

        return res.json({ message: 'Thank you for your feedback!', rating: feedback.rating });
    } catch (err) {
        return res.status(500).json({ error: 'Server error' });
    }
};

// ─── Get feedback alerts (low ratings needing resolution) ────────────────────

export const getFeedbackAlerts = async (req: AuthRequest, res: Response) => {
    try {
        const restaurantId = req.user!.restaurantId;
        const alerts = decryptPopulatedCustomerList(
            await Feedback.find({
                restaurantId,
                isLowRating: true,
                status: { $in: ['SUBMITTED'] },
            })
                .sort({ submittedAt: -1 })
                .limit(50)
                .populate('customerId', withEncryptedPhoneSelect('name phone tier loyaltyPoints'))
                .populate('orderId', 'tableNumber createdAt')
        );

        return res.json({ alerts });
    } catch (err) {
        return res.status(500).json({ error: 'Server error' });
    }
};

// ─── Resolve complaint ────────────────────────────────────────────────────────

export const resolveFeedback = async (req: AuthRequest, res: Response) => {
    try {
        const { id } = req.params;
        if (!mongoose.Types.ObjectId.isValid(id)) {
            return res.status(400).json({ error: 'Invalid feedback ID' });
        }
        const { resolutionNote, bonusPoints } = req.body || {};
        const restaurantId = req.user!.restaurantId;

        const parsedBonus = bonusPoints !== undefined && bonusPoints !== null ? Number(bonusPoints) : 0;
        if (!Number.isFinite(parsedBonus) || parsedBonus < 0 || parsedBonus > 5000) {
            return res.status(400).json({ error: 'bonusPoints must be between 0 and 5000' });
        }

        const feedback = await Feedback.findOne({ _id: id, restaurantId });
        if (!feedback) return res.status(404).json({ error: 'Feedback not found' });

        feedback.status = 'RESOLVED';
        feedback.resolvedBy = req.user!.userId as any;
        feedback.resolvedAt = new Date();
        feedback.resolutionNote = typeof resolutionNote === 'string' ? resolutionNote.trim().slice(0, 1000) : '';

        // Give apology bonus points atomically & idempotently
        const safeBonus = Math.floor(parsedBonus);
        if (safeBonus > 0 && feedback.customerId) {
            const creditRes = await creditLoyaltyPoints({
                customerId: feedback.customerId,
                restaurantId: restaurantId as string,
                points: safeBonus,
                type: 'APOLOGY_BONUS',
                description: `Apology bonus for low rating (${feedback.rating}★)`,
                idempotencyKey: `apology:${feedback._id.toString()}`,
            });
            if (!creditRes.alreadyApplied) {
                feedback.bonusPointsGiven = safeBonus;
            }
        }

        await feedback.save();
        return res.json({ feedback });
    } catch (err) {
        return res.status(500).json({ error: 'Server error' });
    }
};

// ─── Aggregate ratings dashboard ─────────────────────────────────────────────

export const getFeedbackStats = async (req: AuthRequest, res: Response) => {
    try {
        const restaurantId = req.user!.restaurantId;

        const agg = await Feedback.aggregate([
            { $match: { restaurantId: new mongoose.Types.ObjectId(restaurantId as string), status: 'SUBMITTED' } },
            {
                $group: {
                    _id: null,
                    avgRating: { $avg: '$rating' },
                    total: { $sum: 1 },
                    fiveStar: { $sum: { $cond: [{ $eq: ['$rating', 5] }, 1, 0] } },
                    fourStar: { $sum: { $cond: [{ $eq: ['$rating', 4] }, 1, 0] } },
                    threeStar: { $sum: { $cond: [{ $eq: ['$rating', 3] }, 1, 0] } },
                    lowRatings: { $sum: { $cond: ['$isLowRating', 1, 0] } },
                },
            },
        ]);

        return res.json({ stats: agg[0] || { avgRating: 0, total: 0, lowRatings: 0 } });
    } catch (err) {
        return res.status(500).json({ error: 'Server error' });
    }
};
