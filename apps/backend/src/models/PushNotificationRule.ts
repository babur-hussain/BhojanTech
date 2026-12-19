import mongoose, { Document, Schema } from 'mongoose';

export interface IPushNotificationRule extends Document {
    key: string;
    name: string;
    description: string;
    channelId: string;
    enabled: boolean;
    defaultTitle: string;
    defaultBody: string;
    updatedBy?: string;
    createdAt: Date;
    updatedAt: Date;
}

const PushNotificationRuleSchema = new Schema<IPushNotificationRule>(
    {
        key: { type: String, required: true, unique: true, index: true },
        name: { type: String, required: true },
        description: { type: String, default: '' },
        channelId: { type: String, default: 'orders' },
        enabled: { type: Boolean, default: true },
        defaultTitle: { type: String, default: '' },
        defaultBody: { type: String, default: '' },
        updatedBy: { type: String },
    },
    { timestamps: true }
);

export const PushNotificationRule = mongoose.model<IPushNotificationRule>(
    'PushNotificationRule',
    PushNotificationRuleSchema
);
