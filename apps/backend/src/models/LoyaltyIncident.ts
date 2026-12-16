import mongoose, { Schema, Document } from 'mongoose';

export interface ILoyaltyIncident extends Document {
    restaurantId: mongoose.Types.ObjectId;
    customerId: mongoose.Types.ObjectId;
    orderId: mongoose.Types.ObjectId;
    shortfallPoints: number;
    shortfallINR: number;
    status: 'OPEN' | 'RESOLVED';
    notes?: string;
    createdAt: Date;
    updatedAt: Date;
}

const LoyaltyIncidentSchema: Schema = new Schema(
    {
        restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true, index: true },
        customerId: { type: Schema.Types.ObjectId, ref: 'Customer', required: true },
        orderId: { type: Schema.Types.ObjectId, ref: 'Order', required: true },
        shortfallPoints: { type: Number, required: true, min: 0 },
        shortfallINR: { type: Number, required: true, min: 0 },
        status: { type: String, enum: ['OPEN', 'RESOLVED'], default: 'OPEN' },
        notes: { type: String },
    },
    { timestamps: true }
);

LoyaltyIncidentSchema.index({ restaurantId: 1, status: 1, createdAt: -1 });

export const LoyaltyIncident = mongoose.model<ILoyaltyIncident>(
    'LoyaltyIncident',
    LoyaltyIncidentSchema
);
