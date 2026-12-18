import mongoose, { Schema, Document } from 'mongoose';

export interface ILoyaltyDailySnapshot extends Document {
  restaurantId: mongoose.Types.ObjectId;
  branchId: mongoose.Types.ObjectId | null;
  date: string; // YYYY-MM-DD in IST
  members: number;
  newMembers: number;
  activeMembers30d: number;
  activeMembers90d: number;
  orders: number;
  revenueINR: number;
  memberOrders: number;
  memberRevenueINR: number;
  anonymousOrders: number;
  anonymousRevenueINR: number;
  pointsIssued: number;
  pointsRedeemed: number;
  pointsExpired: number;
  pointsReversed: number;
  pointsLiability: number;
  pointsLiabilityINR: number;
  rewardClaims: number;
  couponRedemptions: number;
  couponDiscountINR: number;
  voucherUses: number;
  voucherDiscountINR: number;
  stampsAdded: number;
  cardsCompleted: number;
  walletTopupsINR: number;
  walletSpendINR: number;
  walletLiabilityINR: {
    paid: number;
    gift: number;
    bonus: number;
    total: number;
  };
  tierCounts: Record<string, number>;
  tierUpgrades: number;
  tierDowngrades: number;
  messagesSent: number;
  messagesDelivered: number;
  messageCostINR: number;
  attributedRevenueINR: number;
  createdAt: Date;
  updatedAt: Date;
}

const LoyaltyDailySnapshotSchema: Schema = new Schema(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
    branchId: { type: Schema.Types.ObjectId, ref: 'Branch', default: null },
    date: { type: String, required: true },
    members: { type: Number, default: 0 },
    newMembers: { type: Number, default: 0 },
    activeMembers30d: { type: Number, default: 0 },
    activeMembers90d: { type: Number, default: 0 },
    orders: { type: Number, default: 0 },
    revenueINR: { type: Number, default: 0 },
    memberOrders: { type: Number, default: 0 },
    memberRevenueINR: { type: Number, default: 0 },
    anonymousOrders: { type: Number, default: 0 },
    anonymousRevenueINR: { type: Number, default: 0 },
    pointsIssued: { type: Number, default: 0 },
    pointsRedeemed: { type: Number, default: 0 },
    pointsExpired: { type: Number, default: 0 },
    pointsReversed: { type: Number, default: 0 },
    pointsLiability: { type: Number, default: 0 },
    pointsLiabilityINR: { type: Number, default: 0 },
    rewardClaims: { type: Number, default: 0 },
    couponRedemptions: { type: Number, default: 0 },
    couponDiscountINR: { type: Number, default: 0 },
    voucherUses: { type: Number, default: 0 },
    voucherDiscountINR: { type: Number, default: 0 },
    stampsAdded: { type: Number, default: 0 },
    cardsCompleted: { type: Number, default: 0 },
    walletTopupsINR: { type: Number, default: 0 },
    walletSpendINR: { type: Number, default: 0 },
    walletLiabilityINR: {
      paid: { type: Number, default: 0 },
      gift: { type: Number, default: 0 },
      bonus: { type: Number, default: 0 },
      total: { type: Number, default: 0 },
    },
    tierCounts: { type: Schema.Types.Mixed, default: { BRONZE: 0, SILVER: 0, GOLD: 0, PLATINUM: 0 } },
    tierUpgrades: { type: Number, default: 0 },
    tierDowngrades: { type: Number, default: 0 },
    messagesSent: { type: Number, default: 0 },
    messagesDelivered: { type: Number, default: 0 },
    messageCostINR: { type: Number, default: 0 },
    attributedRevenueINR: { type: Number, default: 0 },
  },
  { timestamps: true }
);

LoyaltyDailySnapshotSchema.index({ restaurantId: 1, branchId: 1, date: 1 }, { unique: true });
LoyaltyDailySnapshotSchema.index({ restaurantId: 1, date: -1 });

export const LoyaltyDailySnapshot = mongoose.model<ILoyaltyDailySnapshot>(
  'LoyaltyDailySnapshot',
  LoyaltyDailySnapshotSchema
);
