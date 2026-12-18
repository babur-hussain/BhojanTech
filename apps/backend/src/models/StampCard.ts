import mongoose, { Document, Schema } from 'mongoose';

export type StampCardStatus = 'ACTIVE' | 'COMPLETED' | 'EXPIRED';

export interface IStampCard extends Document {
  restaurantId: mongoose.Types.ObjectId;
  customerId: mongoose.Types.ObjectId;
  programId: mongoose.Types.ObjectId;
  cardNumber: number;
  stampCount: number;
  status: StampCardStatus;
  startedAt: Date;
  lastStampAt?: Date | null;
  expiresAt?: Date | null;
  completedAt?: Date | null;
  voucherId?: mongoose.Types.ObjectId | null;
  createdAt: Date;
  updatedAt: Date;
}

const StampCardSchema: Schema = new Schema(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
    customerId: { type: Schema.Types.ObjectId, ref: 'Customer', required: true },
    programId: { type: Schema.Types.ObjectId, ref: 'StampProgram', required: true },
    cardNumber: { type: Number, required: true, min: 1 },
    stampCount: { type: Number, default: 0, min: 0 },
    status: { type: String, enum: ['ACTIVE', 'COMPLETED', 'EXPIRED'], default: 'ACTIVE' },
    startedAt: { type: Date, required: true, default: Date.now },
    lastStampAt: { type: Date, default: null },
    expiresAt: { type: Date, default: null },
    completedAt: { type: Date, default: null },
    voucherId: { type: Schema.Types.ObjectId, ref: 'RewardVoucher', default: null },
  },
  { timestamps: true }
);

StampCardSchema.index(
  { restaurantId: 1, customerId: 1, programId: 1 },
  { unique: true, partialFilterExpression: { status: 'ACTIVE' } }
);
StampCardSchema.index({ restaurantId: 1, customerId: 1, programId: 1, cardNumber: -1 });
StampCardSchema.index({ restaurantId: 1, status: 1, expiresAt: 1 });
StampCardSchema.index({ restaurantId: 1, completedAt: -1 });

export const StampCard = mongoose.model<IStampCard>('StampCard', StampCardSchema);
