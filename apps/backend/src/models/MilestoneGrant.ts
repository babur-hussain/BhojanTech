import mongoose, { Document, Schema } from 'mongoose';

export interface IMilestoneGrant extends Document {
  restaurantId: mongoose.Types.ObjectId;
  milestoneId: mongoose.Types.ObjectId;
  customerId: mongoose.Types.ObjectId;
  occurrenceKey: string;
  voucherId?: mongoose.Types.ObjectId | null;
  txId?: mongoose.Types.ObjectId | null;
  at: Date;
  createdAt: Date;
  updatedAt: Date;
}

const MilestoneGrantSchema: Schema = new Schema(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
    milestoneId: { type: Schema.Types.ObjectId, ref: 'LoyaltyMilestone', required: true },
    customerId: { type: Schema.Types.ObjectId, ref: 'Customer', required: true },
    occurrenceKey: { type: String, required: true },
    voucherId: { type: Schema.Types.ObjectId, ref: 'RewardVoucher', default: null },
    txId: { type: Schema.Types.ObjectId, ref: 'LoyaltyTransaction', default: null },
    at: { type: Date, required: true, default: Date.now },
  },
  { timestamps: true }
);

MilestoneGrantSchema.index({ milestoneId: 1, customerId: 1, occurrenceKey: 1 }, { unique: true });
MilestoneGrantSchema.index({ restaurantId: 1, customerId: 1, at: -1 });

export const MilestoneGrant = mongoose.model<IMilestoneGrant>('MilestoneGrant', MilestoneGrantSchema);
