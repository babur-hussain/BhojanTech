import mongoose, { Schema, Document } from 'mongoose';

export type WalletTxType =
  | 'TOPUP'
  | 'BONUS'
  | 'SPEND'
  | 'SPEND_REVERSAL'
  | 'GIFTCARD_REDEEM'
  | 'REFUND_PAYOUT'
  | 'BONUS_EXPIRY'
  | 'ADJUSTMENT'
  | 'TOPUP_REVERSAL';

export type WalletChannel = 'POS' | 'ONLINE' | 'ADMIN' | 'SYSTEM';

export interface IWalletConsumedAllocation {
  bucket: 'BONUS' | 'GIFT' | 'PAID';
  lotId?: mongoose.Types.ObjectId;
  paise: number;
}

export interface IWalletTransaction extends Document {
  restaurantId: mongoose.Types.ObjectId;
  walletId: mongoose.Types.ObjectId;
  customerId: mongoose.Types.ObjectId;
  type: WalletTxType;
  deltas: {
    paid: number;
    gift: number;
    bonus: number;
  };
  balancesAfter: {
    paid: number;
    gift: number;
    bonus: number;
    total: number;
  };
  orderId?: mongoose.Types.ObjectId;
  invoiceId?: mongoose.Types.ObjectId;
  topupId?: mongoose.Types.ObjectId;
  giftCardId?: mongoose.Types.ObjectId;
  refundRequestId?: mongoose.Types.ObjectId;
  adjustmentRequestId?: mongoose.Types.ObjectId;
  consumed?: IWalletConsumedAllocation[];
  channel: WalletChannel;
  actorUserId?: mongoose.Types.ObjectId;
  reason?: string;
  minorScale?: 1 | 100 | 1000;
  idempotencyKey: string;
  at: Date;
  createdAt: Date;
  updatedAt: Date;
}

const WalletTransactionSchema: Schema = new Schema(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true, index: true },
    walletId: { type: Schema.Types.ObjectId, ref: 'Wallet', required: true, index: true },
    customerId: { type: Schema.Types.ObjectId, ref: 'Customer', required: true, index: true },
    type: {
      type: String,
      enum: [
        'TOPUP',
        'BONUS',
        'SPEND',
        'SPEND_REVERSAL',
        'GIFTCARD_REDEEM',
        'REFUND_PAYOUT',
        'BONUS_EXPIRY',
        'ADJUSTMENT',
        'TOPUP_REVERSAL',
      ],
      required: true,
    },
    deltas: {
      paid: { type: Number, required: true, validate: Number.isInteger },
      gift: { type: Number, required: true, validate: Number.isInteger },
      bonus: { type: Number, required: true, validate: Number.isInteger },
    },
    balancesAfter: {
      paid: { type: Number, required: true, min: 0, validate: Number.isInteger },
      gift: { type: Number, required: true, min: 0, validate: Number.isInteger },
      bonus: { type: Number, required: true, min: 0, validate: Number.isInteger },
      total: { type: Number, required: true, min: 0, validate: Number.isInteger },
    },
    orderId: { type: Schema.Types.ObjectId, ref: 'Order' },
    invoiceId: { type: Schema.Types.ObjectId, ref: 'Invoice' },
    topupId: { type: Schema.Types.ObjectId, ref: 'WalletTopup' },
    giftCardId: { type: Schema.Types.ObjectId, ref: 'GiftCard' },
    refundRequestId: { type: Schema.Types.ObjectId, ref: 'WalletRefundRequest' },
    adjustmentRequestId: { type: Schema.Types.ObjectId, ref: 'WalletAdjustmentRequest' },
    consumed: [
      {
        _id: false,
        bucket: { type: String, enum: ['BONUS', 'GIFT', 'PAID'], required: true },
        lotId: { type: Schema.Types.ObjectId, ref: 'WalletBonusLot' },
        paise: { type: Number, required: true, min: 1, validate: Number.isInteger },
      },
    ],
    channel: {
      type: String,
      enum: ['POS', 'ONLINE', 'ADMIN', 'SYSTEM'],
      required: true,
      default: 'SYSTEM',
    },
    actorUserId: { type: Schema.Types.ObjectId, ref: 'User' },
    reason: { type: String },
    minorScale: { type: Number, enum: [1, 100, 1000] },
    idempotencyKey: { type: String, required: true, unique: true },
    at: { type: Date, required: true, default: Date.now },
  },
  { timestamps: true }
);

WalletTransactionSchema.index({ restaurantId: 1, customerId: 1, at: -1 });
WalletTransactionSchema.index({ restaurantId: 1, type: 1, at: -1 });
WalletTransactionSchema.index({ restaurantId: 1, actorUserId: 1, at: -1 });
WalletTransactionSchema.index({ restaurantId: 1, orderId: 1 });

export const WalletTransaction = mongoose.model<IWalletTransaction>('WalletTransaction', WalletTransactionSchema);
