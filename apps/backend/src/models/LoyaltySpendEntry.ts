import mongoose, { Schema, Document } from 'mongoose';

export interface ILoyaltySpendEntry extends Document {
    restaurantId: mongoose.Types.ObjectId;
    customerId: mongoose.Types.ObjectId;
    orderId: mongoose.Types.ObjectId;
    amountINR: number;
    at: Date;
    reversedAt?: Date;
}

const LoyaltySpendEntrySchema: Schema = new Schema(
    {
        restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
        customerId: { type: Schema.Types.ObjectId, ref: 'Customer', required: true },
        orderId: { type: Schema.Types.ObjectId, ref: 'Order', required: true },
        amountINR: { type: Number, required: true, min: 0 },
        at: { type: Date, required: true, default: Date.now },
        reversedAt: { type: Date },
    },
    { timestamps: true }
);

LoyaltySpendEntrySchema.index({ restaurantId: 1, orderId: 1 }, { unique: true });
LoyaltySpendEntrySchema.index({ restaurantId: 1, customerId: 1, at: -1 });

export const LoyaltySpendEntry = mongoose.model<ILoyaltySpendEntry>(
    'LoyaltySpendEntry',
    LoyaltySpendEntrySchema
);
