import mongoose, { Schema, Document } from 'mongoose';

export type LoyaltyRuleEffectType = 'MULTIPLIER' | 'FLAT_BONUS' | 'RATE_OVERRIDE';
export type LoyaltyRuleStacking = 'EXCLUSIVE' | 'STACKABLE';

export interface ILoyaltyRuleConditions {
    orderTypes?: ('DINE_IN' | 'TAKEAWAY' | 'DELIVERY')[];
    channels?: ('POS' | 'ONLINE' | 'QR')[];
    categoryIds?: mongoose.Types.ObjectId[];
    menuItemIds?: mongoose.Types.ObjectId[];
    tiers?: ('BRONZE' | 'SILVER' | 'GOLD' | 'PLATINUM')[];
    segments?: ('VIP' | 'REGULAR' | 'OCCASIONAL' | 'LAPSED' | 'NEW')[];
    daysOfWeek?: number[]; // 0 (Sun) - 6 (Sat) in IST
    timeFrom?: string;     // HH:mm IST
    timeTo?: string;       // HH:mm IST (may cross midnight e.g. 22:00 - 02:00)
    minBillINR?: number;
    dateFrom?: Date;
    dateTo?: Date;
    firstVisitOnly?: boolean;
    birthdayMonthOnly?: boolean;
}

export interface ILoyaltyRule extends Document {
    restaurantId: mongoose.Types.ObjectId;
    branchIds: mongoose.Types.ObjectId[]; // empty = all branches
    name: string;
    isActive: boolean;
    priority: number; // lower runs first
    effect: {
        type: LoyaltyRuleEffectType;
        value: number;
    };
    stacking: LoyaltyRuleStacking;
    conditions: ILoyaltyRuleConditions;
    maxPointsPerOrder?: number;
    createdAt: Date;
    updatedAt: Date;
}

const LoyaltyRuleSchema: Schema = new Schema(
    {
        restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true, index: true },
        branchIds: [{ type: Schema.Types.ObjectId, ref: 'Branch' }],
        name: { type: String, required: true, trim: true },
        isActive: { type: Boolean, default: true },
        priority: { type: Number, default: 100 },
        effect: {
            type: {
                type: String,
                enum: ['MULTIPLIER', 'FLAT_BONUS', 'RATE_OVERRIDE'],
                required: true,
            },
            value: { type: Number, required: true },
        },
        stacking: {
            type: String,
            enum: ['EXCLUSIVE', 'STACKABLE'],
            default: 'STACKABLE',
        },
        conditions: {
            orderTypes: [{ type: String, enum: ['DINE_IN', 'TAKEAWAY', 'DELIVERY'] }],
            channels: [{ type: String, enum: ['POS', 'ONLINE', 'QR'] }],
            categoryIds: [{ type: Schema.Types.ObjectId, ref: 'MenuCategory' }],
            menuItemIds: [{ type: Schema.Types.ObjectId, ref: 'MenuItem' }],
            tiers: [{ type: String, enum: ['BRONZE', 'SILVER', 'GOLD', 'PLATINUM'] }],
            segments: [{ type: String, enum: ['VIP', 'REGULAR', 'OCCASIONAL', 'LAPSED', 'NEW'] }],
            daysOfWeek: [{ type: Number, min: 0, max: 6 }],
            timeFrom: { type: String },
            timeTo: { type: String },
            minBillINR: { type: Number, min: 0 },
            dateFrom: { type: Date },
            dateTo: { type: Date },
            firstVisitOnly: { type: Boolean },
            birthdayMonthOnly: { type: Boolean },
        },
        maxPointsPerOrder: { type: Number, min: 0 },
    },
    { timestamps: true }
);

LoyaltyRuleSchema.index({ restaurantId: 1, isActive: 1, priority: 1 });

export const LoyaltyRule = mongoose.model<ILoyaltyRule>('LoyaltyRule', LoyaltyRuleSchema);
