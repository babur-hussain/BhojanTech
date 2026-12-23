import mongoose, { Schema, Document } from 'mongoose';

export type WalletStatus = 'ACTIVE' | 'FROZEN';

export interface IWallet extends Document {
  restaurantId: mongoose.Types.ObjectId;
  customerId: mongoose.Types.ObjectId;
  paidPaise: number;
  giftPaise: number;
  bonusPaise: number;
  heldPaise: number;
  minorScale?: 1 | 100 | 1000;
  status: WalletStatus;
  frozenReason?: string;
  frozenAt?: Date;
  frozenBy?: mongoose.Types.ObjectId;
  version: number;
  createdAt: Date;
  updatedAt: Date;
}

const WalletSchema: Schema = new Schema(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true, index: true },
    customerId: { type: Schema.Types.ObjectId, ref: 'Customer', required: true },
    paidPaise: { type: Number, default: 0, min: 0, validate: Number.isInteger },
    giftPaise: { type: Number, default: 0, min: 0, validate: Number.isInteger },
    bonusPaise: { type: Number, default: 0, min: 0, validate: Number.isInteger },
    heldPaise: { type: Number, default: 0, min: 0, validate: Number.isInteger },
    minorScale: { type: Number, enum: [1, 100, 1000] },
    status: { type: String, enum: ['ACTIVE', 'FROZEN'], default: 'ACTIVE' },
    frozenReason: { type: String },
    frozenAt: { type: Date },
    frozenBy: { type: Schema.Types.ObjectId, ref: 'User' },
    version: { type: Number, default: 0, min: 0 },
  },
  { timestamps: true }
);

WalletSchema.index({ restaurantId: 1, customerId: 1 }, { unique: true });
WalletSchema.index({ restaurantId: 1, status: 1 });

export const Wallet = mongoose.model<IWallet>('Wallet', WalletSchema);
