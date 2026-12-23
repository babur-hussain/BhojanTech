/**
 * Mobile Loyalty, Offers, Wallet, Gift Cards, Consent & Insights Types
 * Mirrors `docs/mobile-loyalty-contract.md` (apiCapabilityVersion 1).
 * Do NOT perform loyalty, tax, discount, or cap math on device — display server-returned figures only.
 */

export interface CapabilityFlags {
    loyaltyEnabled: boolean;
    couponsEnabled: boolean;
    rewardsEnabled: boolean;
    stampsEnabled: boolean;
    walletEnabled: boolean;
    giftCardsEnabled: boolean;
    messagingEnabled: boolean;
    consentCaptureEnabled: boolean;
}

export interface CapabilitiesResponse {
    apiCapabilityVersion: number;
    programName?: string;
    userId: string;
    role: string;
    restaurantId: string;
    branchId: string | null;
    outletContext?: {
        currencyCode?: string;
        currencySymbol?: string;
        locale?: string;
        timezone?: string;
        countryCode?: string;
        decimals?: number;
        taxConfig?: {
            mode?: string;
            pricingMode?: 'INCLUSIVE' | 'EXCLUSIVE';
            taxLabel?: string;
            taxIdLabel?: string;
            secondaryRegLabel?: string;
            defaultRate?: number;
            components?: Array<{ id?: string; name: string; sharePercent: number }>;
        };
    };
    permissions: string[];
    flags: CapabilityFlags;
    thresholds: {
        redemptionOtpRequired: {
            points: number | null;
            walletINR: number | null;
        };
        maxRedemptionPercent: number;
        maxPointsRedeemedPerCustomerPerDay: number | null;
        pointsPerRupeeRedemption: number;
        minimumRedemptionPoints: number;
    };
}

export interface LoyaltyCustomerSummary {
    _id: string;
    id?: string;
    name: string;
    phone: string;
    dob?: string;
    tier: 'BRONZE' | 'SILVER' | 'GOLD' | 'PLATINUM' | string;
    segment?: string;
    loyaltyPoints: number;
    heldPoints?: number;
    availablePoints?: number;
    tierValidUntil?: string | null;
    totalVisits?: number;
    totalSpend?: number;
    preferredLanguage?: 'en' | 'hi';
    smsOptIn?: boolean;
    whatsappOptIn?: boolean;
    consentState?: {
        WHATSAPP?: Record<string, string | undefined>;
        SMS?: Record<string, string | undefined>;
    };
}

export interface CouponLineAllocation {
    menuItemId?: string;
    categoryId?: string;
    name?: string;
    discountINR: number;
}

export interface AppliedCouponInfo {
    couponId: string;
    name: string;
    code: string;
    type: 'PERCENT' | 'FLAT' | 'BOGO';
    discountINR: number;
    allocations?: CouponLineAllocation[];
    autoApplied?: boolean;
}

export interface CouponSuggestionItem {
    coupon?: { _id?: string; couponId?: string; name: string; code?: string; type: 'PERCENT' | 'FLAT' | 'BOGO'; description?: string };
    evaluation?: { discountINR?: number; eligible?: boolean };
    couponId?: string;
    name?: string;
    code?: string;
    description?: string;
    type?: 'PERCENT' | 'FLAT' | 'BOGO';
    discountINR?: number;
}

export interface SuggestedFreeItem {
    menuItemId: string;
    name?: string;
    quantity: number;
}

export interface AppliedVoucherInfo {
    voucherId: string;
    name: string;
    code: string;
    templateKind: 'FREE_ITEM' | 'FLAT' | 'PERCENT';
    discountINR: number;
    allocations?: CouponLineAllocation[];
}

export interface ActiveVoucherItem {
    _id: string;
    id?: string;
    code: string;
    status: string;
    expiresAt: string;
    templateSnapshot: {
        name: string;
        kind: 'FREE_ITEM' | 'FLAT' | 'PERCENT';
        value: number;
        maxDiscountINR?: number;
        freeItem?: { menuItemId?: string; name?: string };
        conditions?: { minOrderINR?: number };
    };
}

export interface ClaimableRewardItem {
    _id: string;
    id?: string;
    name: string;
    costPoints: number;
    canClaim?: boolean;
    lockedReason?: string | null;
    lockedMessage?: string | null;
    template: {
        name: string;
        kind: 'FREE_ITEM' | 'FLAT' | 'PERCENT';
        value: number;
    };
}

export interface StampPreviewItem {
    programId: string;
    name: string;
    artwork?: { emoji?: string };
    stampsRequired: number;
    currentStamps: number;
    stampsToAdd: number;
    willComplete: boolean;
    rewardName: string;
}

export interface WalletLookupSummary {
    enabled: boolean;
    status: 'ACTIVE' | 'FROZEN' | string;
    availableINR: number;
    paidINR: number;
    giftINR: number;
    bonusINR: number;
    heldINR: number;
    maxUsableINR: number;
    branchAllowed: boolean;
    otpRequired: boolean;
    otpThresholdINR: number | null;
    frozenReason?: string | null;
}

export interface DiscountPipelineSummary {
    subtotalINR: number;
    couponDiscountINR: number;
    couponApplied: boolean;
    voucherDiscountINR?: number;
    voucherApplied?: boolean;
    tierDiscountINR: number;
    droppedDiscount?: 'TIER' | 'COUPON' | 'VOUCHER' | null;
    pointsDiscountINR: number;
    redeemedPoints: number;
    maxRedeemablePoints: number;
    manualDiscountINR: number;
    totalDiscountINR: number;
    netAfterDiscountsINR: number;
    redemptionError?: string;
    redemptionMaxAllowedPoints?: number;
}

export interface NBOSuggestionItem {
    reasonCode: string;
    title: string;
    reason: string;
    estimatedCostINR: number;
    deliveryMode: 'MESSAGEABLE' | 'IN_PERSON_ONLY';
    stackingCompatible: boolean;
    score: number;
    engineAction: {
        kind: string;
        rewardId?: string;
        couponId?: string;
        couponCode?: string;
        voucherKind?: 'FLAT' | 'PERCENT';
        voucherValue?: number;
        voucherName?: string;
        menuItemId?: string;
        categoryId?: string;
    };
}

export interface CustomerInsightsSummary {
    rfm?: { r: number; f: number; m: number; segment: string };
    churn?: { score: number; level: 'LOW' | 'MEDIUM' | 'HIGH' | 'LAPSED'; expectedNextVisitAt?: string | null };
    clv12mINR?: number;
    orderCount?: number;
    totalSpendINR?: number;
    aovINR?: number;
    favoriteCategories?: Array<{ categoryId: string; name: string; count: number }>;
    favoriteItems?: Array<{ menuItemId?: string; name: string; count: number }>;
}

export interface ServerBillPreview {
    order?: {
        _id?: string;
        id?: string;
        tableNumber?: string;
        customerName?: string;
        customerPhone?: string;
    };
    lineItems: Array<{
        menuItemId?: string;
        name: string;
        hindiName?: string;
        variantName?: string;
        quantity: number;
        unitPrice: number;
        gstSlab: number;
        lineTotal: number;
    }>;
    subtotalINR: number;
    gstBreakup: Array<{ slab: number; taxableAmount: number; cgst: number; sgst: number; total?: number }>;
    totalGSTINR: number;
    grandTotalINR: number;
    roundOff: number;
    appliedCoupon?: AppliedCouponInfo | null;
    couponEvaluation?: { eligible: boolean; reasonCode?: string; reasonMessage?: string } | null;
    appliedVoucher?: AppliedVoucherInfo | null;
    voucherEvaluation?: { eligible: boolean; reasonCode?: string; reasonMessage?: string; suggestedAddition?: SuggestedFreeItem | null } | null;
    suggestedAddition?: SuggestedFreeItem | null;
    couponSuggestions?: CouponSuggestionItem[];
    autoApplyCoupon?: any;
    activeVouchers?: ActiveVoucherItem[];
    claimableRewards?: ClaimableRewardItem[];
    stampsPreview?: StampPreviewItem[];
    wallet?: WalletLookupSummary | null;
    pipeline?: DiscountPipelineSummary | null;
    customer?: LoyaltyCustomerSummary | null;
    isLoyaltyEnabled?: boolean;
    pointsPerRupeeRedemption?: number;
    minimumRedemptionPoints?: number;
    maxRedemptionPercent?: number;
    tierDiscountPercent?: number;
    earnPreview?: { totalPoints: number; breakdown?: Array<{ name: string; points: number }> };
    maxRedeemablePoints?: number;
    redemptionOtpThresholdPoints?: number | null;
    maxPointsRedeemedPerCustomerPerDay?: number | null;
    remainingDailyRedeemPoints?: number | null;
    dailyCapError?: string | null;
    expiringSoon?: { points: number; soonestExpiry?: string | null } | null;
    insights?: CustomerInsightsSummary | null;
    suggestions?: NBOSuggestionItem[];
    serverPreview?: Partial<ServerBillPreview>;
}

export interface ConsentSelection {
    whatsappMarketing: boolean;
    whatsappLoyaltyUpdates: boolean;
    preferredLanguage: 'en' | 'hi';
}

export const DEFAULT_CONSENT_SELECTION: ConsentSelection = {
    whatsappMarketing: false,
    whatsappLoyaltyUpdates: false,
    preferredLanguage: 'en',
};

export interface WalletTopupPlan {
    _id: string;
    id?: string;
    name: string;
    payAmountINR: number;
    bonusAmountINR: number;
    minTier?: string;
    isActive?: boolean;
}

export interface WalletApprovalItem {
    _id: string;
    id?: string;
    kind: 'REFUND' | 'ADJUSTMENT';
    customerId: string;
    customerName: string;
    customerPhone: string;
    amountINR: number;
    deltaSign?: 'CREDIT' | 'DEBIT';
    reason: string;
    status: string;
    requestedBy: string;
    requestedByName: string;
    createdAt: string;
}

export interface InsightsOverviewResponse {
    metadata: {
        memberDefinition: string;
        range: { from: string; to: string; days: number };
        source: 'snapshots' | 'live';
    };
    kpis: {
        members: number;
        activeMembers30d: number;
        activeRatePct: number;
        orders: number;
        revenueINR: number;
        memberOrders: number;
        anonymousOrders: number;
        memberRevenueINR: number;
        anonymousRevenueINR: number;
        memberRevenueSharePct: number;
        aov: { memberINR: number; anonymousINR: number };
        pointsEconomics: { issued: number; redeemed: number; expired: number; liabilityINR: number };
        rewardCost: { totalINR: number; pctOfMemberRevenue: number };
        wallet: { topupsINR: number; spendINR: number; liabilityINR: { paid: number; gift: number; bonus: number; total: number } };
    };
    series: Array<{
        date: string;
        revenueINR: number;
        memberOrders: number;
        anonymousOrders: number;
        pointsIssued: number;
        pointsRedeemed: number;
    }>;
}

export interface AlertItem {
    _id: string;
    id?: string;
    kind: string;
    subject: { type: 'STAFF' | 'CUSTOMER' | 'BRANCH'; id: string; label?: string };
    window: { days: number; endDate: string };
    metrics: { count: number; amountINR?: number; rate?: number; denominator?: number };
    peerBaseline: { median: number; mad: number; peerCount: number; comparisonMode: 'PEERS' | 'SELF_HISTORY' };
    score: number;
    summary: string;
    status: 'OPEN' | 'ACKNOWLEDGED' | 'DISMISSED' | 'CONFIRMED';
    note?: string | null;
    createdAt: string;
}
