import mongoose, { Schema, Document } from 'mongoose';

export interface ITierTransition extends Document {
  restaurantId: mongoose.Types.ObjectId;
  branchId?: mongoose.Types.ObjectId | null;
  customerId: mongoose.Types.ObjectId;
  fromTier: string;
  toTier: string;
  direction: 'UPGRADE' | 'DOWNGRADE';
  date: string; // YYYY-MM-DD IST
  at: Date;
}

const TierTransitionSchema: Schema = new Schema(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
    branchId: { type: Schema.Types.ObjectId, ref: 'Branch', default: null },
    customerId: { type: Schema.Types.ObjectId, ref: 'Customer', required: true },
    fromTier: { type: String, required: true },
    toTier: { type: String, required: true },
    direction: { type: String, enum: ['UPGRADE', 'DOWNGRADE'], required: true },
    date: { type: String, required: true },
    at: { type: Date, required: true, default: Date.now },
  },
  { timestamps: false }
);

TierTransitionSchema.index({ restaurantId: 1, date: 1, direction: 1 });
TierTransitionSchema.index({ restaurantId: 1, branchId: 1, date: 1 });

export const TierTransition = mongoose.model<ITierTransition>('TierTransition', TierTransitionSchema);
