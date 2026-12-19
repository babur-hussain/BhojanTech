import mongoose, { Schema, Document } from 'mongoose';
import crypto from 'crypto';
import { fieldEncryption } from 'mongoose-field-encryption';
import { getFieldEncryptionSecret } from '../utils/security';
import {
    decryptCustomerRecord,
    decryptCustomerList,
    decryptPopulatedCustomerList,
    withEncryptedPhoneSelect,
} from '../utils/customerEncryption';

export {
    decryptCustomerPhone,
    decryptCustomerRecord,
    decryptCustomerList,
    decryptPopulatedCustomer,
    decryptPopulatedCustomerList,
    withEncryptedPhoneSelect,
} from '../utils/customerEncryption';

export function computePhoneHash(phone: string): string {
    const normalized = String(phone || '').trim();
    return crypto
        .createHmac('sha256', getFieldEncryptionSecret())
        .update(normalized)
        .digest('hex');
}

export function extractPhoneLast4(phone: string): string {
    const digits = String(phone || '').replace(/\D/g, '');
    return digits.slice(-4);
}

export type CustomerTier = 'BRONZE' | 'SILVER' | 'GOLD' | 'PLATINUM';
export type CustomerSegment = 'VIP' | 'REGULAR' | 'OCCASIONAL' | 'LAPSED' | 'NEW';

export interface ICustomer extends Document {
    restaurantId: mongoose.Types.ObjectId;
    phone: string;
    phoneHash?: string;
    phoneLast4?: string;
    name: string;
    email?: string;
    firstVisitDate: Date;
    lastVisitDate: Date;
    totalVisits: number;
    totalSpend: number;
    avgOrderValue: number;
    favoriteItems: { menuItemId: mongoose.Types.ObjectId; name: string; count: number }[];
    birthdayMonth?: number; // 1-12
    loyaltyPoints: number;
    heldPoints: number;
    tier: CustomerTier;
    tierValidUntil?: Date;
    tierSince?: Date;
    segment: CustomerSegment;
    referralCode: string;
    referredBy?: string; // referral code of the referrer
    smsOptIn: boolean;
    whatsappOptIn: boolean;
    preferredLanguage?: 'en' | 'hi';
    consentState?: {
        WHATSAPP?: {
            MARKETING?: 'GRANTED' | 'WITHDRAWN';
            LOYALTY_UPDATES?: 'GRANTED' | 'WITHDRAWN';
            TRANSACTIONAL?: 'GRANTED' | 'WITHDRAWN';
            updatedAt?: Date;
        };
        SMS?: {
            MARKETING?: 'GRANTED' | 'WITHDRAWN';
            LOYALTY_UPDATES?: 'GRANTED' | 'WITHDRAWN';
            TRANSACTIONAL?: 'GRANTED' | 'WITHDRAWN';
            updatedAt?: Date;
        };
    };
    dob?: Date;
    notes: string;
    otp?: string;
    otpExpiresAt?: Date;
    otpAttempts?: number;
    isAnonymized?: boolean;
    anonymizedAt?: Date;
    decryptFieldsSync?: () => void;
    encryptFieldsSync?: () => void;
}

const CustomerSchema: Schema = new Schema(
    {
        restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true, index: true },
        phone: { type: String, required: true, index: true },
        phoneHash: { type: String, index: true },
        phoneLast4: { type: String, index: true },
        name: { type: String, required: true },
        email: { type: String },
        firstVisitDate: { type: Date, required: true },
        lastVisitDate: { type: Date, required: true },
        totalVisits: { type: Number, default: 0 },
        totalSpend: { type: Number, default: 0 },
        avgOrderValue: { type: Number, default: 0 },
        favoriteItems: [
            {
                menuItemId: { type: Schema.Types.ObjectId, ref: 'MenuItem' },
                name: { type: String },
                count: { type: Number, default: 1 },
            },
        ],
        birthdayMonth: { type: Number, min: 1, max: 12 },
        loyaltyPoints: { type: Number, default: 0 },
        heldPoints: { type: Number, default: 0, min: 0 },
        tier: { type: String, enum: ['BRONZE', 'SILVER', 'GOLD', 'PLATINUM'], default: 'BRONZE' },
        tierValidUntil: { type: Date },
        tierSince: { type: Date },
        segment: { type: String, enum: ['VIP', 'REGULAR', 'OCCASIONAL', 'LAPSED', 'NEW'], default: 'NEW' },
        referralCode: { type: String, unique: true, required: true, index: true },
        referredBy: { type: String },
        smsOptIn: { type: Boolean, default: false },
        whatsappOptIn: { type: Boolean, default: false },
        preferredLanguage: { type: String, enum: ['en', 'hi'] },
        consentState: {
            WHATSAPP: {
                MARKETING: { type: String, enum: ['GRANTED', 'WITHDRAWN'] },
                LOYALTY_UPDATES: { type: String, enum: ['GRANTED', 'WITHDRAWN'] },
                TRANSACTIONAL: { type: String, enum: ['GRANTED', 'WITHDRAWN'] },
                updatedAt: { type: Date },
            },
            SMS: {
                MARKETING: { type: String, enum: ['GRANTED', 'WITHDRAWN'] },
                LOYALTY_UPDATES: { type: String, enum: ['GRANTED', 'WITHDRAWN'] },
                TRANSACTIONAL: { type: String, enum: ['GRANTED', 'WITHDRAWN'] },
                updatedAt: { type: Date },
            },
        },
        dob: { type: Date },
        notes: { type: String, default: '' },
        otp: { type: String },
        otpExpiresAt: { type: Date },
        otpAttempts: { type: Number, default: 0 },
        isAnonymized: { type: Boolean, default: false },
        anonymizedAt: { type: Date },
    },
    { timestamps: true }
);

// Compound unique — one customer profile per phone per restaurant
CustomerSchema.index({ restaurantId: 1, phone: 1 }, { unique: true });
CustomerSchema.index({ restaurantId: 1, phoneHash: 1 });
CustomerSchema.index({ restaurantId: 1, phoneLast4: 1 });
CustomerSchema.index({ restaurantId: 1, segment: 1 });
CustomerSchema.index({ restaurantId: 1, tier: 1 });
CustomerSchema.index({ restaurantId: 1, birthdayMonth: 1 });
CustomerSchema.index({ restaurantId: 1, createdAt: -1 });
CustomerSchema.index({ restaurantId: 1, lastVisitDate: -1 });

// Maintain blind index before fieldEncryption encrypts `phone`
CustomerSchema.pre('validate', function (next) {
    if (this.phone && typeof this.phone === 'string' && !this.phone.includes(':')) {
        this.phoneHash = computePhoneHash(this.phone);
        this.phoneLast4 = extractPhoneLast4(this.phone);
    }
    next();
});

// Encrypt phone at rest for PII compliance
CustomerSchema.plugin(fieldEncryption, {
    fields: ['phone'],
    secret: getFieldEncryptionSecret(),
    saltGenerator: (secret: string) => secret.substring(0, 16),
});

export interface ICustomerModel extends mongoose.Model<ICustomer> {
    findByPhone(restaurantId: any, phone: string): Promise<ICustomer | null>;
}

CustomerSchema.statics.findByPhone = async function(restaurantId: any, phone: string) {
    const hash = computePhoneHash(phone);
    const byHash = await this.findOne({ restaurantId, phoneHash: hash });
    if (byHash) return decryptCustomerRecord(byHash);

    // Legacy fallback for rows written before phoneHash existed
    const dummy = new this({ phone });
    if (dummy.encryptFieldsSync) dummy.encryptFieldsSync();
    const legacy = await this.findOne({ restaurantId, phone: dummy.phone });
    return legacy ? decryptCustomerRecord(legacy) : null;
};

export const Customer = mongoose.model<ICustomer, ICustomerModel>('Customer', CustomerSchema);
