import mongoose, { Schema, Document } from 'mongoose';

export type WalletTopupMethod = 'RAZORPAY' | 'STRIPE' | 'CASH' | 'UPI_COUNTER' | 'CARD_COUNTER';
export type WalletTopupStatus = 'PENDING' | 'SUCCEEDED' | 'FAILED' | 'EXPIRED' | 'REVERSED';

export interface IWalletTopup extends Document {
  restaurantId: mongoose.Types.ObjectId;
  branchId?: mongoose.Types.ObjectId;
  customerId: mongoose.Types.ObjectId;
  planId?: mongoose.Types.ObjectId | null;
  amountPaise: number;
  bonusPaise: number;
  minorScale?: 1 | 100 | 1000;
  bonusExpiryDays?: number | null;
  method: WalletTopupMethod;
  status: WalletTopupStatus;
  paymentRef?: string;
  razorpayOrderId?: string;
  razorpayPaymentId?: string;
  stripeSessionId?: string;
  stripePaymentIntentId?: string;
  collectedByUserId?: mongoose.Types.ObjectId;
  shiftOrRegisterRef?: string;
  expiresAt?: Date;
  completedAt?: Date;
  idempotencyKey: string;
  createdAt: Date;
  updatedAt: Date;
}

const WalletTopupSchema: Schema = new Schema(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true, index: true },
    branchId: { type: Schema.Types.ObjectId, ref: 'Branch', index: true },
    customerId: { type: Schema.Types.ObjectId, ref: 'Customer', required: true, index: true },
    planId: { type: Schema.Types.ObjectId, ref: 'WalletTopupPlan', default: null },
    amountPaise: { type: Number, required: true, min: 1, validate: Number.isInteger },
    bonusPaise: { type: Number, required: true, default: 0, min: 0, validate: Number.isInteger },
    minorScale: { type: Number, enum: [1, 100, 1000] },
    bonusExpiryDays: { type: Number, default: null },
    method: {
      type: String,
      enum: ['RAZORPAY', 'STRIPE', 'CASH', 'UPI_COUNTER', 'CARD_COUNTER'],
      required: true,
    },
    status: {
      type: String,
      enum: ['PENDING', 'SUCCEEDED', 'FAILED', 'EXPIRED', 'REVERSED'],
      default: 'PENDING',
    },
    paymentRef: { type: String },
    razorpayOrderId: { type: String },
    razorpayPaymentId: { type: String },
    stripeSessionId: { type: String, index: true, sparse: true },
    stripePaymentIntentId: { type: String },
    collectedByUserId: { type: Schema.Types.ObjectId, ref: 'User' },
    shiftOrRegisterRef: { type: String },
    expiresAt: { type: Date },
    completedAt: { type: Date },
    idempotencyKey: { type: String, required: true, unique: true },
  },
  { timestamps: true }
);

WalletTopupSchema.index({ restaurantId: 1, customerId: 1, createdAt: -1 });
WalletTopupSchema.index({ status: 1, expiresAt: 1 });
WalletTopupSchema.index({ restaurantId: 1, collectedByUserId: 1, createdAt: -1 });
WalletTopupSchema.index({ razorpayOrderId: 1 });

export const WalletTopup = mongoose.model<IWalletTopup>('WalletTopup', WalletTopupSchema);
