import mongoose, { Schema, Document } from 'mongoose';

export interface ITierConfig {
    name: 'BRONZE' | 'SILVER' | 'GOLD' | 'PLATINUM';
    minSpend: number;
    maxSpend: number;       // -1 = unlimited
    discountPercent: number;
    earnMultiplier?: number; // default 1
    perks: string[];
}

export interface IFestivalOffer {
    name: string;
    multiplier: number;
    from: Date;
    to: Date;
}

export type EarnOnPolicy = 'GRAND_TOTAL' | 'SUBTOTAL_AFTER_DISCOUNT' | 'SUBTOTAL_BEFORE_DISCOUNT';
export type TierMode = 'LIFETIME' | 'ROLLING';
export type TierQualifiesOn = 'GRAND_TOTAL' | 'EARN_BASE';

export const DEFAULT_PROGRAM_NAME = 'Loyalty Club';

export function normalizeProgramName(raw?: unknown): string {
    if (typeof raw !== 'string') return DEFAULT_PROGRAM_NAME;
    const trimmed = raw.trim();
    if (!trimmed) return DEFAULT_PROGRAM_NAME;
    return trimmed.slice(0, 40);
}

export interface ILoyaltySettings extends Document {
    restaurantId: mongoose.Types.ObjectId;
    isEnabled: boolean;              // default false
    programName?: string;            // default 'Loyalty Club', max 40 chars
    // Earning
    pointsPerRupee: number;          // default 0.1 (1 pt per ₹10)
    earnOn: EarnOnPolicy;            // default 'GRAND_TOTAL'
    earnExcludesTax: boolean;        // default false
    earnExcludesRedeemedAmount: boolean; // default false
    excludedCategoryIds: mongoose.Types.ObjectId[];
    maxMultiplier: number;           // default 5
    tierDiscountStacksWithPoints: boolean; // default true
    // Tiers policy
    tierMode: TierMode;              // default 'LIFETIME'
    tierWindowMonths: number;        // default 12 (1-60)
    tierGraceDays: number;           // default 30 (0-180)
    tierQualifiesOn: TierQualifiesOn; // default 'GRAND_TOTAL'
    maxManualAdjustmentPoints: number; // default 5000
    reuseCodeAfterCancel?: boolean;  // default false for UNIQUE coupon codes
    couponsEnabled?: boolean;        // default false
    rewardsEnabled?: boolean;        // default false
    stampsEnabled?: boolean;         // default false
    milestonesEnabled?: boolean;     // default false
    insightsEnabled?: boolean;       // default false
    refundPointsOnVoucherExpiry?: boolean; // default false
    voucherExtensionDaysOnOrderCancel?: number; // default 7 (0-30)
    maxActiveVouchersPerCustomer?: number; // default 10 (1-50)
    maxManualVouchersPerDay?: number; // default 20 (per actor)
    // Redemption
    pointsPerRupeeRedemption: number; // default 10 (100 pts = ₹10)
    minimumRedemptionPoints: number; // default 500
    maxRedemptionPercent: number;    // 0-100, default 100
    // Expiry
    expiryMonths: number;            // default 12 (0 = never expire)
    // Bonus events
    firstVisitBonusPoints: number;   // default 500
    referralBonusPoints: number;     // default 200
    refereeBonusPoints: number;      // default 0
    birthdayMultiplier: number;      // default 3
    festivalOffers: IFestivalOffer[];
    // Tiers
    tiers: ITierConfig[];
    // SMS
    smsLanguage: 'EN' | 'HI';
    msg91AuthKey: string;
    msg91SenderId: string;
    msg91TemplateOtp?: string;
    msg91TemplateCampaign?: string;
    msg91TemplatePoints?: string;
    // Insights, NBO, Anomaly Controls & Optional AI (all additive & safe defaults)
    offerBudgetPerCustomerQuarterINR?: number;
    maxOffersPerCustomerPerMonth?: number;
    maxPointsRedeemedPerCustomerPerDay?: number | null;
    redemptionOtpThresholdPoints?: number | null;
    anomalySettings?: {
        minSampleSize?: number;
        zScoreThreshold?: number;
        ownerWhatsAppAlerts?: boolean;
    };
    aiInsightsEnabled?: boolean;
    aiConsentAcknowledged?: {
        acknowledged: boolean;
        actorUserId?: mongoose.Types.ObjectId;
        acknowledgedAt?: Date;
        noticeText?: string;
    };
    aiDailyLimit?: number;
}

const LoyaltySettingsSchema: Schema = new Schema(
    {
        restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true, unique: true, index: true },
        isEnabled: { type: Boolean, default: false },
        programName: { type: String, trim: true, maxlength: 40, default: DEFAULT_PROGRAM_NAME },
        pointsPerRupee: { type: Number, default: 0.1 },
        earnOn: {
            type: String,
            enum: ['GRAND_TOTAL', 'SUBTOTAL_AFTER_DISCOUNT', 'SUBTOTAL_BEFORE_DISCOUNT'],
            default: 'GRAND_TOTAL',
        },
        earnExcludesTax: { type: Boolean, default: false },
        earnExcludesRedeemedAmount: { type: Boolean, default: false },
        excludedCategoryIds: [{ type: Schema.Types.ObjectId, ref: 'MenuCategory' }],
        maxMultiplier: { type: Number, default: 5, min: 1 },
        tierDiscountStacksWithPoints: { type: Boolean, default: true },
        tierMode: { type: String, enum: ['LIFETIME', 'ROLLING'], default: 'LIFETIME' },
        tierWindowMonths: { type: Number, default: 12, min: 1, max: 60 },
        tierGraceDays: { type: Number, default: 30, min: 0, max: 180 },
        tierQualifiesOn: { type: String, enum: ['GRAND_TOTAL', 'EARN_BASE'], default: 'GRAND_TOTAL' },
        maxManualAdjustmentPoints: { type: Number, default: 5000, min: 1 },
        reuseCodeAfterCancel: { type: Boolean, default: false },
        couponsEnabled: { type: Boolean, default: false },
        rewardsEnabled: { type: Boolean, default: false },
        stampsEnabled: { type: Boolean, default: false },
        milestonesEnabled: { type: Boolean, default: false },
        insightsEnabled: { type: Boolean, default: false },
        refundPointsOnVoucherExpiry: { type: Boolean, default: false },
        voucherExtensionDaysOnOrderCancel: { type: Number, default: 7, min: 0, max: 30 },
        maxActiveVouchersPerCustomer: { type: Number, default: 10, min: 1, max: 50 },
        maxManualVouchersPerDay: { type: Number, default: 20, min: 1, max: 500 },
        pointsPerRupeeRedemption: { type: Number, default: 10 },  // 100 pts = 10 rupees → 10 pts/rupee redeem rate
        minimumRedemptionPoints: { type: Number, default: 500 },
        maxRedemptionPercent: { type: Number, default: 100, min: 0, max: 100 },
        expiryMonths: { type: Number, default: 12 },
        firstVisitBonusPoints: { type: Number, default: 500 },
        referralBonusPoints: { type: Number, default: 200 },
        refereeBonusPoints: { type: Number, default: 0 },
        birthdayMultiplier: { type: Number, default: 3 },
        festivalOffers: [
            {
                name: { type: String },
                multiplier: { type: Number },
                from: { type: Date },
                to: { type: Date },
            },
        ],
        tiers: {
            type: [
                {
                    name: { type: String, enum: ['BRONZE', 'SILVER', 'GOLD', 'PLATINUM'] },
                    minSpend: { type: Number },
                    maxSpend: { type: Number },
                    discountPercent: { type: Number },
                    earnMultiplier: { type: Number, default: 1 },
                    perks: [{ type: String }],
                },
            ],
            default: [
                { name: 'BRONZE', minSpend: 0, maxSpend: 4999, discountPercent: 0, perks: [] },
                { name: 'SILVER', minSpend: 5000, maxSpend: 19999, discountPercent: 5, perks: ['5% discount on every bill'] },
                { name: 'GOLD', minSpend: 20000, maxSpend: 49999, discountPercent: 10, perks: ['10% discount', 'Priority seating'] },
                { name: 'PLATINUM', minSpend: 50000, maxSpend: -1, discountPercent: 15, perks: ['15% discount', 'Complimentary dessert on every visit'] },
            ],
        },
        smsLanguage: { type: String, enum: ['EN', 'HI'], default: 'EN' },
        msg91AuthKey: { type: String, default: '' },
        msg91SenderId: { type: String, default: 'RSTRNT' },
        msg91TemplateOtp: { type: String },
        msg91TemplateCampaign: { type: String },
        msg91TemplatePoints: { type: String },
        offerBudgetPerCustomerQuarterINR: { type: Number, default: 500, min: 0, max: 100000 },
        maxOffersPerCustomerPerMonth: { type: Number, default: 2, min: 0, max: 50 },
        maxPointsRedeemedPerCustomerPerDay: { type: Number, default: null, min: 1 },
        redemptionOtpThresholdPoints: { type: Number, default: null, min: 1 },
        anomalySettings: {
            minSampleSize: { type: Number, default: 5, min: 3, max: 100 },
            zScoreThreshold: { type: Number, default: 3.5, min: 1.5, max: 10 },
            ownerWhatsAppAlerts: { type: Boolean, default: false },
        },
        aiInsightsEnabled: { type: Boolean, default: false },
        aiConsentAcknowledged: {
            acknowledged: { type: Boolean, default: false },
            actorUserId: { type: Schema.Types.ObjectId, ref: 'User' },
            acknowledgedAt: { type: Date },
            noticeText: { type: String },
        },
        aiDailyLimit: { type: Number, default: 5, min: 1, max: 50 },
    },
    { timestamps: true }
);

export const LoyaltySettings = mongoose.model<ILoyaltySettings>('LoyaltySettings', LoyaltySettingsSchema);
