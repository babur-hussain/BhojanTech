/**
 * Server-Authoritative Billing Intent Hook & Reducer (`useBillOffers`)
 * - Holds per-tab USER INTENT only (phone, redeemPoints, couponCode, voucherCode, walletAmountINR, OTP tokens, referral, consent).
 * - Debounces 300ms previews via AbortController + sequence number guard.
 * - Enforces coupon <-> voucher mutual exclusivity with visible feedback.
 * - Forces preview refresh before pay if preview is > 60s old or cart/intent changed.
 * - Manages idempotency key lifecycle: one key per attempt, reused on timeout/network retry with
 *   "Checking payment status" message, rotated on success or material payload change.
 * - Stores all OTP tokens and per-tab state strictly in memory; cleared on logout & branch switch.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ApiError } from '../services/api';
import {
    previewDirectBill,
    previewOrderBill,
    PreviewDirectPayload,
} from './api';
import {
    registerLoyaltySessionClearListener,
    useCapabilitiesStore,
} from './capabilitiesStore';
import { parsePositiveNumber, sanitizeAmountInput, sanitizePointsInput } from './money';
import { safeLogger } from './safeLogger';
import { friendlyErrorMessage, LoyaltyStrings } from './strings';
import {
    ConsentSelection,
    DEFAULT_CONSENT_SELECTION,
    ServerBillPreview,
} from './types';

export const PREVIEW_TTL_MS = 60_000;
export const PREVIEW_DEBOUNCE_MS = 300;

let _keyCounter = 0;
export function generateBillIdempotencyKey(tabId = 'tab'): string {
    _keyCounter = (_keyCounter + 1) % 1_000_000;
    const rand = Math.random().toString(36).slice(2, 8);
    const safeTab = tabId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 12) || 'tab';
    return `bill_${safeTab}_${Date.now()}_${_keyCounter}_${rand}`;
}

export interface BillContextInput {
    mode: 'ORDER' | 'DIRECT';
    orderId?: string;
    items?: PreviewDirectPayload['items'];
    orderType?: 'DINE_IN' | 'TAKEAWAY' | 'DELIVERY';
    discount?: { type: 'PERCENT' | 'FLAT'; value: number; approvedBy?: string } | null;
    manualDiscountINR?: number;
    paymentMode?: string;
    enabled?: boolean;
}

export interface BillTabState {
    tabId: string;
    customerPhone: string;
    customerName: string;
    redeemPointsInput: string;
    applyTierDiscount: boolean;
    couponCode: string;
    voucherCode: string;
    removeAutoCoupon: boolean;
    walletAmountInput: string;
    walletOtpToken: string | null;
    walletOtpVerifiedAmountINR: number | null;
    pointsOtpToken: string | null;
    pointsOtpVerifiedPoints: number | null;
    referralCode: string;
    consent: ConsentSelection;
    exclusivityMessage: string | null;

    // Preview fetch state
    latestReqSeq: number;
    acceptedSeq: number;
    preview: ServerBillPreview | null;
    previewLoading: boolean;
    previewError: string | null;
    offerError: string | null;
    previewFetchedAt: number | null;
    previewContextSig: string | null;

    // Payment / Idempotency state
    idempotencyKey: string;
    boundPayloadSig: string | null;
    lastAttemptPayloadSig: string | null;
    isPaying: boolean;
    paymentStatusMessage: string | null;
}

export function createInitialBillTabState(tabId: string): BillTabState {
    return {
        tabId,
        customerPhone: '',
        customerName: '',
        redeemPointsInput: '',
        applyTierDiscount: true,
        couponCode: '',
        voucherCode: '',
        removeAutoCoupon: false,
        walletAmountInput: '',
        walletOtpToken: null,
        walletOtpVerifiedAmountINR: null,
        pointsOtpToken: null,
        pointsOtpVerifiedPoints: null,
        referralCode: '',
        consent: { ...DEFAULT_CONSENT_SELECTION },
        exclusivityMessage: null,

        latestReqSeq: 0,
        acceptedSeq: 0,
        preview: null,
        previewLoading: false,
        previewError: null,
        offerError: null,
        previewFetchedAt: null,
        previewContextSig: null,

        idempotencyKey: generateBillIdempotencyKey(tabId),
        boundPayloadSig: null,
        lastAttemptPayloadSig: null,
        isPaying: false,
        paymentStatusMessage: null,
    };
}

export function buildContextSignature(ctx: BillContextInput, state: Pick<
    BillTabState,
    | 'customerPhone'
    | 'redeemPointsInput'
    | 'applyTierDiscount'
    | 'couponCode'
    | 'voucherCode'
    | 'removeAutoCoupon'
>): string {
    const itemSig = (ctx.items || [])
        .map((i) => `${i.menuItemId || i.retailItemId || i.name}:${i.variantName || ''}:${i.quantity}:${i.priceINR}`)
        .join('|');
    const discSig = ctx.discount ? `${ctx.discount.type}:${ctx.discount.value}` : '';
    const manualSig = ctx.manualDiscountINR ? String(ctx.manualDiscountINR) : '0';
    return [
        ctx.mode,
        ctx.orderId || '',
        ctx.orderType || 'DINE_IN',
        itemSig,
        discSig,
        manualSig,
        state.customerPhone.replace(/\D/g, '').slice(-10),
        state.redeemPointsInput,
        state.applyTierDiscount ? '1' : '0',
        state.couponCode.trim().toUpperCase(),
        state.voucherCode.trim().toUpperCase(),
        state.removeAutoCoupon ? '1' : '0',
    ].join('::');
}

export function buildPaymentPayloadSignature(
    ctx: BillContextInput,
    state: Pick<
        BillTabState,
        | 'customerPhone'
        | 'redeemPointsInput'
        | 'applyTierDiscount'
        | 'couponCode'
        | 'voucherCode'
        | 'removeAutoCoupon'
        | 'walletAmountInput'
        | 'referralCode'
    >,
): string {
    return [
        buildContextSignature(ctx, state),
        ctx.paymentMode || '',
        state.walletAmountInput || '0',
        state.referralCode.trim().toUpperCase(),
    ].join('@@');
}

export function isPreviewExpiredOrDirty(
    state: BillTabState,
    currentContextSig: string,
    nowMs = Date.now(),
): boolean {
    if (!state.preview || !state.previewFetchedAt) return true;
    if (state.previewContextSig !== currentContextSig) return true;
    if (nowMs - state.previewFetchedAt >= PREVIEW_TTL_MS) return true;
    return false;
}

export type BillOffersAction =
    | { type: 'RESET_TAB' }
    | { type: 'SET_CUSTOMER'; phone: string; name?: string }
    | { type: 'SET_REDEEM_POINTS'; value: string }
    | { type: 'SET_APPLY_TIER'; value: boolean }
    | { type: 'SET_COUPON'; code: string }
    | { type: 'SET_VOUCHER'; code: string }
    | { type: 'REMOVE_AUTO_COUPON' }
    | { type: 'CLEAR_EXCLUSIVITY_MESSAGE' }
    | { type: 'SET_WALLET_AMOUNT'; value: string }
    | { type: 'SET_WALLET_OTP'; token: string | null; amountINR: number | null }
    | { type: 'SET_POINTS_OTP'; token: string | null; points: number | null }
    | { type: 'SET_REFERRAL_CODE'; code: string }
    | { type: 'SET_CONSENT'; consent: Partial<ConsentSelection> }
    | { type: 'SET_OFFER_ERROR'; error: string | null }
    | { type: 'PREVIEW_START'; seq: number }
    | {
          type: 'PREVIEW_SUCCESS';
          seq: number;
          preview: ServerBillPreview;
          contextSig: string;
          fetchedAt: number;
      }
    | { type: 'PREVIEW_ERROR'; seq: number; error: string }
    | { type: 'SYNC_PAYLOAD_SIGNATURE'; payloadSig: string }
    | { type: 'PAYMENT_ATTEMPT_START'; payloadSig: string }
    | { type: 'PAYMENT_RETRYING_STATUS'; message: string }
    | { type: 'PAYMENT_SUCCESS' }
    | { type: 'PAYMENT_FAILED'; error?: string; clearOtp?: 'WALLET' | 'POINTS' | 'BOTH' };

export function billOffersReducer(state: BillTabState, action: BillOffersAction): BillTabState {
    switch (action.type) {
        case 'RESET_TAB':
            return createInitialBillTabState(state.tabId);

        case 'SET_CUSTOMER': {
            const digits = action.phone.replace(/\D/g, '').slice(-10);
            const changed = digits !== state.customerPhone;
            return {
                ...state,
                customerPhone: digits,
                customerName: action.name !== undefined ? action.name : changed ? '' : state.customerName,
                ...(changed
                    ? {
                          redeemPointsInput: '',
                          couponCode: '',
                          voucherCode: '',
                          removeAutoCoupon: false,
                          walletAmountInput: '',
                          walletOtpToken: null,
                          walletOtpVerifiedAmountINR: null,
                          pointsOtpToken: null,
                          pointsOtpVerifiedPoints: null,
                          referralCode: '',
                          consent: { ...DEFAULT_CONSENT_SELECTION },
                          exclusivityMessage: null,
                          offerError: null,
                      }
                    : {}),
            };
        }

        case 'SET_REDEEM_POINTS': {
            const clean = sanitizePointsInput(action.value);
            const pts = Number(clean || 0);
            const invalidateOtp =
                state.pointsOtpVerifiedPoints !== null && pts > state.pointsOtpVerifiedPoints;
            return {
                ...state,
                redeemPointsInput: clean,
                offerError: null,
                ...(invalidateOtp ? { pointsOtpToken: null, pointsOtpVerifiedPoints: null } : {}),
            };
        }

        case 'SET_APPLY_TIER':
            return { ...state, applyTierDiscount: action.value, offerError: null };

        case 'SET_COUPON': {
            const clean = action.code.trim().toUpperCase();
            const replacedVoucher = Boolean(clean && state.voucherCode);
            return {
                ...state,
                couponCode: clean,
                voucherCode: clean ? '' : state.voucherCode,
                removeAutoCoupon: false,
                offerError: null,
                exclusivityMessage: replacedVoucher
                    ? LoyaltyStrings.labels.exclusiveNotice
                    : null,
            };
        }

        case 'SET_VOUCHER': {
            const clean = action.code.trim().toUpperCase();
            const hadCoupon = Boolean(clean && (state.couponCode || state.preview?.appliedCoupon));
            return {
                ...state,
                voucherCode: clean,
                couponCode: clean ? '' : state.couponCode,
                removeAutoCoupon: clean ? true : state.removeAutoCoupon,
                offerError: null,
                exclusivityMessage: hadCoupon ? LoyaltyStrings.labels.exclusiveNotice : null,
            };
        }

        case 'REMOVE_AUTO_COUPON':
            return {
                ...state,
                couponCode: '',
                removeAutoCoupon: true,
                exclusivityMessage: null,
                offerError: null,
            };

        case 'CLEAR_EXCLUSIVITY_MESSAGE':
            return { ...state, exclusivityMessage: null };

        case 'SET_WALLET_AMOUNT': {
            const clean = sanitizeAmountInput(action.value);
            const num = parseFloat(clean || '0');
            const invalidateOtp =
                state.walletOtpVerifiedAmountINR !== null &&
                Number.isFinite(num) &&
                num > state.walletOtpVerifiedAmountINR;
            return {
                ...state,
                walletAmountInput: clean,
                offerError: null,
                ...(invalidateOtp
                    ? { walletOtpToken: null, walletOtpVerifiedAmountINR: null }
                    : {}),
            };
        }

        case 'SET_WALLET_OTP':
            return {
                ...state,
                walletOtpToken: action.token,
                walletOtpVerifiedAmountINR: action.amountINR,
                offerError: null,
            };

        case 'SET_POINTS_OTP':
            return {
                ...state,
                pointsOtpToken: action.token,
                pointsOtpVerifiedPoints: action.points,
                offerError: null,
            };

        case 'SET_REFERRAL_CODE':
            return { ...state, referralCode: action.code.toUpperCase() };

        case 'SET_CONSENT':
            return {
                ...state,
                consent: { ...state.consent, ...action.consent },
            };

        case 'SET_OFFER_ERROR':
            return { ...state, offerError: action.error };

        case 'PREVIEW_START':
            return {
                ...state,
                latestReqSeq: Math.max(state.latestReqSeq, action.seq),
                previewLoading: true,
                previewError: null,
            };

        case 'PREVIEW_SUCCESS': {
            // Sequence guard: discard stale out-of-order responses
            if (action.seq < state.latestReqSeq || action.seq <= state.acceptedSeq) {
                return state;
            }
            const nextPreview = action.preview;
            const couponErr =
                nextPreview.couponEvaluation && nextPreview.couponEvaluation.eligible === false
                    ? friendlyErrorMessage({
                          reasonCode: nextPreview.couponEvaluation.reasonCode,
                          message: nextPreview.couponEvaluation.reasonMessage,
                      })
                    : null;
            const voucherErr =
                nextPreview.voucherEvaluation && nextPreview.voucherEvaluation.eligible === false
                    ? friendlyErrorMessage({
                          reasonCode: nextPreview.voucherEvaluation.reasonCode,
                          message: nextPreview.voucherEvaluation.reasonMessage,
                      })
                    : null;
            const redemptionErr =
                nextPreview.pipeline?.redemptionError || nextPreview.dailyCapError || null;

            return {
                ...state,
                acceptedSeq: action.seq,
                preview: nextPreview,
                previewLoading: false,
                previewError: null,
                previewFetchedAt: action.fetchedAt,
                previewContextSig: action.contextSig,
                offerError: redemptionErr || voucherErr || couponErr || null,
            };
        }

        case 'PREVIEW_ERROR':
            if (action.seq < state.latestReqSeq) {
                return state;
            }
            return {
                ...state,
                previewLoading: false,
                previewError: action.error,
            };

        case 'SYNC_PAYLOAD_SIGNATURE': {
            if (!state.boundPayloadSig) {
                return { ...state, boundPayloadSig: action.payloadSig };
            }
            if (state.boundPayloadSig === action.payloadSig || state.isPaying) {
                return state;
            }
            // Payload changed materially after binding/attempting -> rotate idempotency key
            return {
                ...state,
                boundPayloadSig: action.payloadSig,
                lastAttemptPayloadSig: null,
                idempotencyKey: generateBillIdempotencyKey(state.tabId),
                paymentStatusMessage: null,
            };
        }

        case 'PAYMENT_ATTEMPT_START':
            return {
                ...state,
                isPaying: true,
                boundPayloadSig: action.payloadSig,
                lastAttemptPayloadSig: action.payloadSig,
                paymentStatusMessage: null,
            };

        case 'PAYMENT_RETRYING_STATUS':
            return {
                ...state,
                paymentStatusMessage: action.message,
            };

        case 'PAYMENT_SUCCESS':
            return {
                ...state,
                isPaying: false,
                paymentStatusMessage: null,
                lastAttemptPayloadSig: null,
                boundPayloadSig: null,
                idempotencyKey: generateBillIdempotencyKey(state.tabId),
                walletOtpToken: null,
                walletOtpVerifiedAmountINR: null,
                pointsOtpToken: null,
                pointsOtpVerifiedPoints: null,
            };

        case 'PAYMENT_FAILED':
            return {
                ...state,
                isPaying: false,
                paymentStatusMessage: null,
                offerError: action.error || state.offerError,
                ...(action.clearOtp === 'WALLET' || action.clearOtp === 'BOTH'
                    ? { walletOtpToken: null, walletOtpVerifiedAmountINR: null }
                    : {}),
                ...(action.clearOtp === 'POINTS' || action.clearOtp === 'BOTH'
                    ? { pointsOtpToken: null, pointsOtpVerifiedPoints: null }
                    : {}),
            };

        default:
            return state;
    }
}

// Per-tab memory store (isolated across tabs, cleared on logout & branch switch)
const _tabStates = new Map<string, BillTabState>();
const _tabListeners = new Map<string, Set<() => void>>();

function notifyTab(tabId: string) {
    const set = _tabListeners.get(tabId);
    if (!set) return;
    for (const cb of set) cb();
}

export function getOrCreateTabState(tabId: string): BillTabState {
    let existing = _tabStates.get(tabId);
    if (!existing) {
        existing = createInitialBillTabState(tabId);
        _tabStates.set(tabId, existing);
    }
    return existing;
}

export function dispatchTabAction(tabId: string, action: BillOffersAction): BillTabState {
    const current = getOrCreateTabState(tabId);
    const next = billOffersReducer(current, action);
    if (next !== current) {
        _tabStates.set(tabId, next);
        notifyTab(tabId);
    }
    return next;
}

export function clearBillOffersTab(tabId: string): void {
    _tabStates.delete(tabId);
    notifyTab(tabId);
}

export function clearAllBillOffersTabs(): void {
    const ids = Array.from(_tabStates.keys());
    _tabStates.clear();
    for (const id of ids) notifyTab(id);
}

registerLoyaltySessionClearListener(clearAllBillOffersTabs);

export function useBillOffers(tabId: string, context: BillContextInput) {
    const legacyMode = useCapabilitiesStore((s) => s.legacyMode);
    const [, setTick] = useState(0);
    const state = getOrCreateTabState(tabId);

    useEffect(() => {
        let listeners = _tabListeners.get(tabId);
        if (!listeners) {
            listeners = new Set();
            _tabListeners.set(tabId, listeners);
        }
        const cb = () => setTick((n) => n + 1);
        listeners.add(cb);
        return () => {
            listeners?.delete(cb);
            if (listeners && listeners.size === 0) {
                _tabListeners.delete(tabId);
            }
        };
    }, [tabId]);

    const abortRef = useRef<AbortController | null>(null);
    const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const seqRef = useRef<number>(state.latestReqSeq);
    const contextRef = useRef(context);
    contextRef.current = context;

    const contextSig = useMemo(
        () => buildContextSignature(context, state),
        [
            context.mode,
            context.orderId,
            context.orderType,
            context.manualDiscountINR,
            context.discount?.type,
            context.discount?.value,
            context.items,
            state.customerPhone,
            state.redeemPointsInput,
            state.applyTierDiscount,
            state.couponCode,
            state.voucherCode,
            state.removeAutoCoupon,
        ],
    );

    const payloadSig = useMemo(
        () => buildPaymentPayloadSignature(context, state),
        [contextSig, context.paymentMode, state.walletAmountInput, state.referralCode],
    );

    useEffect(() => {
        dispatchTabAction(tabId, { type: 'SYNC_PAYLOAD_SIGNATURE', payloadSig });
    }, [tabId, payloadSig]);

    const isPreviewEnabled = useMemo(() => {
        if (context.enabled === false || legacyMode) return false;
        if (context.mode === 'ORDER') return Boolean(context.orderId);
        return Boolean(context.items && context.items.length > 0);
    }, [context.enabled, context.mode, context.orderId, context.items, legacyMode]);

    const fetchPreviewNow = useCallback(async (): Promise<ServerBillPreview | null> => {
        const ctx = contextRef.current;
        const curState = getOrCreateTabState(tabId);
        const capLegacy = useCapabilitiesStore.getState().legacyMode;
        if (ctx.enabled === false || capLegacy) return null;
        if (ctx.mode === 'ORDER' && !ctx.orderId) return null;
        if (ctx.mode === 'DIRECT' && (!ctx.items || ctx.items.length === 0)) return null;

        abortRef.current?.abort();
        const controller = new AbortController();
        abortRef.current = controller;

        seqRef.current += 1;
        const reqSeq = seqRef.current;
        const sig = buildContextSignature(ctx, curState);

        dispatchTabAction(tabId, { type: 'PREVIEW_START', seq: reqSeq });

        try {
            const redeemPoints = parsePositiveNumber(curState.redeemPointsInput);
            let result: ServerBillPreview;
            if (ctx.mode === 'ORDER' && ctx.orderId) {
                result = await previewOrderBill({
                    orderId: ctx.orderId,
                    phone: curState.customerPhone || undefined,
                    couponCode: curState.couponCode || undefined,
                    voucherCode: curState.voucherCode || undefined,
                    removeAutoCoupon: curState.removeAutoCoupon || undefined,
                    redeemPoints,
                    applyTierDiscount: curState.applyTierDiscount,
                    manualDiscountINR: ctx.manualDiscountINR,
                    authoritative: true,
                    signal: controller.signal,
                });
            } else {
                result = await previewDirectBill(
                    {
                        items: ctx.items || [],
                        orderType: ctx.orderType || 'TAKEAWAY',
                        discount: ctx.discount ?? undefined,
                        customerPhone: curState.customerPhone || undefined,
                        redeemPoints,
                        couponCode: curState.couponCode || undefined,
                        voucherCode: curState.voucherCode || undefined,
                        removeAutoCoupon: curState.removeAutoCoupon || undefined,
                        applyTierDiscount: curState.applyTierDiscount,
                    },
                    controller.signal,
                );
            }

            if (controller.signal.aborted) return null;
            dispatchTabAction(tabId, {
                type: 'PREVIEW_SUCCESS',
                seq: reqSeq,
                preview: result,
                contextSig: sig,
                fetchedAt: Date.now(),
            });
            return result;
        } catch (err: any) {
            if (err?.name === 'AbortError' || controller.signal.aborted) {
                return null;
            }
            const msg = friendlyErrorMessage(err, 'Could not refresh bill preview');
            safeLogger.warn('Preview error', { code: err?.code, reasonCode: err?.reasonCode });
            dispatchTabAction(tabId, { type: 'PREVIEW_ERROR', seq: reqSeq, error: msg });
            return null;
        }
    }, [tabId]);

    // Debounced 300ms preview trigger whenever cart, customer, or offer intents change
    useEffect(() => {
        if (!isPreviewEnabled) return;
        if (debounceRef.current) clearTimeout(debounceRef.current);
        debounceRef.current = setTimeout(() => {
            fetchPreviewNow();
        }, PREVIEW_DEBOUNCE_MS);
        return () => {
            if (debounceRef.current) clearTimeout(debounceRef.current);
        };
    }, [isPreviewEnabled, contextSig, fetchPreviewNow]);

    // Cancel in-flight request when tab unmounts
    useEffect(() => {
        return () => {
            if (debounceRef.current) clearTimeout(debounceRef.current);
            abortRef.current?.abort();
        };
    }, []);

    const ensureFreshPreview = useCallback(async (): Promise<ServerBillPreview | null> => {
        const curState = getOrCreateTabState(tabId);
        const curSig = buildContextSignature(contextRef.current, curState);
        if (!isPreviewExpiredOrDirty(curState, curSig)) {
            return curState.preview;
        }
        return fetchPreviewNow();
    }, [tabId, fetchPreviewNow]);

    const runPaymentWithIdempotency = useCallback(
        async <T,>(submitFn: (idempotencyKey: string) => Promise<T>): Promise<T> => {
            const curState = getOrCreateTabState(tabId);
            const sig = buildPaymentPayloadSignature(contextRef.current, curState);
            dispatchTabAction(tabId, { type: 'SYNC_PAYLOAD_SIGNATURE', payloadSig: sig });
            const syncedState = getOrCreateTabState(tabId);
            const attemptKey = syncedState.idempotencyKey;

            dispatchTabAction(tabId, { type: 'PAYMENT_ATTEMPT_START', payloadSig: sig });

            const handleFailure = async (err: any): Promise<never> => {
                const code = err?.code || err?.reasonCode;
                let clearOtp: 'WALLET' | 'POINTS' | 'BOTH' | undefined;
                if (typeof code === 'string' && code.startsWith('WALLET_OTP')) {
                    clearOtp = 'WALLET';
                } else if (typeof code === 'string' && code.startsWith('POINTS_OTP')) {
                    clearOtp = 'POINTS';
                }
                const mapped = friendlyErrorMessage(err, 'Payment failed');
                dispatchTabAction(tabId, { type: 'PAYMENT_FAILED', error: mapped, clearOtp });
                if (err instanceof ApiError && err.status === 400) {
                    await fetchPreviewNow();
                }
                throw err;
            };

            try {
                const result = await submitFn(attemptKey);
                dispatchTabAction(tabId, { type: 'PAYMENT_SUCCESS' });
                return result;
            } catch (err: any) {
                const isRetryableTimeout =
                    (err instanceof ApiError && (err.isTimeout || err.code === 'REQUEST_TIMEOUT' || err.status === 503)) ||
                    err?.isTimeout === true ||
                    err?.code === 'REQUEST_TIMEOUT' ||
                    err?.message === 'Network request failed';

                if (isRetryableTimeout) {
                    dispatchTabAction(tabId, {
                        type: 'PAYMENT_RETRYING_STATUS',
                        message: LoyaltyStrings.labels.checkingPaymentStatus,
                    });
                    await new Promise<void>((resolve) => setTimeout(() => resolve(), 1200));
                    try {
                        // Reuse EXACT same idempotencyKey — never generate a fresh attempt key on retry
                        const retryResult = await submitFn(attemptKey);
                        dispatchTabAction(tabId, { type: 'PAYMENT_SUCCESS' });
                        return retryResult;
                    } catch (retryErr: any) {
                        return handleFailure(retryErr);
                    }
                }
                return handleFailure(err);
            }
        },
        [tabId, fetchPreviewNow],
    );

    const isStale = isPreviewExpiredOrDirty(state, contextSig);
    const activePreview = state.preview?.serverPreview
        ? { ...state.preview, ...state.preview.serverPreview }
        : state.preview;

    return {
        state,
        preview: activePreview as ServerBillPreview | null,
        isPreviewEnabled,
        isStale,
        needsRefresh: isStale,
        canPay: !state.previewLoading && !isStale && !state.isPaying,
        idempotencyKey: state.idempotencyKey,

        setCustomer: (phone: string, name?: string) =>
            dispatchTabAction(tabId, { type: 'SET_CUSTOMER', phone, name }),
        setRedeemPoints: (value: string) =>
            dispatchTabAction(tabId, { type: 'SET_REDEEM_POINTS', value }),
        setApplyTierDiscount: (value: boolean) =>
            dispatchTabAction(tabId, { type: 'SET_APPLY_TIER', value }),
        applyCouponCode: (code: string) =>
            dispatchTabAction(tabId, { type: 'SET_COUPON', code }),
        applyVoucherCode: (code: string) =>
            dispatchTabAction(tabId, { type: 'SET_VOUCHER', code }),
        removeAutoCoupon: () =>
            dispatchTabAction(tabId, { type: 'REMOVE_AUTO_COUPON' }),
        clearExclusivityMessage: () =>
            dispatchTabAction(tabId, { type: 'CLEAR_EXCLUSIVITY_MESSAGE' }),
        setWalletAmount: (value: string) =>
            dispatchTabAction(tabId, { type: 'SET_WALLET_AMOUNT', value }),
        setWalletOtp: (token: string | null, amountINR: number | null) =>
            dispatchTabAction(tabId, { type: 'SET_WALLET_OTP', token, amountINR }),
        setPointsOtp: (token: string | null, points: number | null) =>
            dispatchTabAction(tabId, { type: 'SET_POINTS_OTP', token, points }),
        setReferralCode: (code: string) =>
            dispatchTabAction(tabId, { type: 'SET_REFERRAL_CODE', code }),
        setConsent: (consent: Partial<ConsentSelection>) =>
            dispatchTabAction(tabId, { type: 'SET_CONSENT', consent }),
        clearOfferError: () => dispatchTabAction(tabId, { type: 'SET_OFFER_ERROR', error: null }),
        resetTab: () => dispatchTabAction(tabId, { type: 'RESET_TAB' }),
        refreshNow: fetchPreviewNow,
        ensureFreshPreview,
        runPaymentWithIdempotency,

        buildSettlementIntent: () => {
            const cur = getOrCreateTabState(tabId);
            const walletAmount = parsePositiveNumber(cur.walletAmountInput);
            const redeemPoints = parsePositiveNumber(cur.redeemPointsInput);
            const hasConsentChoice =
                cur.consent.whatsappMarketing || cur.consent.whatsappLoyaltyUpdates;
            return {
                customerPhone: cur.customerPhone || undefined,
                customerName: cur.customerName || undefined,
                redeemPoints,
                pointsOtpToken: redeemPoints && cur.pointsOtpToken ? cur.pointsOtpToken : undefined,
                applyTierDiscount: cur.applyTierDiscount,
                couponCode: cur.couponCode || undefined,
                voucherCode: cur.voucherCode || undefined,
                removeAutoCoupon: cur.removeAutoCoupon || undefined,
                walletAmountINR: walletAmount,
                walletOtpToken: walletAmount && cur.walletOtpToken ? cur.walletOtpToken : undefined,
                referralCode: cur.referralCode.trim() || undefined,
                consent: hasConsentChoice
                    ? {
                          whatsappMarketing: cur.consent.whatsappMarketing,
                          whatsappLoyaltyUpdates: cur.consent.whatsappLoyaltyUpdates,
                          preferredLanguage: cur.consent.preferredLanguage,
                          source: 'POS' as const,
                      }
                    : undefined,
            };
        },
    };
}
