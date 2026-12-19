import mongoose, { Document, Schema } from 'mongoose';

export interface IPushDeviceToken extends Document {
    userId: mongoose.Types.ObjectId;
    restaurantId?: mongoose.Types.ObjectId;
    branchId?: mongoose.Types.ObjectId;
    role?: string;
    token: string;
    platform: 'android' | 'ios' | 'web';
    active: boolean;
    lastSeenAt: Date;
    createdAt: Date;
    updatedAt: Date;
}

const PushDeviceTokenSchema = new Schema<IPushDeviceToken>(
    {
        userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
        restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', index: true },
        branchId: { type: Schema.Types.ObjectId, ref: 'Branch', index: true },
        role: { type: String, index: true },
        token: { type: String, required: true, unique: true },
        platform: { type: String, enum: ['android', 'ios', 'web'], default: 'android' },
        active: { type: Boolean, default: true, index: true },
        lastSeenAt: { type: Date, default: Date.now },
    },
    { timestamps: true }
);

export const PushDeviceToken = mongoose.model<IPushDeviceToken>('PushDeviceToken', PushDeviceTokenSchema);
