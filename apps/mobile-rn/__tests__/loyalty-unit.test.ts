import fs from 'fs';
import path from 'path';
import {
    EMPTY_CAPABILITY_FLAGS,
    Permission,
    REASON_CODE_MESSAGES,
    billOffersReducer,
    buildContextSignature,
    buildPaymentPayloadSignature,
    canSeeUnmaskedPhone,
    clearAllBillOffersTabs,
    clearAllLoyaltySessionState,
    createInitialBillTabState,
    dispatchTabAction,
    formatProgramTitle,
    formatRupees,
    formatRupeesExact,
    formatSignedRupees,
    friendlyErrorMessage,
    getOrCreateTabState,
    hasAnyPermission,
    hasPermission,
    isPreviewExpiredOrDirty,
    maskPhoneSafe,
    parsePositiveNumber,
    redactSensitiveData,
    registerCapabilitiesUnauthorizedHandler,
    sanitizeAmountInput,
    sanitizePointsInput,
    useCapabilitiesStore,
} from '../src/loyalty';
import { Endpoints } from '../src/constants/api';
import { setAuthToken } from '../src/services/api';
import {
    OfflineBlockedError,
    cacheGet,
    cacheSet,
    canEnqueueOfflineAction,
    containsLoyaltyOrOfferIntent,
    enqueueAction,
    generateOfflineId,
    getCachedCustomerHint,
    getQueue,
    cacheCustomerHint,
    syncQueue,
} from '../src/services/offline';

describe('Money & Input Helpers', () => {
    it('formats rupees and signed values cleanly without device discount math', () => {
        expect(formatRupees(1250)).toContain('1,250');
        expect(formatRupeesExact(125.5)).toBe('₹125.50');
        expect(formatRupeesExact(125)).toContain('125');
        expect(formatSignedRupees(-50)).toMatch(/^-₹50/);
        expect(sanitizePointsInput('12a34b56789')).toBe('1234567');
        expect(sanitizeAmountInput('abc123.456')).toBe('123.45');
        expect(parsePositiveNumber('0')).toBeUndefined();
        expect(parsePositiveNumber('-10')).toBeUndefined();
        expect(parsePositiveNumber('45.5')).toBe(45.5);
    });
});

describe('Contract Reason Code & Error Code Message Coverage', () => {
    it('maps every errorCode & reasonCode in docs/mobile-loyalty-contract.md', () => {
        const contractPath = path.resolve(
            __dirname,
            '../../../docs/mobile-loyalty-contract.md',
        );
        const content = fs.readFileSync(contractPath, 'utf8');
        const errorSection = content.split('## Error Codes, Reason Codes & Limits')[1] || '';
        const matches = Array.from(errorSection.matchAll(/`([A-Z][A-Z0-9_]{2,})`/g)).map(
            (m) => m[1],
        );
        const ignoreMetaTokens = new Set([
            'POS',
            'ONLINE',
            'QR',
            'DINE_IN',
            'TAKEAWAY',
            'DELIVERY',
            'REFUND',
            'ADJUSTMENT',
            'UPI_COUNTER',
            'CARD_COUNTER',
        ]);
        const uniqueCodes = Array.from(new Set(matches)).filter((c) => !ignoreMetaTokens.has(c));

        expect(uniqueCodes.length).toBeGreaterThan(25);
        for (const code of uniqueCodes) {
            expect(REASON_CODE_MESSAGES[code]).toBeTruthy();
        }
    });

    it('formats maxAllowedPoints clearly on 400 redemption errors', () => {
        const msg = friendlyErrorMessage({
            reasonCode: 'DAILY_REDEEM_CAP_EXCEEDED',
            maxAllowedPoints: 150,
        });
        expect(msg).toContain('Daily points redemption limit');
        expect(msg).toContain('150 pts');
    });
});

describe('useBillOffers Reducer & Lifecycle', () => {
    const baseCtx = {
        mode: 'DIRECT' as const,
        items: [{ menuItemId: 'm1', name: 'Paneer', priceINR: 300, quantity: 1 }],
        orderType: 'TAKEAWAY' as const,
        paymentMode: 'UPI',
    };

    it('enforces coupon <-> voucher mutual exclusivity with a user message', () => {
        let s = createInitialBillTabState('tab1');
        s = billOffersReducer(s, { type: 'SET_VOUCHER', code: 'vch100' });
        expect(s.voucherCode).toBe('VCH100');
        expect(s.couponCode).toBe('');
        expect(s.removeAutoCoupon).toBe(true);

        s = billOffersReducer(s, { type: 'SET_COUPON', code: 'save20' });
        expect(s.couponCode).toBe('SAVE20');
        expect(s.voucherCode).toBe('');
        expect(s.exclusivityMessage).toBeTruthy();

        s = billOffersReducer(s, { type: 'SET_VOUCHER', code: 'vch200' });
        expect(s.voucherCode).toBe('VCH200');
        expect(s.couponCode).toBe('');
        expect(s.removeAutoCoupon).toBe(true);
        expect(s.exclusivityMessage).toBeTruthy();
    });

    it('discards out-of-order stale preview responses by sequence number', () => {
        let s = createInitialBillTabState('tab1');
        const sig = buildContextSignature(baseCtx, s);

        s = billOffersReducer(s, { type: 'PREVIEW_START', seq: 2 });
        s = billOffersReducer(s, { type: 'PREVIEW_START', seq: 3 });

        // Out-of-order seq 2 arrives after seq 3 started -> must be ignored
        const staleResp = billOffersReducer(s, {
            type: 'PREVIEW_SUCCESS',
            seq: 2,
            preview: { subtotalINR: 100, grandTotalINR: 100, totalGSTINR: 0, gstBreakup: [], lineItems: [], roundOff: 0 },
            contextSig: sig,
            fetchedAt: 1000,
        });
        expect(staleResp.preview).toBeNull();
        expect(staleResp.acceptedSeq).toBe(0);

        // Seq 3 arrives -> accepted
        const freshResp = billOffersReducer(staleResp, {
            type: 'PREVIEW_SUCCESS',
            seq: 3,
            preview: { subtotalINR: 300, grandTotalINR: 300, totalGSTINR: 0, gstBreakup: [], lineItems: [], roundOff: 0 },
            contextSig: sig,
            fetchedAt: 2000,
        });
        expect(freshResp.preview?.grandTotalINR).toBe(300);
        expect(freshResp.acceptedSeq).toBe(3);
    });

    it('forces preview refresh after 60 seconds or on cart/intent changes', () => {
        let s = createInitialBillTabState('tab1');
        const sig1 = buildContextSignature(baseCtx, s);
        s = billOffersReducer(s, { type: 'PREVIEW_START', seq: 1 });
        s = billOffersReducer(s, {
            type: 'PREVIEW_SUCCESS',
            seq: 1,
            preview: { subtotalINR: 300, grandTotalINR: 300, totalGSTINR: 0, gstBreakup: [], lineItems: [], roundOff: 0 },
            contextSig: sig1,
            fetchedAt: 10_000,
        });

        expect(isPreviewExpiredOrDirty(s, sig1, 45_000)).toBe(false);
        expect(isPreviewExpiredOrDirty(s, sig1, 70_000)).toBe(true); // >= 60s elapsed

        const s2 = billOffersReducer(s, { type: 'SET_REDEEM_POINTS', value: '50' });
        const sig2 = buildContextSignature(baseCtx, s2);
        expect(isPreviewExpiredOrDirty(s2, sig2, 11_000)).toBe(true);
    });

    it('reuses idempotency key on retry and rotates after success or material payload change', () => {
        let s = createInitialBillTabState('tab1');
        const initialKey = s.idempotencyKey;
        const pSig1 = buildPaymentPayloadSignature(baseCtx, s);

        // Bind & attempt payment -> key preserved on retrying / failure
        s = billOffersReducer(s, { type: 'SYNC_PAYLOAD_SIGNATURE', payloadSig: pSig1 });
        expect(s.idempotencyKey).toBe(initialKey);
        s = billOffersReducer(s, { type: 'PAYMENT_ATTEMPT_START', payloadSig: pSig1 });
        s = billOffersReducer(s, { type: 'PAYMENT_RETRYING_STATUS', message: 'Checking status' });
        expect(s.idempotencyKey).toBe(initialKey);
        s = billOffersReducer(s, { type: 'PAYMENT_FAILED', error: 'Timeout' });
        expect(s.idempotencyKey).toBe(initialKey);

        // Material payload change rotates key
        const modified = billOffersReducer(s, { type: 'SET_COUPON', code: 'NEW10' });
        const pSig2 = buildPaymentPayloadSignature(baseCtx, modified);
        const afterChange = billOffersReducer(modified, {
            type: 'SYNC_PAYLOAD_SIGNATURE',
            payloadSig: pSig2,
        });
        expect(afterChange.idempotencyKey).not.toBe(initialKey);

        // Payment success also rotates key and wipes OTP tokens
        const withOtps = billOffersReducer(
            billOffersReducer(afterChange, { type: 'SET_WALLET_OTP', token: 'tok_w', amountINR: 200 }),
            { type: 'SET_POINTS_OTP', token: 'tok_p', points: 100 },
        );
        const keyBeforeSuccess = withOtps.idempotencyKey;
        const afterSuccess = billOffersReducer(withOtps, { type: 'PAYMENT_SUCCESS' });
        expect(afterSuccess.idempotencyKey).not.toBe(keyBeforeSuccess);
        expect(afterSuccess.walletOtpToken).toBeNull();
        expect(afterSuccess.pointsOtpToken).toBeNull();
    });

    it('invalidates single-use OTP tokens if customer raises points or wallet amount above verified limit', () => {
        let s = createInitialBillTabState('tab1');
        s = billOffersReducer(s, { type: 'SET_POINTS_OTP', token: 'p_tok', points: 100 });
        s = billOffersReducer(s, { type: 'SET_REDEEM_POINTS', value: '80' });
        expect(s.pointsOtpToken).toBe('p_tok'); // <= verified still valid
        s = billOffersReducer(s, { type: 'SET_REDEEM_POINTS', value: '150' });
        expect(s.pointsOtpToken).toBeNull();

        s = billOffersReducer(s, { type: 'SET_WALLET_OTP', token: 'w_tok', amountINR: 300 });
        s = billOffersReducer(s, { type: 'SET_WALLET_AMOUNT', value: '350' });
        expect(s.walletOtpToken).toBeNull();
    });
});

describe('Permissions & Phone Masking', () => {
    it('gates permissions matching DEFAULT_ROLE_PERMISSIONS and capability overrides', () => {
        expect(hasPermission(Permission.INVOICE_CREATE, { role: 'WAITER' })).toBe(false);
        expect(hasPermission(Permission.POS_ACCESS, { role: 'WAITER' })).toBe(true);
        expect(
            hasPermission(Permission.WALLET_TOPUP, { role: 'BRANCH_MANAGER' }),
        ).toBe(true);
        expect(
            hasPermission(Permission.WALLET_APPROVE, { role: 'BRANCH_MANAGER' }),
        ).toBe(false);
        expect(
            hasAnyPermission(
                [Permission.WALLET_APPROVE],
                { role: 'BRANCH_MANAGER' },
                [Permission.WALLET_APPROVE],
            ),
        ).toBe(true);

        expect(canSeeUnmaskedPhone({ role: 'WAITER' })).toBe(false);
        expect(canSeeUnmaskedPhone({ role: 'BRANCH_MANAGER' })).toBe(false);
        expect(canSeeUnmaskedPhone({ role: 'OWNER' })).toBe(true);
    });
});

describe('Offline Guard & Cache Restrictions', () => {
    beforeEach(() => {
        setAuthToken('jwt_test_token');
    });

    it('blocks enqueueing money-moving or loyalty-state-changing actions offline', async () => {
        expect(
            canEnqueueOfflineAction(Endpoints.BILLING_PAY, {
                orderId: 'o1',
                redeemPoints: 100,
            }).allowed,
        ).toBe(false);

        expect(
            canEnqueueOfflineAction(Endpoints.BILLING_DIRECT, {
                items: [],
                couponCode: 'SAVE10',
            }).allowed,
        ).toBe(false);

        expect(containsLoyaltyOrOfferIntent({ walletAmountINR: 200 })).toBe(true);

        expect(() =>
            enqueueAction({
                endpoint: Endpoints.WALLET_TOPUP_COUNTER,
                method: 'POST',
                body: { amountINR: 500 },
            }),
        ).toThrow(OfflineBlockedError);

        expect(() =>
            enqueueAction({
                endpoint: Endpoints.GIFTCARDS_ISSUE,
                method: 'POST',
                body: { amountINR: 1000 },
            }),
        ).toThrow(OfflineBlockedError);

        // Plain KOT / order without loyalty/offer/payment fields remains queueable offline
        const plainCheck = canEnqueueOfflineAction(Endpoints.ORDER_TAKEAWAY, {
            items: [{ menuItemId: 'm1', quantity: 1 }],
        });
        expect(plainCheck.allowed).toBe(true);
    });

    it('refuses to replay any legacy queued payment containing loyalty/coupon/voucher/wallet fields during syncQueue', async () => {
        const poisonedEntry = [
            {
                id: generateOfflineId('test'),
                endpoint: '/api/billing/pay',
                method: 'POST',
                body: { orderId: 'ord1', redeemPoints: 200, walletAmountINR: 100 },
                createdAt: Date.now(),
            },
        ];
        cacheSet('offline_action_queue', poisonedEntry);

        const apiSpy = jest.fn(async () => ({}));
        const res = await syncQueue(apiSpy);
        expect(apiSpy).not.toHaveBeenCalled();
        expect(res.dropped).toBe(1);
        expect(getQueue()).toHaveLength(0);
    });

    it('prevents persisting sensitive wallet/voucher/insight/consent/otp keys in MMKV and tags cached customer hints', () => {
        expect(() => cacheSet('wallet_balance_123', { availableINR: 500 })).toThrow(
            OfflineBlockedError,
        );
        expect(cacheGet('wallet_balance_123')).toBeNull();

        expect(() => cacheSet('voucher_list_123', [])).toThrow(OfflineBlockedError);
        expect(cacheGet('voucher_list_123')).toBeNull();

        cacheCustomerHint('9876543210', { name: 'Riya', tier: 'GOLD' });
        const hint = getCachedCustomerHint('9876543210');
        expect(hint?.isCachedHint).toBe(true);
        expect(hint?.staleLabel).toMatch(/outdated/i);
        expect(hint?.name).toBe('Riya');
    });
});

describe('Capabilities State Machine (LEGACY, LOADED, UNKNOWN, AUTH_ERROR) & Session Clear', () => {
    afterEach(() => {
        clearAllLoyaltySessionState();
        clearAllBillOffersTabs();
        registerCapabilitiesUnauthorizedHandler(null);
        jest.useRealTimers();
        jest.restoreAllMocks();
    });

    it('enters LEGACY mode and hides new flags when /api/me/capabilities returns 404', async () => {
        jest.spyOn(global, 'fetch' as any).mockResolvedValue({
            ok: false,
            status: 404,
            json: async () => ({ error: 'Not Found' }),
        } as any);

        await useCapabilitiesStore.getState().loadCapabilities();
        const cap = useCapabilitiesStore.getState();
        expect(cap.status).toBe('LEGACY');
        expect(cap.loaded).toBe(true);
        expect(cap.legacyMode).toBe(true);
        expect(cap.flags).toEqual(EMPTY_CAPABILITY_FLAGS);
    });

    it('handles UNKNOWN (5xx/network/timeout) with backoff retry, preserves last known if present, and never falls back to client math', async () => {
        jest.useFakeTimers();

        // 1. Initial 503 -> UNKNOWN, all flags false, legacyMode MUST stay false
        const fetchMock = jest
            .spyOn(global, 'fetch' as any)
            .mockResolvedValueOnce({
                ok: false,
                status: 503,
                json: async () => ({ error: 'Service unavailable' }),
            } as any)
            .mockRejectedValueOnce(new Error('Network request failed'))
            .mockResolvedValueOnce({
                ok: true,
                status: 200,
                json: async () => ({
                    apiCapabilityVersion: 1,
                    userId: 'u1',
                    role: 'OWNER',
                    restaurantId: 'r1',
                    branchId: null,
                    permissions: ['INVOICE_CREATE'],
                    flags: {
                        ...EMPTY_CAPABILITY_FLAGS,
                        loyaltyEnabled: true,
                        couponsEnabled: true,
                        walletEnabled: true,
                    },
                    thresholds: {
                        redemptionOtpRequired: { points: 200, walletINR: 500 },
                        maxRedemptionPercent: 100,
                        maxPointsRedeemedPerCustomerPerDay: null,
                        pointsPerRupeeRedemption: 10,
                        minimumRedemptionPoints: 50,
                    },
                }),
            } as any)
            // 4th call: 500 during flapping network -> retains last-known LOADED flags in memory
            .mockResolvedValueOnce({
                ok: false,
                status: 500,
                json: async () => ({ error: 'Internal error' }),
            } as any)
            // 5th call: 401 -> AUTH_ERROR
            .mockResolvedValueOnce({
                ok: false,
                status: 401,
                json: async () => ({ error: 'Token expired' }),
            } as any);

        await useCapabilitiesStore.getState().loadCapabilities();
        let cap = useCapabilitiesStore.getState();
        expect(cap.status).toBe('UNKNOWN');
        expect(cap.legacyMode).toBe(false);
        expect(cap.hasLastKnown).toBe(false);
        expect(cap.flags).toEqual(EMPTY_CAPABILITY_FLAGS);

        // Advance timer 1s -> 1st backoff retry triggers network failure -> schedules 2s backoff
        await jest.advanceTimersByTimeAsync(1100);
        cap = useCapabilitiesStore.getState();
        expect(cap.status).toBe('UNKNOWN');
        expect(cap.retryAttempt).toBe(2);

        // Advance timer 2s -> 2nd backoff retry recovers to LOADED (200)
        await jest.advanceTimersByTimeAsync(2100);
        cap = useCapabilitiesStore.getState();
        expect(cap.status).toBe('LOADED');
        expect(cap.hasLastKnown).toBe(true);
        expect(cap.flags.loyaltyEnabled).toBe(true);
        expect(cap.flags.walletEnabled).toBe(true);

        // Flapping 500 keeps last known capabilities in memory
        await useCapabilitiesStore.getState().loadCapabilities(null, { skipScheduleRetry: true });
        cap = useCapabilitiesStore.getState();
        expect(cap.status).toBe('UNKNOWN');
        expect(cap.hasLastKnown).toBe(true);
        expect(cap.legacyMode).toBe(false);
        expect(cap.flags.loyaltyEnabled).toBe(true);

        // 401 triggers AUTH_ERROR and invokes unauthorized handler
        const unauthSpy = jest.fn();
        registerCapabilitiesUnauthorizedHandler(unauthSpy);
        await useCapabilitiesStore.getState().loadCapabilities();
        cap = useCapabilitiesStore.getState();
        expect(cap.status).toBe('AUTH_ERROR');
        expect(cap.legacyMode).toBe(false);
        expect(unauthSpy).toHaveBeenCalledTimes(1);
        expect(fetchMock).toHaveBeenCalledTimes(5);
    });

    it('clears all capabilities and per-tab bill states on logout / branch switch', () => {
        useCapabilitiesStore.getState().setCapabilitiesForTest({
            loaded: true,
            flags: { ...EMPTY_CAPABILITY_FLAGS, loyaltyEnabled: true, walletEnabled: true },
        });
        dispatchTabAction('tab_a', { type: 'SET_WALLET_OTP', token: 'secret_jwt', amountINR: 400 });
        expect(getOrCreateTabState('tab_a').walletOtpToken).toBe('secret_jwt');

        clearAllLoyaltySessionState();
        expect(useCapabilitiesStore.getState().loaded).toBe(false);
        expect(useCapabilitiesStore.getState().flags.loyaltyEnabled).toBe(false);
        expect(getOrCreateTabState('tab_a').walletOtpToken).toBeNull();
    });
});

describe('Safe Logger Masking', () => {
    it('masks phone numbers, 6-digit OTPs, JWTs, voucher codes, and gift card codes', () => {
        expect(maskPhoneSafe('+91 9876543210')).toBe('******3210');

        const redacted = redactSensitiveData({
            customerPhone: '9876543210',
            otp: '482910',
            walletOtpToken: 'eyJhbGciOiJIUzI1NiJ9.payload123.sig456',
            giftCardCode: 'GC-9988-AABB',
            note: 'Guest 9876543210 entered OTP 482910',
        }) as any;

        expect(redacted.customerPhone).toBe('******3210');
        expect(redacted.otp).toBe('***REDACTED***');
        expect(redacted.walletOtpToken).toBe('***REDACTED***');
        expect(redacted.giftCardCode).toBe('***REDACTED***');
        expect(redacted.note).not.toContain('9876543210');
        expect(redacted.note).not.toContain('482910');
    });
});

describe('Program Name Display Helpers', () => {
    it('falls back to Loyalty Club when blank or absent and truncates to 40 chars', () => {
        expect(formatProgramTitle(undefined)).toBe('Loyalty Club');
        expect(formatProgramTitle(null)).toBe('Loyalty Club');
        expect(formatProgramTitle('   ')).toBe('Loyalty Club');
        expect(formatProgramTitle('Spice Rewards')).toBe('Spice Rewards');
        expect(formatProgramTitle('A'.repeat(55)).length).toBe(40);
    });
});
