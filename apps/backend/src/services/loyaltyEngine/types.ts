import { CustomerSegment, CustomerTier } from '../../models/Customer';
import { ITierConfig } from '../../models/LoyaltySettings';

export type LoyaltyChannel = 'POS' | 'ONLINE' | 'QR';
export type LoyaltyOrderType = 'DINE_IN' | 'TAKEAWAY' | 'DELIVERY';

export interface LoyaltyEngineLine {
    menuItemId?: string;
    categoryId?: string;
    name?: string;
    quantity: number;
    lineTotalINR: number;
}

export interface LoyaltyEvaluateInput {
    restaurantId: string;
    branchId?: string;
    customer?: {
        id?: string;
        phone?: string;
    };
    channel: LoyaltyChannel;
    orderType: LoyaltyOrderType;
    lines: LoyaltyEngineLine[];
    subtotalINR: number;
    discountsINR: number;
    taxINR: number;
    grandTotalINR: number;
    requestedRedeemPoints?: number;
    at: Date;
    isFirstVisit?: boolean;
    isBirthdayMonth?: boolean;
    applyTierDiscount?: boolean;
    walletPaidINR?: number;
}

export interface LoyaltyRuleBreakdownItem {
    source: 'BASE' | 'TIER' | 'RULE' | 'BIRTHDAY' | 'FESTIVAL' | 'FIRST_VISIT';
    ruleId?: string;
    name: string;
    effect: string;
    points: number;
}

export interface LoyaltyEvaluateOutput {
    enabled: boolean;
    tier: ITierConfig | undefined;
    tierMode?: 'LIFETIME' | 'ROLLING';
    tierValidUntil?: Date | null;
    spendNeededToRetain?: number;
    availableBalance?: number;
    tierDiscountINR: number;
    maxRedeemablePoints: number;
    redemptionOtpThresholdPoints?: number | null;
    maxPointsRedeemedPerCustomerPerDay?: number | null;
    remainingDailyRedeemPoints?: number | null;
    redemption: {
        points: number;
        discountINR: number;
        error?: string;
        maxAllowedPoints?: number;
    };
    earnBaseINR: number;
    earnPreview: {
        basePoints: number;
        bonusPoints: number;
        totalPoints: number;
        breakdown: LoyaltyRuleBreakdownItem[];
    };
    expiringSoon: {
        points: number;
        soonestExpiry: Date | null;
    };
}

export interface LoyaltyCommitInput extends LoyaltyEvaluateInput {
    orderId: string;
    customerName?: string;
    customerDob?: Date | null;
    referredByCode?: string;
    revision?: number;
    skipRedemption?: boolean;
}

export interface LoyaltySnapshot {
    engineVersion: string;
    tier: CustomerTier | string;
    pointsEarned: number;
    pointsRedeemed: number;
    redemptionDiscountINR: number;
    tierDiscountINR: number;
    earnBaseINR: number;
    rulesApplied: {
        ruleId?: string;
        name: string;
        effect: string;
        points: number;
    }[];
    newBalance: number;
    customerId?: string;
    customerName?: string;
    segment?: CustomerSegment;
}
