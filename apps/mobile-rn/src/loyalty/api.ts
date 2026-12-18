/**
 * Typed API Client for Mobile Loyalty, Offers, Wallet, Gift Cards, Consent & Insights
 * Uses `src/services/api.ts` directly (inherits JWT refresh, restaurant & `_b` branch scoping,
 * AbortSignal cancellation, Idempotency-Key headers, and request timeouts).
 */

import { Endpoints } from '../constants/api';
import { api } from '../services/api';
import type {
    AlertItem,
    CapabilitiesResponse,
    InsightsOverviewResponse,
    ServerBillPreview,
    WalletApprovalItem,
    WalletLookupSummary,
    WalletTopupPlan,
} from './types';

function toQueryString(params: Record<string, string | number | boolean | undefined | null>): string {
    const entries: string[] = [];
    for (const [key, val] of Object.entries(params)) {
        if (val === undefined || val === null || val === '') continue;
        entries.push(`${encodeURIComponent(key)}=${encodeURIComponent(String(val))}`);
    }
    return entries.length > 0 ? `?${entries.join('&')}` : '';
}

export function fetchCapabilities(signal?: AbortSignal): Promise<CapabilitiesResponse> {
    return api<CapabilitiesResponse>(Endpoints.ME_CAPABILITIES, { signal });
}

export interface PreviewOrderParams {
    orderId: string;
    phone?: string;
    couponCode?: string;
    voucherCode?: string;
    removeAutoCoupon?: boolean;
    redeemPoints?: number;
    applyTierDiscount?: boolean;
    manualDiscountINR?: number;
    authoritative?: boolean;
    signal?: AbortSignal;
}

export function previewOrderBill(params: PreviewOrderParams): Promise<ServerBillPreview> {
    const qs = toQueryString({
        phone: params.phone,
        couponCode: params.couponCode,
        voucherCode: params.voucherCode,
        removeAutoCoupon: params.removeAutoCoupon ? 'true' : undefined,
        redeemPoints: params.redeemPoints && params.redeemPoints > 0 ? params.redeemPoints : undefined,
        applyTierDiscount: params.applyTierDiscount ? 'true' : undefined,
        manualDiscountINR:
            params.manualDiscountINR && params.manualDiscountINR > 0
                ? params.manualDiscountINR
                : undefined,
        authoritative: params.authoritative === false ? undefined : '1',
    });
    return api<ServerBillPreview>(`${Endpoints.BILLING_PREVIEW(params.orderId)}${qs}`, {
        signal: params.signal,
    });
}

export interface PreviewDirectPayload {
    items: Array<{
        menuItemId?: string;
        retailItemId?: string;
        name: string;
        priceINR: number;
        quantity: number;
        variantName?: string;
    }>;
    orderType?: 'TAKEAWAY' | 'DINE_IN' | 'DELIVERY';
    discount?: { type: 'PERCENT' | 'FLAT'; value: number; approvedBy?: string } | null;
    customerPhone?: string;
    redeemPoints?: number;
    couponCode?: string;
    voucherCode?: string;
    removeAutoCoupon?: boolean;
    applyTierDiscount?: boolean;
}

export function previewDirectBill(
    payload: PreviewDirectPayload,
    signal?: AbortSignal,
): Promise<ServerBillPreview> {
    return api<ServerBillPreview>(Endpoints.BILLING_PREVIEW_DIRECT, {
        method: 'POST',
        body: payload,
        signal,
    });
}

export function lookupBillingCustomer(
    phone: string,
    opts?: { subtotalINR?: number; couponDiscountINR?: number; signal?: AbortSignal },
) {
    const digits = phone.replace(/\D/g, '').slice(-10);
    const qs = toQueryString({
        subtotalINR: opts?.subtotalINR,
        couponDiscountINR: opts?.couponDiscountINR,
    });
    return api<any>(`${Endpoints.BILLING_CUSTOMER(digits)}${qs}`, {
        signal: opts?.signal,
    });
}

export function validateBillingCoupon(
    body: {
        code: string;
        orderId?: string;
        lines?: Array<{ menuItemId?: string; categoryId?: string; name?: string; priceINR: number; quantity: number }>;
        subtotalINR?: number;
        customerPhone?: string;
        orderType?: string;
        applyTierDiscount?: boolean;
        manualDiscountINR?: number;
        redeemPoints?: number;
    },
    signal?: AbortSignal,
) {
    return api<any>(Endpoints.BILLING_COUPON_VALIDATE, {
        method: 'POST',
        body,
        signal,
    });
}

export function validateBillingVoucher(
    body: {
        code: string;
        orderId?: string;
        lines?: Array<{ menuItemId?: string; categoryId?: string; name?: string; priceINR: number; quantity: number }>;
        subtotalINR?: number;
        customerPhone?: string;
        orderType?: string;
        redeemPoints?: number;
        manualDiscountINR?: number;
    },
    signal?: AbortSignal,
) {
    return api<any>(Endpoints.BILLING_VOUCHER_VALIDATE, {
        method: 'POST',
        body,
        signal,
    });
}

export function claimBillingReward(
    rewardId: string,
    body: { customerPhone: string; idempotencyKey: string },
) {
    return api<{ voucher: any; newBalance: number; alreadyClaimed?: boolean }>(
        Endpoints.BILLING_REWARD_CLAIM(rewardId),
        {
            method: 'POST',
            body,
            idempotencyKey: body.idempotencyKey,
        },
    );
}

export function requestWalletOtp(body: { customerPhone: string; amountINR: number }) {
    return api<{ sent: boolean; message: string }>(Endpoints.BILLING_WALLET_OTP_REQUEST, {
        method: 'POST',
        body,
    });
}

export function verifyWalletOtp(body: { customerPhone: string; amountINR: number; otp: string }) {
    return api<{ walletOtpToken: string; expiresInSeconds: number; amountINR: number }>(
        Endpoints.BILLING_WALLET_OTP_VERIFY,
        {
            method: 'POST',
            body,
        },
    );
}

export function requestPointsOtp(body: { customerPhone?: string; customerId?: string; points: number }) {
    return api<{ sent: boolean; message: string }>(Endpoints.LOYALTY_OTP_REQUEST, {
        method: 'POST',
        body,
    });
}

export function verifyPointsOtp(body: {
    customerPhone?: string;
    customerId?: string;
    points: number;
    otp: string;
}) {
    return api<{ pointsOtpToken: string; expiresInSeconds: number; points: number }>(
        Endpoints.LOYALTY_OTP_VERIFY,
        {
            method: 'POST',
            body,
        },
    );
}

export function settleOrderBill(
    body: Record<string, any>,
    idempotencyKey: string,
    timeoutMs = 20000,
) {
    return api<any>(Endpoints.BILLING_PAY, {
        method: 'POST',
        body: { ...body, idempotencyKey },
        idempotencyKey,
        timeoutMs,
    });
}

export function settleDirectBill(
    body: Record<string, any>,
    idempotencyKey: string,
    timeoutMs = 20000,
) {
    return api<any>(Endpoints.BILLING_DIRECT, {
        method: 'POST',
        body: { ...body, idempotencyKey },
        idempotencyKey,
        timeoutMs,
    });
}

// Customers, Loyalty Ledger, Consent & Manual Vouchers
export function fetchCustomerProfile(customerId: string) {
    return api<any>(Endpoints.CUSTOMER_BY_ID(customerId));
}

export function fetchCustomerLoyaltyTransactions(
    customerId: string,
    params?: { cursor?: string; limit?: number },
) {
    const qs = toQueryString({ cursor: params?.cursor, limit: params?.limit });
    return api<any>(`${Endpoints.LOYALTY_CUSTOMER_TRANSACTIONS(customerId)}${qs}`);
}

export function adjustCustomerPoints(
    customerId: string,
    body: { deltaPoints: number; reason: string; idempotencyKey: string },
) {
    return api<{ customer: any; transaction: any }>(Endpoints.LOYALTY_CUSTOMER_ADJUST(customerId), {
        method: 'POST',
        body,
        idempotencyKey: body.idempotencyKey,
    });
}

export function fetchCustomerConsent(customerId: string) {
    return api<any>(Endpoints.CUSTOMER_CONSENT(customerId));
}

export function updateCustomerConsent(
    customerId: string,
    body: {
        whatsappMarketing?: boolean;
        whatsappLoyaltyUpdates?: boolean;
        smsMarketing?: boolean;
        smsLoyaltyUpdates?: boolean;
        preferredLanguage?: 'en' | 'hi';
        source?: 'POS' | 'ADMIN';
    },
) {
    return api<{ customer: any; changedCount: number }>(Endpoints.CUSTOMER_CONSENT(customerId), {
        method: 'POST',
        body,
    });
}

export function issueCustomerManualVoucher(
    customerId: string,
    body: {
        name: string;
        kind: 'FLAT' | 'PERCENT' | 'FREE_ITEM';
        value: number;
        validityDays?: number;
        reason: string;
        freeItem?: { menuItemId: string; quantity?: number };
        minOrderINR?: number;
        idempotencyKey: string;
    },
) {
    return api<{ voucher: any; alreadyIssued?: boolean }>(
        Endpoints.CUSTOMER_ISSUE_VOUCHER(customerId),
        {
            method: 'POST',
            body,
            idempotencyKey: body.idempotencyKey,
        },
    );
}

// Counter Wallet, Gift Cards & Approvals
export function fetchWalletPlans(): Promise<{ plans: WalletTopupPlan[] }> {
    return api<{ plans: WalletTopupPlan[] }>(Endpoints.WALLET_PLANS);
}

export function counterWalletTopup(body: {
    customerPhone: string;
    customerName?: string;
    planId?: string;
    amountINR?: number;
    method: 'CASH' | 'UPI_COUNTER' | 'CARD_COUNTER';
    paymentRef?: string;
    shiftOrRegisterRef?: string;
    idempotencyKey: string;
}) {
    return api<{ topup: any; wallet: WalletLookupSummary }>(Endpoints.WALLET_TOPUP_COUNTER, {
        method: 'POST',
        body,
        idempotencyKey: body.idempotencyKey,
        timeoutMs: 20000,
    });
}

export function issueCounterGiftCard(body: {
    amountINR: number;
    recipient: { name: string; phone: string; message?: string };
    paymentMode: 'CASH' | 'UPI_COUNTER' | 'CARD_COUNTER';
    paymentRef?: string;
    purchaserPhone?: string;
    idempotencyKey: string;
}) {
    return api<{
        giftCard: { _id: string; id?: string; codeLast4: string; faceValueINR: number; status: string; expiresAt: string };
        code?: string;
        alreadyExists?: boolean;
    }>(Endpoints.GIFTCARDS_ISSUE, {
        method: 'POST',
        body,
        idempotencyKey: body.idempotencyKey,
        timeoutMs: 20000,
    });
}

export function fetchWalletApprovals(status = 'PENDING_APPROVAL') {
    const qs = toQueryString({ status });
    return api<{ refundRequests: WalletApprovalItem[]; adjustmentRequests: WalletApprovalItem[] }>(
        `${Endpoints.WALLET_APPROVALS}${qs}`,
    );
}

export function approveWalletRequest(kind: 'REFUND' | 'ADJUSTMENT', id: string) {
    return api<{ request: any }>(Endpoints.WALLET_APPROVAL_APPROVE(kind, id), {
        method: 'POST',
        body: {},
    });
}

export function rejectWalletRequest(kind: 'REFUND' | 'ADJUSTMENT', id: string, reason: string) {
    return api<{ request: any }>(Endpoints.WALLET_APPROVAL_REJECT(kind, id), {
        method: 'POST',
        body: { reason },
    });
}

// Insights, Incidents & Alerts
export function fetchInsightsOverview(params?: {
    range?: '7d' | '30d' | '90d' | '365d';
    from?: string;
    to?: string;
    branch?: string;
}): Promise<InsightsOverviewResponse> {
    const qs = toQueryString({
        range: params?.range || '30d',
        from: params?.from,
        to: params?.to,
        branch: params?.branch,
    });
    return api<InsightsOverviewResponse>(`${Endpoints.INSIGHTS_OVERVIEW}${qs}`);
}

export function fetchLoyaltyIncidents(params?: { status?: string }) {
    const qs = toQueryString({ status: params?.status });
    return api<{ items: any[]; openCount?: number }>(`${Endpoints.LOYALTY_INCIDENTS}${qs}`);
}

export function fetchInsightsAlerts(params?: {
    status?: string;
    subjectType?: string;
    cursor?: string;
    limit?: number;
}) {
    const qs = toQueryString({
        status: params?.status,
        subjectType: params?.subjectType,
        cursor: params?.cursor,
        limit: params?.limit,
    });
    return api<{ items: AlertItem[]; nextCursor?: string | null; hasMore?: boolean }>(
        `${Endpoints.INSIGHTS_ALERTS}${qs}`,
    );
}

export function updateInsightsAlert(
    alertId: string,
    body: { status: 'ACKNOWLEDGED' | 'DISMISSED' | 'CONFIRMED'; note?: string },
) {
    return api<{ alert: AlertItem }>(Endpoints.INSIGHTS_ALERT_UPDATE(alertId), {
        method: 'PATCH',
        body,
    });
}
