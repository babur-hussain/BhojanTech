import mongoose, { Schema, Document } from 'mongoose';

export type LoyaltyTxType = 'EARNED' | 'REDEEMED' | 'REWARD_CLAIM' | 'BONUS' | 'EXPIRED' | 'APOLOGY_BONUS' | 'REVERSAL' | 'ADJUSTMENT';

export interface ILoyaltyTransaction extends Document {
    customerId: mongoose.Types.ObjectId;
    restaurantId: mongoose.Types.ObjectId;
    orderId?: mongoose.Types.ObjectId;
    type: LoyaltyTxType;
    points: number;          // positive = credit, negative = debit
    balanceBefore: number;
    balanceAfter: number;
    description: string;
    expiresAt?: Date;        // for EARNED transactions — when they will expire
    idempotencyKey?: string;
    consumed?: { lotId: mongoose.Types.ObjectId; points: number }[];
    actorUserId?: mongoose.Types.ObjectId;
    reason?: string;
    rewardId?: mongoose.Types.ObjectId;
    voucherId?: mongoose.Types.ObjectId;
    milestoneId?: mongoose.Types.ObjectId;
}

const LoyaltyTransactionSchema: Schema = new Schema(
    {
        customerId: { type: Schema.Types.ObjectId, ref: 'Customer', required: true, index: true },
        restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true, index: true },
        orderId: { type: Schema.Types.ObjectId, ref: 'Order' },
        type: { type: String, enum: ['EARNED', 'REDEEMED', 'REWARD_CLAIM', 'BONUS', 'EXPIRED', 'APOLOGY_BONUS', 'REVERSAL', 'ADJUSTMENT'], required: true },
        points: { type: Number, required: true },
        balanceBefore: { type: Number, required: true },
        balanceAfter: { type: Number, required: true },
        description: { type: String, required: true },
        expiresAt: { type: Date },
        idempotencyKey: { type: String },
        consumed: [
            {
                lotId: { type: Schema.Types.ObjectId, ref: 'LoyaltyLot', required: true },
                points: { type: Number, required: true },
            },
        ],
        actorUserId: { type: Schema.Types.ObjectId, ref: 'User' },
        reason: { type: String },
        rewardId: { type: Schema.Types.ObjectId, ref: 'LoyaltyReward' },
        voucherId: { type: Schema.Types.ObjectId, ref: 'RewardVoucher' },
        milestoneId: { type: Schema.Types.ObjectId, ref: 'LoyaltyMilestone' },
    },
    { timestamps: true }
);

LoyaltyTransactionSchema.index({ customerId: 1, createdAt: -1 });
LoyaltyTransactionSchema.index({ restaurantId: 1, createdAt: -1 });
LoyaltyTransactionSchema.index({ restaurantId: 1, type: 1, createdAt: -1 });
LoyaltyTransactionSchema.index({ restaurantId: 1, actorUserId: 1, createdAt: -1 });
LoyaltyTransactionSchema.index({ idempotencyKey: 1 }, { unique: true, sparse: true });

export const LoyaltyTransaction = mongoose.model<ILoyaltyTransaction>(
    'LoyaltyTransaction',
    LoyaltyTransactionSchema
);
