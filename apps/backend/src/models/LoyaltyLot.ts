import mongoose, { Schema, Document } from 'mongoose';

export type LoyaltyLotSource = 'EARN' | 'BONUS' | 'REFERRAL' | 'APOLOGY' | 'MILESTONE' | 'LEGACY' | 'RESTORED' | 'ADJUSTMENT';
export type LoyaltyLotStatus = 'ACTIVE' | 'CONSUMED' | 'EXPIRED' | 'REVERSED';

export interface ILoyaltyLot extends Document {
    customerId: mongoose.Types.ObjectId;
    restaurantId: mongoose.Types.ObjectId;
    sourceTxId: mongoose.Types.ObjectId;
    orderId?: mongoose.Types.ObjectId;
    source: LoyaltyLotSource;
    pointsOriginal: number;
    pointsRemaining: number;
    earnedAt: Date;
    expiresAt: Date | null; // null = never expires
    status: LoyaltyLotStatus;
    createdAt: Date;
    updatedAt: Date;
}

const LoyaltyLotSchema: Schema = new Schema(
    {
        customerId: { type: Schema.Types.ObjectId, ref: 'Customer', required: true },
        restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
        sourceTxId: { type: Schema.Types.ObjectId, ref: 'LoyaltyTransaction', required: true },
        orderId: { type: Schema.Types.ObjectId, ref: 'Order' },
        source: {
            type: String,
            enum: ['EARN', 'BONUS', 'REFERRAL', 'APOLOGY', 'MILESTONE', 'LEGACY', 'RESTORED', 'ADJUSTMENT'],
            required: true,
        },
        pointsOriginal: { type: Number, required: true, min: 0 },
        pointsRemaining: { type: Number, required: true, min: 0 },
        earnedAt: { type: Date, required: true, default: Date.now },
        expiresAt: { type: Date, default: null },
        status: {
            type: String,
            enum: ['ACTIVE', 'CONSUMED', 'EXPIRED', 'REVERSED'],
            default: 'ACTIVE',
        },
    },
    { timestamps: true }
);

LoyaltyLotSchema.index({ customerId: 1, status: 1, expiresAt: 1 });
LoyaltyLotSchema.index({ restaurantId: 1, status: 1, expiresAt: 1 });

export const LoyaltyLot = mongoose.model<ILoyaltyLot>('LoyaltyLot', LoyaltyLotSchema);
