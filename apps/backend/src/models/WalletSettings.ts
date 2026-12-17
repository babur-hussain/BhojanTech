import mongoose, { Schema, Document } from 'mongoose';

export interface IWalletSettings extends Document {
  restaurantId: mongoose.Types.ObjectId;
  walletEnabled: boolean;                    // default false
  giftCardsEnabled: boolean;                 // default false
  maxWalletBalanceINR: number;               // default 20000
  maxTopupPerTransactionINR: number;         // default 10000
  maxTopupPerDayINR: number;                 // default 20000 (per customer)
  minTopupINR: number;                       // default 100
  allowCustomTopupAmount: boolean;           // default true
  customTopupGetsBonus: boolean;             // default false
  walletSpendOtpThresholdINR: number | null; // default 500 (0 = always, null = never)
  earnPointsOnWalletSpend: boolean;          // default true
  earnPointsOnTopup: boolean;                // default false
  earnPointsOnGiftCardPurchase: boolean;     // default false
  giftCardValidityMonths: number;            // default 12 (min 12)
  giftCardMinINR: number;                    // default 100
  giftCardMaxINR: number;                    // default 10000
  bonusExpiryDefaultDays: number | null;     // null = never
  walletBranchRestriction: boolean;          // default false
  walletBranchIds: mongoose.Types.ObjectId[];
  refundApprovalThresholdINR: number;        // default 1000
  adjustmentApprovalThresholdINR: number;    // default 500
  maxManualAdjustmentINR: number;            // default 5000
  maxCounterTopupPerDayINR: number;          // default 50000 (per actor)
  walletTermsText: string;
}

const WalletSettingsSchema: Schema = new Schema(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true, unique: true, index: true },
    walletEnabled: { type: Boolean, default: false },
    giftCardsEnabled: { type: Boolean, default: false },
    maxWalletBalanceINR: { type: Number, default: 20000, min: 100 },
    maxTopupPerTransactionINR: { type: Number, default: 10000, min: 1 },
    maxTopupPerDayINR: { type: Number, default: 20000, min: 1 },
    minTopupINR: { type: Number, default: 100, min: 1 },
    allowCustomTopupAmount: { type: Boolean, default: true },
    customTopupGetsBonus: { type: Boolean, default: false },
    walletSpendOtpThresholdINR: { type: Number, default: 500, min: 0 },
    earnPointsOnWalletSpend: { type: Boolean, default: true },
    earnPointsOnTopup: { type: Boolean, default: false },
    earnPointsOnGiftCardPurchase: { type: Boolean, default: false },
    giftCardValidityMonths: { type: Number, default: 12, min: 12 },
    giftCardMinINR: { type: Number, default: 100, min: 1 },
    giftCardMaxINR: { type: Number, default: 10000, min: 1 },
    bonusExpiryDefaultDays: { type: Number, default: null, min: 1 },
    walletBranchRestriction: { type: Boolean, default: false },
    walletBranchIds: [{ type: Schema.Types.ObjectId, ref: 'Branch' }],
    refundApprovalThresholdINR: { type: Number, default: 1000, min: 0 },
    adjustmentApprovalThresholdINR: { type: Number, default: 500, min: 0 },
    maxManualAdjustmentINR: { type: Number, default: 5000, min: 1 },
    maxCounterTopupPerDayINR: { type: Number, default: 50000, min: 1 },
    walletTermsText: {
      type: String,
      default:
        'Store wallet balances may be redeemed only at participating outlets. Bonus balances are promotional, non-refundable, and subject to expiry. Gift card balances are non-refundable once redeemed into the wallet.',
    },
  },
  { timestamps: true }
);

export const WalletSettings = mongoose.model<IWalletSettings>('WalletSettings', WalletSettingsSchema);
