import mongoose, { Document, Schema } from 'mongoose';

export type PushTargetType = 'all' | 'restaurant' | 'role' | 'user' | 'topic';

export interface IPushNotificationLog extends Document {
    title: string;
    body: string;
    imageUrl?: string;
    channelId: string;
    targetType: PushTargetType;
    targetValue?: string;
    data?: Record<string, string>;
    sentCount: number;
    failureCount: number;
    status: 'sent' | 'partial' | 'failed';
    errorMessage?: string;
    sentBy: string;
    createdAt: Date;
    updatedAt: Date;
}

const PushNotificationLogSchema = new Schema<IPushNotificationLog>(
    {
        title: { type: String, required: true },
        body: { type: String, required: true },
        imageUrl: { type: String },
        channelId: { type: String, default: 'general' },
        targetType: {
            type: String,
            enum: ['all', 'restaurant', 'role', 'user', 'topic'],
            required: true,
        },
        targetValue: { type: String },
        data: { type: Schema.Types.Mixed },
        sentCount: { type: Number, default: 0 },
        failureCount: { type: Number, default: 0 },
        status: { type: String, enum: ['sent', 'partial', 'failed'], default: 'sent' },
        errorMessage: { type: String },
        sentBy: { type: String, default: 'super-admin' },
    },
    { timestamps: true }
);

export const PushNotificationLog = mongoose.model<IPushNotificationLog>(
    'PushNotificationLog',
    PushNotificationLogSchema
);
