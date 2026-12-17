import mongoose, { Schema, Document } from 'mongoose';

export type WalletBonusLotStatus = 'ACTIVE' | 'CONSUMED' | 'EXPIRED' | 'REVERSED';

export interface IWalletBonusLot extends Document {
  restaurantId: mongoose.Types.ObjectId;
  walletId: mongoose.Types.ObjectId;
  customerId: mongoose.Types.ObjectId;
  sourceTxId: mongoose.Types.ObjectId;
  amountPaiseOriginal: number;
  remainingPaise: number;
  earnedAt: Date;
  expiresAt: Date | null;
  expiringNotifiedAt?: Date | null;
  status: WalletBonusLotStatus;
  createdAt: Date;
  updatedAt: Date;
}

const WalletBonusLotSchema: Schema = new Schema(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true, index: true },
    walletId: { type: Schema.Types.ObjectId, ref: 'Wallet', required: true, index: true },
    customerId: { type: Schema.Types.ObjectId, ref: 'Customer', required: true },
    sourceTxId: { type: Schema.Types.ObjectId, ref: 'WalletTransaction', required: true },
    amountPaiseOriginal: { type: Number, required: true, min: 0, validate: Number.isInteger },
    remainingPaise: { type: Number, required: true, min: 0, validate: Number.isInteger },
    earnedAt: { type: Date, required: true, default: Date.now },
    expiresAt: { type: Date, default: null },
    expiringNotifiedAt: { type: Date, default: null },
    status: {
      type: String,
      enum: ['ACTIVE', 'CONSUMED', 'EXPIRED', 'REVERSED'],
      default: 'ACTIVE',
    },
  },
  { timestamps: true }
);

WalletBonusLotSchema.index({ customerId: 1, status: 1, expiresAt: 1 });
WalletBonusLotSchema.index({ restaurantId: 1, status: 1, expiresAt: 1 });

export const WalletBonusLot = mongoose.model<IWalletBonusLot>('WalletBonusLot', WalletBonusLotSchema);
