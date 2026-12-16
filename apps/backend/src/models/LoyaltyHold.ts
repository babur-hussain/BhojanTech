import mongoose, { Schema, Document } from 'mongoose';

export type LoyaltyHoldStatus = 'HELD' | 'CAPTURED' | 'RELEASED' | 'EXPIRED';

export interface ILoyaltyHold extends Document {
    restaurantId: mongoose.Types.ObjectId;
    customerId: mongoose.Types.ObjectId;
    orderId: mongoose.Types.ObjectId;
    points: number;
    discountINR: number;
    status: LoyaltyHoldStatus;
    expiresAt: Date;
    idempotencyKey: string;
    createdAt: Date;
    updatedAt: Date;
}

const LoyaltyHoldSchema: Schema = new Schema(
    {
        restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true, index: true },
        customerId: { type: Schema.Types.ObjectId, ref: 'Customer', required: true, index: true },
        orderId: { type: Schema.Types.ObjectId, ref: 'Order', required: true, index: true },
        points: { type: Number, required: true, min: 1 },
        discountINR: { type: Number, required: true, min: 0 },
        status: {
            type: String,
            enum: ['HELD', 'CAPTURED', 'RELEASED', 'EXPIRED'],
            default: 'HELD',
        },
        expiresAt: { type: Date, required: true },
        idempotencyKey: { type: String, required: true, unique: true },
    },
    { timestamps: true }
);

LoyaltyHoldSchema.index({ customerId: 1, status: 1 });
LoyaltyHoldSchema.index({ status: 1, expiresAt: 1 });

export const LoyaltyHold = mongoose.model<ILoyaltyHold>('LoyaltyHold', LoyaltyHoldSchema);
