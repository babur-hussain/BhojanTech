/**
 * Centralized UI Strings & Error / ReasonCode Message Catalog for Mobile Loyalty
 * Mirrors all errorCode and reasonCode values documented in `docs/mobile-loyalty-contract.md`.
 * Structured as key-value dictionaries so a second locale can be added cleanly later.
 */

export const DEFAULT_PROGRAM_NAME = 'Loyalty Club';

export function formatProgramTitle(programName?: string | null): string {
    const trimmed = typeof programName === 'string' ? programName.trim() : '';
    return trimmed.length > 0 ? trimmed.slice(0, 40) : DEFAULT_PROGRAM_NAME;
}

export const REASON_CODE_MESSAGES: Record<string, string> = {
    // Billing / Loyalty / Idempotency
    DAILY_REDEEM_CAP_EXCEEDED: 'Daily points redemption limit reached for this customer.',
    POINTS_OTP_REQUIRED: 'Customer OTP verification is required to redeem this many points.',
    POINTS_OTP_INVALID: 'Points OTP has expired or is invalid. Please request a new OTP.',
    POINTS_OTP_MISMATCH: 'OTP verification does not match this customer or outlet.',
    POINTS_OTP_AMOUNT_MISMATCH: 'Entered points exceed the OTP-verified amount. Re-verify OTP.',
    POINTS_OTP_REPLAYED: 'Points OTP was already used. Please request a fresh OTP.',
    INVALID_POINTS: 'Enter a valid whole number of loyalty points.',
    REDEMPTION_FAILED: 'Points could not be redeemed on this bill.',
    IDEMPOTENCY_UNAVAILABLE: 'Server safety service temporarily unavailable. Retrying with the same attempt key.',
    REQUEST_TIMEOUT: 'Checking payment status — retrying safely with the same attempt key.',
    OFFLINE_ACTION_BLOCKED: 'Connect to the internet before using loyalty, coupons, vouchers, wallet, or gift cards.',

    // Wallet & Gift Cards
    WALLET_DISABLED: 'Store wallet is currently disabled for this restaurant.',
    WALLET_FROZEN: 'Customer wallet is frozen. Unfreeze before transacting.',
    WALLET_OTP_REQUIRED: 'Customer OTP verification is required for this wallet spend.',
    WALLET_OTP_INVALID: 'Wallet OTP has expired or is invalid. Please request a new OTP.',
    WALLET_OTP_MISMATCH: 'Wallet OTP does not match this customer or outlet.',
    WALLET_OTP_AMOUNT_MISMATCH: 'Wallet amount exceeds the OTP-verified limit. Re-verify OTP.',
    WALLET_OTP_REPLAYED: 'Wallet OTP was already consumed. Request a new OTP.',
    INSUFFICIENT_WALLET_BALANCE: 'Requested wallet amount exceeds available balance.',
    WALLET_CONTENTION: 'Wallet was updated concurrently. Please retry once.',
    PAYMENT_REF_REQUIRED: 'Enter the UPI or card transaction reference.',
    SELF_APPROVAL_FORBIDDEN: 'You cannot approve your own refund or adjustment request.',
    ALREADY_PROCESSED: 'This request has already been processed.',
    REFUND_REQUEST_NOT_FOUND: 'Refund request not found.',
    ADJUSTMENT_REQUEST_NOT_FOUND: 'Adjustment request not found.',
    REFUND_DEBIT_FAILED: 'Insufficient available paid wallet balance or wallet is frozen.',
    INVALID_DELTA: 'Amount delta is invalid.',
    INVALID_AMOUNT: 'Enter a valid positive amount.',
    INVALID_PAISE: 'Amount must be valid currency paise.',
    INVALID_SETTINGS: 'Store wallet settings bounds are invalid.',
    INVALID_PLAN_ID: 'Selected top-up plan is invalid.',
    PLAN_NOT_FOUND: 'Selected top-up plan is unavailable.',
    PLAN_NOT_STARTED: 'This top-up plan is not active yet.',
    PLAN_EXPIRED: 'This top-up plan has expired.',
    TIER_REQUIRED: 'Customer tier does not meet this plan requirement.',
    INVALID_TOPUP_ID: 'Top-up record not found.',
    GIFTCARDS_DISABLED: 'Gift cards are currently disabled for this restaurant.',
    GIFTCARD_NOT_FOUND: 'Gift card not found.',
    INVALID_GIFTCARD_ID: 'Invalid gift card reference.',
    INVALID_GIFTCARD_STATUS: 'Gift card status does not allow this action.',
    INVALID_CODE: 'Invalid or ineligible gift card code.',
    ALREADY_REDEEMED: 'This gift card has already been redeemed.',
    EXPIRED: 'This gift card or coupon has expired.',
    GIFTCARD_NOT_ACTIVE: 'Gift card is no longer active.',
    ALREADY_REVEALED: 'Gift card code was already revealed once.',
    CANNOT_REISSUE_GIFTCARD: 'Only active unredeemed gift cards can be reissued.',
    CODE_GENERATION_FAILED: 'Unable to generate gift card code. Please retry.',
    VOUCHER_CODE_ALLOCATION_FAILED: 'Unable to allocate voucher code. Please retry.',
    OTP_EXPIRED: 'OTP has expired. Request a new code.',
    INVALID_OTP: 'Incorrect OTP. Check with the customer and try again.',
    CUSTOMER_NOT_FOUND: 'Customer record not found.',
    SERVER_MISCONFIG: 'Server configuration error. Contact administrator.',

    // Coupon Reason Codes
    ELIGIBLE: 'Offer applied.',
    NOT_FOUND: 'Coupon code not found.',
    INACTIVE: 'This coupon is currently inactive.',
    NOT_STARTED: 'This coupon has not started yet.',
    WRONG_BRANCH: 'Not valid at the selected branch.',
    WRONG_CHANNEL: 'Not valid for this billing channel.',
    WRONG_ORDER_TYPE: 'Not valid for this order type (Dine-in / Takeaway / Delivery).',
    OUTSIDE_TIME_WINDOW: 'Outside the valid day or time window for this offer.',
    MIN_BILL_NOT_MET: 'Order subtotal does not meet the minimum bill amount.',
    NO_ELIGIBLE_ITEMS: 'No items in the cart qualify for this offer.',
    CUSTOMER_REQUIRED: 'Enter the customer mobile number to use this offer.',
    AUDIENCE_MISMATCH: 'Customer tier or segment does not qualify for this offer.',
    NEW_CUSTOMERS_ONLY: 'Valid only for first-time customers.',
    USAGE_LIMIT_REACHED: 'Total coupon redemption limit reached.',
    CUSTOMER_LIMIT_REACHED: 'Customer has reached the usage limit for this coupon.',
    NOT_STACKABLE: 'Cannot be combined with the current tier or points discount.',
    ALREADY_APPLIED: 'Only one coupon can be applied per order.',

    // Voucher Reason Codes
    VOUCHER_NOT_FOUND: 'Voucher code not found.',
    VOUCHER_USED: 'This voucher has already been used.',
    VOUCHER_EXPIRED: 'This voucher has expired.',
    VOUCHER_VOID: 'This voucher has been voided.',
    VOUCHER_RESERVED_ELSEWHERE: 'Voucher is currently reserved on another open bill.',
    NOT_YOUR_VOUCHER: 'This voucher belongs to a different customer.',
    FREE_ITEM_NOT_IN_ORDER: 'Add the eligible free item to apply this voucher.',
};

export const LoyaltyStrings = {
    panels: {
        loyaltyTitle: 'Loyalty Points',
        offersTitle: 'Coupons & Rewards',
        walletTitle: 'Store Wallet',
        stampsTitle: 'Stamp Cards',
        suggestionsTitle: 'Recommended Next Offers',
        consentTitle: 'Marketing & Updates Consent',
    },
    labels: {
        tier: 'Tier',
        availablePoints: 'Available',
        heldPoints: 'Held',
        earnPreview: 'Will Earn',
        expiringSoon: 'Expiring Soon',
        redeemPointsPlaceholder: 'Points to redeem',
        maxButton: 'MAX',
        referralPlaceholder: 'Referral code (optional)',
        applyTierToggle: 'Apply tier discount',
        autoAppliedBadge: 'Auto-applied',
        removeOffer: 'Remove',
        couponPlaceholder: 'Enter coupon or voucher code',
        applyCoupon: 'Apply Coupon',
        applyVoucher: 'Apply Voucher',
        exclusiveNotice: 'Only one coupon or voucher can be used per bill. Applying one replaces the other.',
        refreshingPreview: 'Updating server totals...',
        stalePreview: 'Bill changed — refreshing preview before payment.',
        offersUnavailableRetrying: 'Offers unavailable, retrying',
        checkingPaymentStatus: 'Checking payment status… retrying safely.',
        offlineBlockedTitle: 'Internet Required',
        offlineBlockedBody: 'Loyalty points, coupons, vouchers, wallet payments, top-ups, and gift cards cannot be queued offline.',
        cachedHintBanner: 'Offline cached hint — balances & points may be outdated',
        otpPromptTitle: 'Customer OTP Verification',
        walletPaid: 'Paid',
        walletGift: 'Gift',
        walletBonus: 'Bonus',
        walletHeld: 'Held',
        walletFrozenBanner: 'Wallet is frozen — cannot be used or topped up.',
        walletBranchBlocked: 'Wallet cannot be redeemed at this branch.',
        addFreeItem: 'Add Free Item',
        issueVoucher: 'Issue Voucher',
        claimReward: 'Claim',
        consentMarketing: 'Receive promotional offers & win-back updates via WhatsApp/SMS',
        consentLoyaltyUpdates: 'Receive points, tier, expiry & voucher alerts via WhatsApp/SMS',
        consentNoticeDraft:
            'By ticking above, the guest consents to receive restaurant loyalty/promotional updates and can reply STOP anytime.',
    },
    giftCard: {
        oneTimeBanner: 'Show or share this code NOW. It disappears permanently once you leave this screen.',
        shareAction: 'Share Code',
        clearAndClose: 'Done (Clear Code)',
    },
};

export function friendlyReasonMessage(code?: string | null, fallback?: string): string {
    if (code && REASON_CODE_MESSAGES[code]) {
        return REASON_CODE_MESSAGES[code];
    }
    return fallback || 'Action could not be completed.';
}

export function friendlyErrorMessage(err: any, fallback = 'Request failed'): string {
    if (!err) return fallback;
    const code = err.reasonCode || err.code;
    let base = friendlyReasonMessage(code, err.message || fallback);
    if (typeof err.maxAllowedPoints === 'number') {
        base = `${base} (Max allowed: ${err.maxAllowedPoints} pts)`;
    }
    return base;
}
