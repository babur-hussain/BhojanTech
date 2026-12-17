import mongoose, { Schema, Document } from 'mongoose';

export type WalletHoldStatus = 'HELD' | 'CAPTURED' | 'RELEASED' | 'EXPIRED';

export interface IWalletHold extends Document {
  restaurantId: mongoose.Types.ObjectId;
  customerId: mongoose.Types.ObjectId;
  walletId: mongoose.Types.ObjectId;
  orderId: mongoose.Types.ObjectId;
  amountPaise: number;
  status: WalletHoldStatus;
  expiresAt: Date;
  idempotencyKey: string;
  createdAt: Date;
  updatedAt: Date;
}

const WalletHoldSchema: Schema = new Schema(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true, index: true },
    customerId: { type: Schema.Types.ObjectId, ref: 'Customer', required: true, index: true },
    walletId: { type: Schema.Types.ObjectId, ref: 'Wallet', required: true },
    orderId: { type: Schema.Types.ObjectId, ref: 'Order', required: true },
    amountPaise: { type: Number, required: true, min: 1, validate: Number.isInteger },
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

WalletHoldSchema.index({ restaurantId: 1, orderId: 1 });
WalletHoldSchema.index({ status: 1, expiresAt: 1 });
WalletHoldSchema.index({ restaurantId: 1, customerId: 1, status: 1 });

export const WalletHold = mongoose.model<IWalletHold>('WalletHold', WalletHoldSchema);
