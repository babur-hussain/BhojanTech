import mongoose, { Schema, Document } from 'mongoose';

export type WalletRefundPayoutMode = 'CASH' | 'UPI_MANUAL' | 'BANK_MANUAL';
export type WalletRefundStatus = 'PENDING_APPROVAL' | 'APPROVED' | 'PAID' | 'REJECTED';

export interface IWalletRefundRequest extends Document {
  restaurantId: mongoose.Types.ObjectId;
  customerId: mongoose.Types.ObjectId;
  walletId: mongoose.Types.ObjectId;
  amountPaise: number;
  payoutMode: WalletRefundPayoutMode;
  reason: string;
  status: WalletRefundStatus;
  requestedBy: mongoose.Types.ObjectId;
  approvedBy?: mongoose.Types.ObjectId;
  approvedAt?: Date;
  rejectedBy?: mongoose.Types.ObjectId;
  rejectedAt?: Date;
  rejectedReason?: string;
  paidBy?: mongoose.Types.ObjectId;
  paidAt?: Date;
  payoutRef?: string;
  idempotencyKey: string;
  createdAt: Date;
  updatedAt: Date;
}

const WalletRefundRequestSchema: Schema = new Schema(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true, index: true },
    customerId: { type: Schema.Types.ObjectId, ref: 'Customer', required: true, index: true },
    walletId: { type: Schema.Types.ObjectId, ref: 'Wallet', required: true },
    amountPaise: { type: Number, required: true, min: 100, validate: Number.isInteger },
    payoutMode: {
      type: String,
      enum: ['CASH', 'UPI_MANUAL', 'BANK_MANUAL'],
      required: true,
    },
    reason: { type: String, required: true, minlength: 5, maxlength: 500 },
    status: {
      type: String,
      enum: ['PENDING_APPROVAL', 'APPROVED', 'PAID', 'REJECTED'],
      default: 'PENDING_APPROVAL',
    },
    requestedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    approvedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    approvedAt: { type: Date },
    rejectedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    rejectedAt: { type: Date },
    rejectedReason: { type: String },
    paidBy: { type: Schema.Types.ObjectId, ref: 'User' },
    paidAt: { type: Date },
    payoutRef: { type: String },
    idempotencyKey: { type: String, required: true, unique: true },
  },
  { timestamps: true }
);

WalletRefundRequestSchema.index({ restaurantId: 1, status: 1, createdAt: -1 });

export const WalletRefundRequest = mongoose.model<IWalletRefundRequest>(
  'WalletRefundRequest',
  WalletRefundRequestSchema
);
