import mongoose, { Schema, Document } from 'mongoose';

export interface ILoyaltyIncident extends Document {
    restaurantId: mongoose.Types.ObjectId;
    customerId?: mongoose.Types.ObjectId;
    orderId?: mongoose.Types.ObjectId;
    kind?:
      | 'LOYALTY_SHORTFALL'
      | 'COUPON_OVERRUN'
      | 'VOUCHER_OVERRUN'
      | 'STAMP_REVERSAL_AFTER_USE'
      | 'WALLET_RECONCILIATION'
      | 'WALLET_TOPUP_MISMATCH'
      | 'WALLET_BALANCE_CAP_OVERRUN'
      | 'WALLET_HOLD_SHORTFALL'
      | 'WALLET_LATE_CAPTURE'
      | 'WALLET_SPEND_REVERSAL'
      | 'MESSAGING_FAILURE_SPIKE'
      | 'MESSAGING_BUDGET_AUTO_PAUSE'
      | 'GIFTCARD_REVEAL_FAILED'
      | 'WALLET_TOPUP_REFUND_DISPUTE'
      | 'GIFTCARD_REFUND_DISPUTE'
      | 'ORDER_REFUND_DISPUTE';
    externalEventId?: string;
    metadata?: Record<string, any>;
    journeyId?: mongoose.Types.ObjectId;
    couponId?: mongoose.Types.ObjectId;
    voucherId?: mongoose.Types.ObjectId;
    stampCardId?: mongoose.Types.ObjectId;
    walletId?: mongoose.Types.ObjectId;
    topupId?: mongoose.Types.ObjectId;
    giftCardId?: mongoose.Types.ObjectId;
    shortfallPoints: number;
    shortfallINR: number;
    status: 'OPEN' | 'RESOLVED';
    notes?: string;
    resolutionNote?: string;
    action?: 'WRITTEN_OFF' | 'RECOVERED';
    resolvedAt?: Date;
    resolvedBy?: mongoose.Types.ObjectId;
    createdAt: Date;
    updatedAt: Date;
}

const LoyaltyIncidentSchema: Schema = new Schema(
    {
        restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true, index: true },
        customerId: { type: Schema.Types.ObjectId, ref: 'Customer' },
        orderId: { type: Schema.Types.ObjectId, ref: 'Order' },
        kind: {
            type: String,
            enum: [
              'LOYALTY_SHORTFALL',
              'COUPON_OVERRUN',
              'VOUCHER_OVERRUN',
              'STAMP_REVERSAL_AFTER_USE',
              'WALLET_RECONCILIATION',
              'WALLET_TOPUP_MISMATCH',
              'WALLET_BALANCE_CAP_OVERRUN',
              'WALLET_HOLD_SHORTFALL',
              'WALLET_LATE_CAPTURE',
              'WALLET_SPEND_REVERSAL',
              'MESSAGING_FAILURE_SPIKE',
              'MESSAGING_BUDGET_AUTO_PAUSE',
              'GIFTCARD_REVEAL_FAILED',
              'WALLET_TOPUP_REFUND_DISPUTE',
              'GIFTCARD_REFUND_DISPUTE',
              'ORDER_REFUND_DISPUTE',
            ],
            default: 'LOYALTY_SHORTFALL',
        },
        externalEventId: { type: String },
        metadata: { type: Schema.Types.Mixed },
        journeyId: { type: Schema.Types.ObjectId, ref: 'Journey' },
        couponId: { type: Schema.Types.ObjectId, ref: 'Coupon' },
        voucherId: { type: Schema.Types.ObjectId, ref: 'RewardVoucher' },
        stampCardId: { type: Schema.Types.ObjectId, ref: 'StampCard' },
        walletId: { type: Schema.Types.ObjectId, ref: 'Wallet' },
        topupId: { type: Schema.Types.ObjectId, ref: 'WalletTopup' },
        giftCardId: { type: Schema.Types.ObjectId, ref: 'GiftCard' },
        shortfallPoints: { type: Number, default: 0, min: 0 },
        shortfallINR: { type: Number, default: 0, min: 0 },
        status: { type: String, enum: ['OPEN', 'RESOLVED'], default: 'OPEN' },
        notes: { type: String },
        resolutionNote: { type: String },
        action: { type: String, enum: ['WRITTEN_OFF', 'RECOVERED'] },
        resolvedAt: { type: Date },
        resolvedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    },
    { timestamps: true }
);

LoyaltyIncidentSchema.index({ restaurantId: 1, status: 1, createdAt: -1 });
LoyaltyIncidentSchema.index(
    { restaurantId: 1, externalEventId: 1 },
    {
        name: 'incident_external_event_unique',
        unique: true,
        partialFilterExpression: { externalEventId: { $type: 'string' } },
    }
);

LoyaltyIncidentSchema.pre('save', function (next) {
    (this as any)._wasNew = this.isNew;
    next();
});

LoyaltyIncidentSchema.post('save', function (doc: any) {
    if (doc?._wasNew) {
        import('../utils/metrics')
            .then(({ incidentsCreatedCounter }) => {
                incidentsCreatedCounter.labels(String(doc.kind || 'UNKNOWN')).inc();
            })
            .catch(() => {});
    }
});

export const LoyaltyIncident = mongoose.model<ILoyaltyIncident>(
    'LoyaltyIncident',
    LoyaltyIncidentSchema
);
