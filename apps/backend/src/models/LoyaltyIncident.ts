import mongoose, { Schema, Document } from 'mongoose';

export interface ILoyaltyIncident extends Document {
    restaurantId: mongoose.Types.ObjectId;
    customerId?: mongoose.Types.ObjectId;
    orderId: mongoose.Types.ObjectId;
    kind?: 'LOYALTY_SHORTFALL' | 'COUPON_OVERRUN' | 'VOUCHER_OVERRUN' | 'STAMP_REVERSAL_AFTER_USE';
    couponId?: mongoose.Types.ObjectId;
    voucherId?: mongoose.Types.ObjectId;
    stampCardId?: mongoose.Types.ObjectId;
    shortfallPoints: number;
    shortfallINR: number;
    status: 'OPEN' | 'RESOLVED';
    notes?: string;
    resolutionNote?: string;
    action?: 'WRITTEN_OFF' | 'RECOVERED';
    resolvedAt?: Date;
    resolvedBy?: mongoose.Types.ObjectId;
    createdAt: Date;
    updatedAt: Date;
}

const LoyaltyIncidentSchema: Schema = new Schema(
    {
        restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true, index: true },
        customerId: { type: Schema.Types.ObjectId, ref: 'Customer' },
        orderId: { type: Schema.Types.ObjectId, ref: 'Order', required: true },
        kind: {
            type: String,
            enum: ['LOYALTY_SHORTFALL', 'COUPON_OVERRUN', 'VOUCHER_OVERRUN', 'STAMP_REVERSAL_AFTER_USE'],
            default: 'LOYALTY_SHORTFALL',
        },
        couponId: { type: Schema.Types.ObjectId, ref: 'Coupon' },
        voucherId: { type: Schema.Types.ObjectId, ref: 'RewardVoucher' },
        stampCardId: { type: Schema.Types.ObjectId, ref: 'StampCard' },
        shortfallPoints: { type: Number, default: 0, min: 0 },
        shortfallINR: { type: Number, default: 0, min: 0 },
        status: { type: String, enum: ['OPEN', 'RESOLVED'], default: 'OPEN' },
        notes: { type: String },
        resolutionNote: { type: String },
        action: { type: String, enum: ['WRITTEN_OFF', 'RECOVERED'] },
        resolvedAt: { type: Date },
        resolvedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    },
    { timestamps: true }
);

LoyaltyIncidentSchema.index({ restaurantId: 1, status: 1, createdAt: -1 });

export const LoyaltyIncident = mongoose.model<ILoyaltyIncident>(
    'LoyaltyIncident',
    LoyaltyIncidentSchema
);
