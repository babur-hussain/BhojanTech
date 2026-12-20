import mongoose, { Schema, Document } from 'mongoose';

export type SessionDeviceType = 'web' | 'android' | 'ios';

export interface IDeviceSession extends Document {
  userId: mongoose.Types.ObjectId;
  restaurantId?: mongoose.Types.ObjectId | null;
  branchId?: mongoose.Types.ObjectId | null;
  sessionId: string;
  deviceType: SessionDeviceType;
  deviceName: string;
  deviceLabel?: string;
  browser?: string;
  operatingSystem?: string;
  userAgent?: string;
  ipAddress?: string;
  refreshTokenHash: string;
  isActive: boolean;
  isRevoked: boolean;
  revokedAt?: Date;
  revokedBy?: mongoose.Types.ObjectId | null;
  revocationReason?: string;
  lastActiveAt: Date;
  expiresAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

const DeviceSessionSchema = new Schema<IDeviceSession>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', default: null, index: true },
    branchId: { type: Schema.Types.ObjectId, ref: 'Branch', default: null },
    sessionId: { type: String, required: true, unique: true },
    deviceType: {
      type: String,
      enum: ['web', 'android', 'ios'],
      required: true,
    },
    deviceName: { type: String, required: true, maxlength: 160 },
    deviceLabel: { type: String, maxlength: 160 },
    browser: { type: String, maxlength: 80 },
    operatingSystem: { type: String, maxlength: 80 },
    userAgent: { type: String, maxlength: 512 },
    ipAddress: { type: String, maxlength: 64 },
    refreshTokenHash: { type: String, required: true, index: true },
    isActive: { type: Boolean, default: true, index: true },
    isRevoked: { type: Boolean, default: false, index: true },
    revokedAt: { type: Date },
    revokedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    revocationReason: { type: String, maxlength: 120 },
    lastActiveAt: { type: Date, default: Date.now },
    expiresAt: { type: Date, required: true },
  },
  { timestamps: true }
);

DeviceSessionSchema.index({ userId: 1, isActive: 1, isRevoked: 1, lastActiveAt: -1 });
DeviceSessionSchema.index({ restaurantId: 1, userId: 1, isActive: 1, isRevoked: 1 });
// Keep expired/revoked sessions for 30 days for auditability, then clean up via MongoDB TTL
DeviceSessionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 30 * 24 * 3600 });

export const DeviceSession =
  mongoose.models.DeviceSession ||
  mongoose.model<IDeviceSession>('DeviceSession', DeviceSessionSchema);
