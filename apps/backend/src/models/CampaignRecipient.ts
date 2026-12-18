import mongoose, { Schema, Document } from 'mongoose';

export interface ICampaignRecipient extends Document {
    campaignId: mongoose.Types.ObjectId;
    customerId: mongoose.Types.ObjectId;
    restaurantId: mongoose.Types.ObjectId;
    phone: string;
    channel?: 'WHATSAPP' | 'SMS';
    status?: 'SCHEDULED' | 'SENT' | 'DELIVERED' | 'READ' | 'SUPPRESSED' | 'HOLDOUT' | 'SKIPPED' | 'FAILED';
    reasonCode?: string;
    messageLogId?: mongoose.Types.ObjectId;
    isHoldout?: boolean;
    sentAt?: Date;
    smsSent: boolean;
    whatsappSent?: boolean;
    responded: boolean;
    respondedAt?: Date;
    reversedAt?: Date;
    orderId?: mongoose.Types.ObjectId;   // order placed after receiving campaign
    revenueFromOrder: number;
}

const CampaignRecipientSchema: Schema = new Schema(
    {
        campaignId: { type: Schema.Types.ObjectId, ref: 'Campaign', required: true, index: true },
        customerId: { type: Schema.Types.ObjectId, ref: 'Customer', required: true, index: true },
        restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true, index: true },
        phone: { type: String, required: true },
        channel: { type: String, enum: ['WHATSAPP', 'SMS'] },
        status: {
            type: String,
            enum: ['SCHEDULED', 'SENT', 'DELIVERED', 'READ', 'SUPPRESSED', 'HOLDOUT', 'SKIPPED', 'FAILED'],
            default: 'SCHEDULED',
        },
        reasonCode: { type: String },
        messageLogId: { type: Schema.Types.ObjectId, ref: 'MessageLog' },
        isHoldout: { type: Boolean, default: false },
        sentAt: { type: Date },
        smsSent: { type: Boolean, default: false },
        whatsappSent: { type: Boolean, default: false },
        responded: { type: Boolean, default: false },
        respondedAt: { type: Date },
        reversedAt: { type: Date },
        orderId: { type: Schema.Types.ObjectId, ref: 'Order' },
        revenueFromOrder: { type: Number, default: 0 },
    },
    { timestamps: true }
);

CampaignRecipientSchema.index({ campaignId: 1, customerId: 1 }, { unique: true });
CampaignRecipientSchema.index({ restaurantId: 1, respondedAt: -1 });

export const CampaignRecipient = mongoose.model<ICampaignRecipient>(
    'CampaignRecipient',
    CampaignRecipientSchema
);
