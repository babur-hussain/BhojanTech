import mongoose, { Schema, Document } from 'mongoose';

export type WalletAdjustmentStatus = 'PENDING_APPROVAL' | 'APPROVED' | 'REJECTED';

export interface IWalletAdjustmentRequest extends Document {
  restaurantId: mongoose.Types.ObjectId;
  customerId: mongoose.Types.ObjectId;
  walletId: mongoose.Types.ObjectId;
  bucket: 'PAID' | 'GIFT' | 'BONUS';
  amountPaise: number; // signed non-zero integer
  bonusExpiryDays?: number | null;
  reason: string;
  status: WalletAdjustmentStatus;
  requestedBy: mongoose.Types.ObjectId;
  approvedBy?: mongoose.Types.ObjectId;
  approvedAt?: Date;
  rejectedBy?: mongoose.Types.ObjectId;
  rejectedAt?: Date;
  rejectedReason?: string;
  idempotencyKey: string;
  createdAt: Date;
  updatedAt: Date;
}

const WalletAdjustmentRequestSchema: Schema = new Schema(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true, index: true },
    customerId: { type: Schema.Types.ObjectId, ref: 'Customer', required: true, index: true },
    walletId: { type: Schema.Types.ObjectId, ref: 'Wallet', required: true },
    bucket: { type: String, enum: ['PAID', 'GIFT', 'BONUS'], required: true },
    amountPaise: { type: Number, required: true, validate: Number.isInteger },
    bonusExpiryDays: { type: Number, default: null },
    reason: { type: String, required: true, minlength: 5, maxlength: 500 },
    status: {
      type: String,
      enum: ['PENDING_APPROVAL', 'APPROVED', 'REJECTED'],
      default: 'PENDING_APPROVAL',
    },
    requestedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    approvedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    approvedAt: { type: Date },
    rejectedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    rejectedAt: { type: Date },
    rejectedReason: { type: String },
    idempotencyKey: { type: String, required: true, unique: true },
  },
  { timestamps: true }
);

WalletAdjustmentRequestSchema.index({ restaurantId: 1, status: 1, createdAt: -1 });

export const WalletAdjustmentRequest = mongoose.model<IWalletAdjustmentRequest>(
  'WalletAdjustmentRequest',
  WalletAdjustmentRequestSchema
);
