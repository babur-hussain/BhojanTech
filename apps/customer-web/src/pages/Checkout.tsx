import { useState, useRef, useEffect } from 'react';
import { useCartStore } from '../store/cartStore';
import { useAuthStore } from '../store/authStore';
import { useNavigate } from 'react-router-dom';
import { ArrowLeft, Loader2, Gift, Ticket, X, Plus, Wallet } from 'lucide-react';
import { createOrder, fetchMenu, loadRazorpay, api, updateProfile } from '../services/api';
import { LOYALTY_STRINGS as S } from '../i18n/loyalty';
import {
    COUNTRY_DIAL_OPTIONS,
    formatMoney,
    getCurrencyDecimals,
    getDefaultDialCode,
} from '../utils/currency';
import { auth } from '../config/firebase';
import { RecaptchaVerifier, signInWithPhoneNumber, signOut } from 'firebase/auth';
import type { ConfirmationResult } from 'firebase/auth';

export const Checkout = () => {
    const {
        items,
        getFinancials,
        outletContext,
        customerName,
        customerPhone,
        setCustomerDetails,
        addItem,
        updateQuantity,
        removeItem,
        clearCart,
        clearTableSession,
        restaurantId,
        tableNumber,
        tableSessionToken,
    } = useCartStore();
    const { isAuthenticated, user, setUser } = useAuthStore();
    const [isProcessing, setIsProcessing] = useState(false);
    const [countryDial, setCountryDial] = useState(() => getDefaultDialCode(outletContext?.countryCode));
    
    // Auth State for Inline Login
    const [dob, setDob] = useState('');
    const [otp, setOtp] = useState('');
    const [consentRecorded, setConsentRecorded] = useState(true);
    const [checkoutWaMarketing, setCheckoutWaMarketing] = useState(false);
    const [checkoutWaLoyalty, setCheckoutWaLoyalty] = useState(false);
    const [otpStep, setOtpStep] = useState(false);
    const [isVerifying, setIsVerifying] = useState(false);
    const [authError, setAuthError] = useState('');
    const [checkoutError, setCheckoutError] = useState('');
    const [confirmationResult, setConfirmationResult] = useState<ConfirmationResult | null>(null);
    const recaptchaVerifierRef = useRef<RecaptchaVerifier | null>(null);

    const navigate = useNavigate();

    const financials = getFinancials();
    const total = financials.subtotal;
    const gst = financials.taxAmount;
    const finalTotal = financials.grandTotal;
    const fmt = (n: number) => formatMoney(n, outletContext);

    // Loyalty quote state (for logged-in online orders)
    const [usePoints, setUsePoints] = useState(false);
    const [redeemPoints, setRedeemPoints] = useState(0);
    const [loyaltyQuote, setLoyaltyQuote] = useState<any>(null);
    const [quoteError, setQuoteError] = useState('');

    // Coupon & Voucher state (mutually exclusive)
    const [couponInput, setCouponInput] = useState('');
    const [appliedCouponCode, setAppliedCouponCode] = useState('');
    const [availableCoupons, setAvailableCoupons] = useState<any[]>([]);
    const [couponError, setCouponError] = useState('');
    const [appliedVoucherCode, setAppliedVoucherCode] = useState('');
    const [availableVouchers, setAvailableVouchers] = useState<any[]>([]);
    const [voucherError, setVoucherError] = useState('');
    const [freeItemSuggestion, setFreeItemSuggestion] = useState<any>(null);

    // Store Wallet state (logged-in online/wallet checkout)
    const [walletInfo, setWalletInfo] = useState<any>(null);
    const [useWallet, setUseWallet] = useState(false);
    const [walletAmountInput, setWalletAmountInput] = useState<string>('');

    useEffect(() => {
        if (!isAuthenticated || !restaurantId || items.length === 0) {
            setAvailableCoupons([]);
            setAvailableVouchers([]);
            return;
        }
        api.get(`/customer/coupons?subtotalINR=${total}&orderType=${tableNumber ? 'DINE_IN' : 'DELIVERY'}`)
            .then((r) => setAvailableCoupons(r.data.coupons || []))
            .catch(() => {});
        api.get('/customer/vouchers?status=ISSUED')
            .then((r) => setAvailableVouchers(r.data.vouchers || []))
            .catch(() => {});
        api.get('/customer/wallet')
            .then((r) => setWalletInfo(r.data))
            .catch(() => {});
    }, [isAuthenticated, restaurantId, total, tableNumber, items.length]);

    useEffect(() => {
        if (!isAuthenticated || !restaurantId || items.length === 0) {
            setLoyaltyQuote(null);
            return;
        }
        const t = setTimeout(async () => {
            try {
                setQuoteError('');
                const requested = usePoints ? redeemPoints : 0;
                const res = await api.post('/customer/loyalty/quote', {
                    orderType: tableNumber ? 'DINE_IN' : 'DELIVERY',
                    lines: items.map((i) => ({
                        menuItemId: i.menuItemId,
                        quantity: i.quantity,
                        lineTotalINR: +(i.price * i.quantity).toFixed(2),
                    })),
                    subtotalINR: total,
                    discountsINR: 0,
                    taxINR: gst,
                    grandTotalINR: finalTotal,
                    redeemPoints: requested,
                    ...(appliedVoucherCode ? { voucherCode: appliedVoucherCode } : appliedCouponCode ? { couponCode: appliedCouponCode } : {}),
                });
                setLoyaltyQuote(res.data);
                if (appliedCouponCode && res.data.coupon && !res.data.coupon.eligible) {
                    setCouponError(res.data.coupon.reasonMessage || 'Coupon not eligible');
                } else {
                    setCouponError('');
                }
                if (appliedVoucherCode && res.data.voucher && !res.data.voucher.eligible) {
                    setVoucherError(res.data.voucher.reasonMessage || 'Voucher not eligible');
                    setFreeItemSuggestion(res.data.voucher.suggestedAddition || null);
                } else {
                    setVoucherError('');
                    setFreeItemSuggestion(null);
                }
                if (res.data.redemption?.error) {
                    setQuoteError(res.data.redemption.error);
                }
            } catch (err: any) {
                setQuoteError(err?.response?.data?.error || '');
            }
        }, 300);
        return () => clearTimeout(t);
    }, [isAuthenticated, restaurantId, items, total, gst, finalTotal, tableNumber, usePoints, redeemPoints, appliedCouponCode, appliedVoucherCode]);

    const appliedCouponDiscount =
        appliedCouponCode && !appliedVoucherCode && loyaltyQuote?.coupon?.eligible
            ? (loyaltyQuote.coupon.discountINR || 0)
            : 0;
    const appliedVoucherDiscount =
        appliedVoucherCode && loyaltyQuote?.voucher?.eligible
            ? (loyaltyQuote.voucher.discountINR || 0)
            : 0;
    const appliedLoyaltyDiscount = usePoints && !loyaltyQuote?.redemption?.error ? (loyaltyQuote?.redemption?.discountINR || 0) : 0;
    const netPayableOnline = Math.max(0, +(finalTotal - appliedCouponDiscount - appliedVoucherDiscount - appliedLoyaltyDiscount).toFixed(2));
    const availableWalletINR = walletInfo?.enabled && walletInfo?.wallet?.status !== 'FROZEN'
        ? Number(walletInfo.wallet?.availableINR || 0)
        : 0;
    const maxWalletUsableINR = Math.min(availableWalletINR, netPayableOnline);
    const requestedWalletINR = useWallet
        ? Math.min(Math.max(0, Number(walletAmountInput || 0)), maxWalletUsableINR)
        : 0;
    const remainingAfterWalletINR = Math.max(0, +(netPayableOnline - requestedWalletINR).toFixed(2));
    const isFullWalletCheckout = Boolean(useWallet && requestedWalletINR > 0 && remainingAfterWalletINR === 0);
    const hasRazorpayMinViolation = Boolean(
        useWallet && requestedWalletINR > 0 && remainingAfterWalletINR > 0 && remainingAfterWalletINR < 1
    );

    // Sync logged-in user to cartStore
    useEffect(() => {
        if (isAuthenticated && user) {
            setCustomerDetails(user.displayName || '', user.phoneNumber);
            api.get('/customer/preferences')
                .then((res) => setConsentRecorded(Boolean(res.data?.hasRecordedConsent)))
                .catch(() => setConsentRecorded(true));
        }
    }, [isAuthenticated, user, setCustomerDetails]);

    const getVerifier = async (): Promise<RecaptchaVerifier> => {
        if (recaptchaVerifierRef.current) return recaptchaVerifierRef.current;
        const verifier = new RecaptchaVerifier(auth, 'checkout-recaptcha', { size: 'invisible' });
        await verifier.render();
        recaptchaVerifierRef.current = verifier;
        return verifier;
    };

    const handleSendOtp = async () => {
        setAuthError('');
        const digits = customerPhone.replace(/\D/g, '');
        if (digits.length < 7) return setAuthError('Enter a valid phone number');
        if (!customerName.trim()) return setAuthError('Please enter your name');
        if (!dob) return setAuthError('Please enter your Date of Birth');

        setIsVerifying(true);
        try {
            const verifier = await getVerifier();
            const e164Phone = customerPhone.trim().startsWith('+') ? customerPhone.trim() : `${countryDial}${digits}`;
            const result = await signInWithPhoneNumber(auth, e164Phone, verifier);
            setConfirmationResult(result);
            setOtpStep(true);
        } catch (err: any) {
            console.error(err);
            setAuthError('Failed to send OTP. Please try again.');
        } finally {
            setIsVerifying(false);
        }
    };

    const handleVerifyOtp = async () => {
        setAuthError('');
        if (!confirmationResult || otp.length !== 6) return setAuthError('Enter 6-digit OTP');

        setIsVerifying(true);
        try {
            const credential = await confirmationResult.confirm(otp);
            const firebaseUser = credential.user;
            const firebaseToken = await firebaseUser.getIdToken();
            const digits = customerPhone.replace(/\D/g, '');
            const e164Phone = customerPhone.trim().startsWith('+') ? customerPhone.trim() : `${countryDial}${digits}`;
            
            const { data } = await api.post('/auth/customer-login', { firebaseToken, restaurantId });
            setUser({
                uid: firebaseUser.uid,
                phoneNumber: firebaseUser.phoneNumber || e164Phone,
                token: data.token,
                displayName: customerName,
            });
            await signOut(auth);

            // Update profile with name and dob
            if (dob || customerName) {
                await updateProfile({ name: customerName, dob: dob || undefined });
            }

            setOtpStep(false);
        } catch (err: any) {
            console.error(err);
            setAuthError('Invalid OTP');
        } finally {
            setIsVerifying(false);
        }
    };

    const handlePlaceOrder = async (payOnline: boolean) => {
        setCheckoutError('');
        if (!isAuthenticated) {
            if (!customerName || customerPhone.length < 10) {
                setCheckoutError('Please enter your Name and a valid 10-digit Phone number to continue.');
                return;
            }
            if (!otpStep) {
                await handleSendOtp();
                return;
            } else {
                setCheckoutError('Please verify your OTP first before placing the order.');
                return;
            }
        }

        if (tableNumber && !tableSessionToken) {
            clearTableSession();
            setCheckoutError('Your table session is invalid or expired. Please scan the QR code on your table again.');
            return;
        }

        if (payOnline && hasRazorpayMinViolation) {
            setCheckoutError(S.wallet.minRazorpayHint);
            return;
        }

        setIsProcessing(true);
        try {
            const payload = {
                restaurantId: restaurantId,
                tableId: tableNumber, // tableNumber in state holds the Mongo ID from the QR code
                items: items.map(i => ({
                    menuItemId: i.menuItemId,
                    name: i.name,
                    variantName: i.variantName,
                    quantity: i.quantity,
                    priceAtOrderTime: i.price,
                    notes: i.notes
                })),
                customerName,
                customerPhone,
                paymentMode: payOnline ? (isFullWalletCheckout ? 'WALLET' : 'ONLINE') : 'PAY_AT_COUNTER',
                returnBaseUrl: typeof window !== 'undefined' ? window.location.origin : undefined,
                ...(payOnline && useWallet && requestedWalletINR > 0 ? { walletAmountINR: requestedWalletINR } : {}),
                ...(payOnline && usePoints && redeemPoints > 0 ? { redeemPoints } : {}),
                ...(appliedVoucherCode
                  ? { voucherCode: appliedVoucherCode }
                  : appliedCouponCode
                    ? { couponCode: appliedCouponCode }
                    : !payOnline && couponInput.trim()
                      ? { couponCode: couponInput.trim().toUpperCase() }
                      : {}),
                ...(!consentRecorded && (checkoutWaMarketing || checkoutWaLoyalty)
                  ? {
                      consent: {
                        whatsappMarketing: checkoutWaMarketing,
                        whatsappLoyaltyUpdates: checkoutWaLoyalty,
                      },
                    }
                  : {}),
            };

            const res = await createOrder(payload);

            if (payOnline && res.checkoutUrl) {
                clearCart();
                window.location.assign(res.checkoutUrl);
                return;
            }

            if (payOnline && res.razorpayOrderId) {
                const scriptLoaded = await loadRazorpay();
                if (!scriptLoaded) throw new Error('Razorpay load failed');

                const dec = getCurrencyDecimals(outletContext?.currencyCode, outletContext?.decimals);
                const minorMultiplier = Math.pow(10, dec);
                const options = {
                    key: import.meta.env.VITE_RAZORPAY_KEY_ID || '',
                    amount: res.amount ?? Math.round(netPayableOnline * minorMultiplier),
                    currency: outletContext?.currencyCode || 'INR',
                    name: 'Restaurant Order',
                    description: 'Food Order',
                    order_id: res.razorpayOrderId,
                    handler: function (_response: any) {
                        clearCart();
                        navigate(`/tracking/${res.orderId}`);
                    },
                    prefill: {
                        name: customerName,
                        contact: customerPhone
                    },
                    theme: { color: '#B91C1C' }
                };
                const rzp = new (window as any).Razorpay(options);
                rzp.open();
                setIsProcessing(false);
            } else {
                clearCart();
                if (tableNumber) {
                    navigate('/table-order');
                } else {
                    navigate(`/tracking/${res.orderId}`);
                }
            }
        } catch (e: any) {
            console.error(e);
            if (e?.response?.status === 403 && e?.response?.data?.code === 'TABLE_SESSION_REQUIRED') {
                clearTableSession();
                setCheckoutError(
                    e?.response?.data?.error ||
                    'Table session expired or invalid. Please re-scan the QR code on your table.'
                );
            } else {
                setCheckoutError(e?.response?.data?.error || 'Order failed. Please try again.');
            }
            setIsProcessing(false);
        }
    };

    if (items.length === 0) {
        return (
            <div className="min-h-screen bg-gray-50 flex flex-col items-center justify-center p-4">
                <h2 className="text-xl font-bold text-gray-500 mb-4">Your cart is empty</h2>
                <button onClick={() => navigate('/menu')} className="bg-brand-600 text-white max-w-sm px-6 py-3 rounded-xl font-bold w-full">Back to Menu</button>
            </div>
        );
    }

    return (
        <div className="bg-gray-50 min-h-screen flex flex-col pb-6">
            <div id="checkout-recaptcha"></div>
            <header className="bg-white p-4 shadow-sm flex items-center gap-3 sticky top-0 z-10">
                <button onClick={() => navigate(-1)} className="p-2 border rounded-xl"><ArrowLeft size={20} /></button>
                <h1 className="text-xl font-bold">Review Order</h1>
            </header>

            <main className="p-4 space-y-4">
                {/* Items List */}
                <div className="bg-white p-4 rounded-2xl shadow-sm border border-gray-100">
                    <h2 className="font-bold text-gray-900 mb-4">Your Items ({items.length})</h2>
                    {items.map(item => (
                        <div key={item.id} className="flex justify-between items-start mb-4 pb-4 border-b border-gray-50 last:border-0 last:pb-0 last:mb-0">
                            <div className="flex-1 pr-2">
                                <div className="flex items-center gap-2">
                                    <div className={`w-3 h-3 rounded border flex items-center justify-center p-[2px]`}>
                                        <div className={`w-full h-full rounded-sm ${item.isVeg ? 'bg-green-500' : 'bg-red-500'}`} />
                                    </div>
                                    <h3 className="font-semibold text-gray-800">{item.name}</h3>
                                </div>
                                {item.variantName && <p className="text-xs text-gray-500 mt-1 ml-5">Option: {item.variantName}</p>}
                                <p className="font-bold text-brand-600 mt-1 ml-5">{fmt(item.price * item.quantity)}</p>
                            </div>

                            <div className="flex items-center bg-gray-100 rounded-lg overflow-hidden border border-gray-200">
                                <button
                                    onClick={() => {
                                        if (item.quantity === 1) removeItem(item.id);
                                        else updateQuantity(item.id, -1);
                                    }}
                                    className="px-3 py-1 font-bold text-brand-600 hover:bg-gray-200"
                                >-</button>
                                <span className="w-8 text-center text-sm font-semibold">{item.quantity}</span>
                                <button onClick={() => updateQuantity(item.id, 1)} className="px-3 py-1 font-bold text-brand-600 hover:bg-gray-200">+</button>
                            </div>
                        </div>
                    ))}
                </div>

                {/* User Details */}
                {!isAuthenticated && (
                    <div className="bg-white p-4 rounded-2xl shadow-sm border border-gray-100 space-y-4">
                        <div className="flex items-center justify-between">
                            <h2 className="font-bold text-gray-900">Your Details</h2>
                            {otpStep && <span className="text-xs font-bold text-orange-500 bg-orange-50 px-2 py-1 rounded">OTP Sent</span>}
                        </div>
                        
                        {!otpStep ? (
                            <>
                                <div>
                                    <label className="text-xs font-semibold text-gray-500 uppercase tracking-wider mb-1 block">Phone Number *</label>
                                    <div className="flex gap-2">
                                        <select
                                            aria-label="Country code"
                                            value={countryDial}
                                            onChange={e => setCountryDial(e.target.value)}
                                            className="px-2.5 bg-gray-50 border border-gray-200 rounded-xl text-gray-700 font-semibold text-sm focus:outline-none"
                                        >
                                            {COUNTRY_DIAL_OPTIONS.map(o => (
                                                <option key={o.code} value={o.code}>{o.label}</option>
                                            ))}
                                        </select>
                                        <input
                                            type="tel"
                                            value={customerPhone}
                                            onChange={e => setCustomerDetails(customerName, e.target.value.replace(/\D/g, ''))}
                                            placeholder={countryDial === '+91' ? '10 digit mobile number' : 'Phone number'}
                                            className="w-full bg-gray-50 border border-gray-200 p-3 rounded-xl font-medium focus:outline-none focus:border-brand-500"
                                            maxLength={15}
                                        />
                                    </div>
                                </div>
                                <div>
                                    <label className="text-xs font-semibold text-gray-500 uppercase tracking-wider mb-1 block">Name *</label>
                                    <input
                                        type="text"
                                        value={customerName}
                                        onChange={e => setCustomerDetails(e.target.value, customerPhone)}
                                        placeholder="e.g. Rahul Sharma"
                                        className="w-full bg-gray-50 border border-gray-200 p-3 rounded-xl font-medium focus:outline-none focus:border-brand-500"
                                    />
                                </div>
                                <div>
                                    <label className="text-xs font-semibold text-gray-500 uppercase tracking-wider mb-1 block">Date of Birth *</label>
                                    <input
                                        type="date"
                                        value={dob}
                                        max={new Date().toISOString().split('T')[0]}
                                        onChange={e => setDob(e.target.value)}
                                        className="w-full bg-gray-50 border border-gray-200 p-3 rounded-xl font-medium focus:outline-none focus:border-brand-500"
                                    />
                                </div>
                                {authError && <p className="text-red-500 text-xs font-bold">{authError}</p>}
                                <button
                                    onClick={handleSendOtp}
                                    disabled={isVerifying}
                                    className="w-full bg-gray-900 text-white font-bold py-3 rounded-xl hover:bg-gray-800 disabled:opacity-50 flex items-center justify-center gap-2"
                                >
                                    {isVerifying ? <Loader2 size={18} className="animate-spin" /> : 'Verify to Continue'}
                                </button>
                            </>
                        ) : (
                            <div className="space-y-4">
                                <p className="text-sm text-gray-600">Enter the 6-digit code sent to {countryDial} {customerPhone}</p>
                                <input
                                    type="text"
                                    maxLength={6}
                                    value={otp}
                                    onChange={e => setOtp(e.target.value.replace(/\D/g, ''))}
                                    placeholder="Enter OTP"
                                    className="w-full text-center tracking-[0.5em] text-lg bg-gray-50 border border-gray-200 p-4 rounded-xl font-black focus:outline-none focus:border-brand-500"
                                />
                                {authError && <p className="text-red-500 text-xs font-bold text-center">{authError}</p>}
                                <div className="flex gap-2">
                                    <button
                                        onClick={() => setOtpStep(false)}
                                        className="w-1/3 bg-gray-100 text-gray-600 font-bold py-3 rounded-xl hover:bg-gray-200"
                                    >
                                        Back
                                    </button>
                                    <button
                                        onClick={handleVerifyOtp}
                                        disabled={isVerifying || otp.length !== 6}
                                        className="flex-1 bg-brand-600 text-white font-bold py-3 rounded-xl hover:bg-brand-700 disabled:opacity-50 flex items-center justify-center gap-2"
                                    >
                                        {isVerifying ? <Loader2 size={18} className="animate-spin" /> : 'Confirm OTP'}
                                    </button>
                                </div>
                            </div>
                        )}
                    </div>
                )}

                {/* Bill Details */}
                <div className="bg-white p-4 rounded-2xl shadow-sm border border-gray-100">
                    <h2 className="font-bold text-gray-900 mb-3">Bill Summary</h2>
                    <div className="flex justify-between text-sm text-gray-600 mb-2"><span>Item Total</span><span>{fmt(total)}</span></div>
                    {financials.serviceCharge > 0 && (
                        <div className="flex justify-between text-sm text-gray-600 mb-2"><span>Service Charge</span><span>{fmt(financials.serviceCharge)}</span></div>
                    )}
                    {gst > 0 && (
                        <div className="flex justify-between text-sm text-gray-600 mb-2">
                            <span>{financials.isExclusive ? financials.taxLabel : `Incl. ${financials.taxLabel}`}</span>
                            <span>{fmt(gst)}</span>
                        </div>
                    )}
                    {appliedCouponDiscount > 0 && (
                        <div className="flex justify-between text-sm text-green-600 font-semibold mb-2">
                            <span>Coupon ({appliedCouponCode})</span>
                            <span>-{fmt(appliedCouponDiscount)}</span>
                        </div>
                    )}
                    {appliedVoucherDiscount > 0 && (
                        <div className="flex justify-between text-sm text-amber-700 font-semibold mb-2">
                            <span>Voucher ({appliedVoucherCode})</span>
                            <span>-{fmt(appliedVoucherDiscount)}</span>
                        </div>
                    )}
                    {appliedLoyaltyDiscount > 0 && (
                        <div className="flex justify-between text-sm text-green-600 font-semibold mb-2">
                            <span>Loyalty Points Discount</span>
                            <span>-{fmt(appliedLoyaltyDiscount)}</span>
                        </div>
                    )}
                    {useWallet && requestedWalletINR > 0 && !tableNumber && (
                        <div className="flex justify-between text-sm text-emerald-700 font-semibold mb-2">
                            <span>Store Wallet</span>
                            <span>-{fmt(requestedWalletINR)}</span>
                        </div>
                    )}
                    <div className="border-t border-dashed my-3"></div>
                    <div className="flex justify-between font-black text-lg text-gray-900">
                        <span>{useWallet && requestedWalletINR > 0 && !tableNumber ? 'Balance Due' : 'Grand Total'}</span>
                        <span>{fmt(tableNumber ? finalTotal : remainingAfterWalletINR)}</span>
                    </div>
                </div>

                {/* Unified Offers Section (Coupon OR Voucher) */}
                <div className="bg-white p-4 rounded-2xl shadow-sm border border-gray-100 space-y-3">
                    <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2">
                            <Ticket size={18} className="text-brand-600" />
                            <span className="font-bold text-gray-900 text-sm">{S.offers.title}</span>
                        </div>
                        {appliedCouponCode && !couponError && appliedCouponDiscount > 0 && (
                            <span className="text-xs font-bold text-green-700 bg-green-50 px-2.5 py-0.5 rounded-full flex items-center gap-1">
                                {S.coupons.appliedLabel(appliedCouponCode, appliedCouponDiscount)}
                                <button
                                    type="button"
                                    onClick={() => { setAppliedCouponCode(''); setCouponInput(''); setCouponError(''); }}
                                >
                                    <X size={12} />
                                </button>
                            </span>
                        )}
                        {appliedVoucherCode && !voucherError && appliedVoucherDiscount > 0 && (
                            <span className="text-xs font-bold text-amber-800 bg-amber-50 px-2.5 py-0.5 rounded-full flex items-center gap-1">
                                {S.offers.voucherApplied(appliedVoucherCode, appliedVoucherDiscount)}
                                <button
                                    type="button"
                                    onClick={() => { setAppliedVoucherCode(''); setVoucherError(''); setFreeItemSuggestion(null); }}
                                >
                                    <X size={12} />
                                </button>
                            </span>
                        )}
                    </div>
                    <p className="text-[11px] text-gray-500">{S.offers.exclusiveNote}</p>

                    {isAuthenticated && !tableNumber ? (
                        <>
                            <div className="flex gap-2">
                                <input
                                    type="text"
                                    value={couponInput}
                                    onChange={(e) => setCouponInput(e.target.value.toUpperCase())}
                                    placeholder={S.coupons.placeholder}
                                    maxLength={24}
                                    className="flex-1 bg-gray-50 border border-gray-200 rounded-xl px-3 py-2 text-xs font-mono uppercase"
                                />
                                <button
                                    type="button"
                                    disabled={!couponInput.trim()}
                                    onClick={() => {
                                        setAppliedVoucherCode('');
                                        setVoucherError('');
                                        setFreeItemSuggestion(null);
                                        setAppliedCouponCode(couponInput.trim().toUpperCase());
                                    }}
                                    className="px-4 py-2 bg-gray-900 text-white rounded-xl text-xs font-bold disabled:opacity-40"
                                >
                                    {S.coupons.apply}
                                </button>
                            </div>
                            {couponError && <p className="text-xs font-semibold text-red-600">{couponError}</p>}
                            {voucherError && (
                                <div className="text-xs font-semibold text-red-600 bg-red-50 rounded-xl p-2.5 flex items-center justify-between gap-2">
                                    <span>{voucherError}</span>
                                    {freeItemSuggestion && (
                                        <button
                                            type="button"
                                            onClick={async () => {
                                                if (!restaurantId) return;
                                                const menu = await fetchMenu(restaurantId).catch(() => null);
                                                const menuList = Array.isArray(menu) ? menu : menu?.items || [];
                                                const mi = menuList.find((m: any) => m._id === freeItemSuggestion.menuItemId);
                                                if (mi) {
                                                    const variant = mi.variants?.[0];
                                                    addItem({
                                                        menuItemId: mi._id,
                                                        name: mi.name,
                                                        variantName: variant?.name !== 'Regular' ? variant?.name : undefined,
                                                        price: variant?.specialPriceINR ?? variant?.priceINR ?? 0,
                                                        quantity: freeItemSuggestion.quantity || 1,
                                                        isVeg: mi.isVeg ?? true,
                                                        gstSlab: mi.gstSlab ?? 5,
                                                    });
                                                }
                                            }}
                                            className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1 bg-brand-600 text-white rounded-lg text-[11px] font-bold"
                                        >
                                            <Plus size={12} /> {S.offers.addFreeItem(freeItemSuggestion.name || 'item')}
                                        </button>
                                    )}
                                </div>
                            )}

                            {availableVouchers.length > 0 && !appliedVoucherCode && (
                                <div className="space-y-1.5">
                                    <p className="text-[11px] font-bold text-gray-500 uppercase">{S.offers.myVouchers}</p>
                                    <div className="flex flex-wrap gap-1.5">
                                        {availableVouchers.map((v) => (
                                            <button
                                                key={v._id}
                                                type="button"
                                                onClick={() => {
                                                    setAppliedCouponCode('');
                                                    setCouponInput('');
                                                    setCouponError('');
                                                    setAppliedVoucherCode(v.code);
                                                }}
                                                className="text-xs font-bold bg-amber-50 border border-amber-200 text-amber-900 px-2.5 py-1 rounded-full"
                                            >
                                                {v.code} · {v.templateSnapshot?.name}
                                            </button>
                                        ))}
                                    </div>
                                </div>
                            )}

                            {availableCoupons.filter((c) => c.eligible && c.code).length > 0 && !appliedCouponCode && (
                                <div className="space-y-1.5">
                                    <p className="text-[11px] font-bold text-gray-500 uppercase">{S.coupons.availableOffers}</p>
                                    <div className="flex flex-wrap gap-1.5">
                                        {availableCoupons
                                            .filter((c) => c.eligible && c.code)
                                            .map((c) => (
                                                <button
                                                    key={c.couponId}
                                                    type="button"
                                                    onClick={() => {
                                                        setAppliedVoucherCode('');
                                                        setVoucherError('');
                                                        setCouponInput(c.code);
                                                        setAppliedCouponCode(c.code);
                                                    }}
                                                    className="text-xs font-bold bg-green-50 border border-green-200 text-green-900 px-2.5 py-1 rounded-full"
                                                >
                                                    {c.code} · Save {formatMoney(Number(c.discountINR || 0), outletContext, { decimals: 0 })}
                                                </button>
                                            ))}
                                    </div>
                                </div>
                            )}
                        </>
                    ) : (
                        <div className="space-y-2">
                            <div>
                                <label className="text-xs font-semibold text-gray-500 block mb-1">{S.coupons.payAtCounterLabel}</label>
                                <input
                                    type="text"
                                    value={couponInput}
                                    onChange={(e) => {
                                        setAppliedVoucherCode('');
                                        setCouponInput(e.target.value.toUpperCase());
                                    }}
                                    placeholder={S.coupons.placeholder}
                                    maxLength={24}
                                    className="w-full bg-gray-50 border border-gray-200 rounded-xl px-3 py-2 text-xs font-mono uppercase"
                                />
                            </div>
                            {isAuthenticated && availableVouchers.length > 0 && (
                                <div>
                                    <label className="text-xs font-semibold text-gray-500 block mb-1">{S.offers.payAtCounterVoucher}</label>
                                    <select
                                        value={appliedVoucherCode}
                                        onChange={(e) => {
                                            setCouponInput('');
                                            setAppliedVoucherCode(e.target.value);
                                        }}
                                        className="w-full bg-gray-50 border border-gray-200 rounded-xl px-3 py-2 text-xs font-semibold"
                                    >
                                        <option value="">None</option>
                                        {availableVouchers.map((v) => (
                                            <option key={v._id} value={v.code}>
                                                {v.code} — {v.templateSnapshot?.name}
                                            </option>
                                        ))}
                                    </select>
                                </div>
                            )}
                        </div>
                    )}
                </div>

                {/* Loyalty Redeem Control (Logged-in, Online Payment) */}
                {isAuthenticated && !tableNumber && loyaltyQuote?.enabled && (
                    <div className="bg-white p-4 rounded-2xl shadow-sm border border-gray-100 space-y-3">
                        <div className="flex items-center justify-between">
                            <div className="flex items-center gap-2">
                                <Gift size={18} className="text-amber-600" />
                                <span className="font-bold text-gray-900 text-sm">{S.checkout.redeemToggle}</span>
                            </div>
                            <input
                                type="checkbox"
                                checked={usePoints}
                                disabled={(loyaltyQuote.maxRedeemablePoints || 0) <= 0}
                                onChange={(e) => {
                                    const checked = e.target.checked;
                                    setUsePoints(checked);
                                    if (checked && redeemPoints === 0) {
                                        setRedeemPoints(loyaltyQuote.maxRedeemablePoints || 0);
                                    } else if (!checked) {
                                        setRedeemPoints(0);
                                    }
                                }}
                                className="w-5 h-5 accent-brand-600"
                            />
                        </div>
                        <p className="text-xs text-gray-500">
                            {S.checkout.availableLabel(loyaltyQuote.availableBalance || 0, loyaltyQuote.maxRedeemablePoints || 0)}
                        </p>
                        {usePoints && (loyaltyQuote.maxRedeemablePoints || 0) > 0 && (
                            <div className="space-y-2">
                                <input
                                    type="range"
                                    min={0}
                                    max={loyaltyQuote.maxRedeemablePoints}
                                    value={Math.min(redeemPoints, loyaltyQuote.maxRedeemablePoints)}
                                    onChange={(e) => setRedeemPoints(Number(e.target.value))}
                                    className="w-full accent-brand-600"
                                />
                                <div className="flex items-center justify-between gap-2">
                                    <input
                                        type="number"
                                        min={0}
                                        max={loyaltyQuote.maxRedeemablePoints}
                                        value={redeemPoints}
                                        onChange={(e) =>
                                            setRedeemPoints(
                                                Math.max(0, Math.min(loyaltyQuote.maxRedeemablePoints, Number(e.target.value) || 0))
                                            )
                                        }
                                        className="w-28 border rounded-lg px-2.5 py-1.5 text-sm font-bold"
                                    />
                                    {appliedLoyaltyDiscount > 0 && (
                                        <span className="text-xs font-bold text-green-600">
                                            {S.checkout.discountApplied(redeemPoints, appliedLoyaltyDiscount)}
                                        </span>
                                    )}
                                </div>
                            </div>
                        )}
                        {quoteError && <p className="text-xs font-semibold text-red-600">{quoteError}</p>}
                        {loyaltyQuote.earnPreview?.totalPoints > 0 && (
                            <p className="text-xs font-semibold text-amber-800 bg-amber-50 px-3 py-2 rounded-xl">
                                {S.checkout.earnPreview(loyaltyQuote.earnPreview.totalPoints)}
                            </p>
                        )}
                    </div>
                )}

                {/* Store Wallet Payment Control */}
                {isAuthenticated && !tableNumber && walletInfo?.enabled && (
                    <div className="bg-white p-4 rounded-2xl shadow-sm border border-emerald-100 space-y-2.5">
                        <div className="flex items-center justify-between">
                            <div className="flex items-center gap-2">
                                <Wallet size={18} className="text-emerald-600" />
                                <span className="font-bold text-gray-900 text-sm">{S.wallet.payWithWalletToggle}</span>
                            </div>
                            <div className="flex items-center gap-2">
                                <button
                                    type="button"
                                    onClick={() => navigate('/wallet')}
                                    className="text-xs font-bold text-emerald-700 underline"
                                >
                                    {S.wallet.topupLink}
                                </button>
                                <input
                                    type="checkbox"
                                    checked={useWallet}
                                    disabled={maxWalletUsableINR <= 0 || walletInfo?.wallet?.status === 'FROZEN'}
                                    onChange={(e) => {
                                        const checked = e.target.checked;
                                        setUseWallet(checked);
                                        setWalletAmountInput(checked ? String(maxWalletUsableINR) : '');
                                    }}
                                    className="w-5 h-5 accent-emerald-600"
                                />
                            </div>
                        </div>
                        <p className="text-xs text-gray-500">
                            {S.wallet.walletBalanceHint(availableWalletINR)}
                            {walletInfo?.wallet?.status === 'FROZEN' ? ' · Wallet Frozen' : ''}
                        </p>
                        {useWallet && maxWalletUsableINR > 0 && (
                            <div className="flex items-center gap-2">
                                <input
                                    type="number"
                                    min={0}
                                    max={maxWalletUsableINR}
                                    step="0.01"
                                    value={walletAmountInput}
                                    onChange={(e) => setWalletAmountInput(e.target.value)}
                                    className="w-32 border rounded-lg px-2.5 py-1.5 text-sm font-bold"
                                />
                                <button
                                    type="button"
                                    onClick={() => setWalletAmountInput(String(maxWalletUsableINR))}
                                    className="text-xs font-bold px-2.5 py-1 rounded-lg bg-emerald-50 text-emerald-700 border border-emerald-200"
                                >
                                    Max {fmt(maxWalletUsableINR)}
                                </button>
                            </div>
                        )}
                        {hasRazorpayMinViolation && (
                            <p className="text-xs font-semibold text-red-600">{S.wallet.minRazorpayHint}</p>
                        )}
                    </div>
                )}

                {!consentRecorded && isAuthenticated && (
                    <div className="bg-amber-50/70 border border-amber-200 rounded-2xl p-4 space-y-2 text-xs">
                        <div className="font-bold text-amber-950">{S.messaging.en.loginOptInHeader}</div>
                        <label className="flex items-start gap-2 cursor-pointer text-gray-700">
                            <input
                                type="checkbox"
                                checked={checkoutWaLoyalty}
                                onChange={(e) => setCheckoutWaLoyalty(e.target.checked)}
                                className="mt-0.5 accent-orange-500"
                            />
                            <span>{S.messaging.en.whatsappLoyaltyLabel}</span>
                        </label>
                        <label className="flex items-start gap-2 cursor-pointer text-gray-700">
                            <input
                                type="checkbox"
                                checked={checkoutWaMarketing}
                                onChange={(e) => setCheckoutWaMarketing(e.target.checked)}
                                className="mt-0.5 accent-orange-500"
                            />
                            <span>{S.messaging.en.whatsappMarketingLabel}</span>
                        </label>
                        <p className="text-[10px] text-amber-900/70">{S.messaging.en.defaultNotice}</p>
                    </div>
                )}

                {checkoutError && (
                    <div className="bg-red-50 border border-red-100 text-red-600 p-3 rounded-xl text-sm font-semibold flex items-center gap-2 shadow-sm animate-pulse">
                        <span className="text-xl">⚠️</span>
                        <span>{checkoutError}</span>
                    </div>
                )}
            </main>

            <div className="p-4 space-y-3">
                {(!isAuthenticated && !otpStep) ? (
                     <button
                        onClick={handleSendOtp}
                        className="w-full bg-gray-200 text-gray-500 font-bold py-4 rounded-2xl shadow-sm opacity-70 cursor-not-allowed"
                     >
                        Verify details to order
                     </button>
                ) : tableNumber ? (
                    <button
                        disabled={isProcessing}
                        onClick={() => handlePlaceOrder(false)}
                        className="w-full bg-brand-600 text-white font-bold py-4 rounded-2xl shadow-lg hover:bg-brand-700 disabled:opacity-50"
                    >
                        {isProcessing ? 'Processing...' : `Send to Kitchen`}
                    </button>
                ) : (
                    <>
                        <button
                            disabled={isProcessing || hasRazorpayMinViolation}
                            onClick={() => handlePlaceOrder(true)}
                            className={`w-full ${isFullWalletCheckout ? 'bg-emerald-600 hover:bg-emerald-700' : 'bg-blue-600 hover:bg-blue-700'} text-white font-bold py-4 rounded-2xl shadow-lg disabled:opacity-50`}
                        >
                            {isProcessing
                                ? 'Processing...'
                                : isFullWalletCheckout
                                  ? S.wallet.payFullWalletBtn(requestedWalletINR)
                                  : useWallet && requestedWalletINR > 0
                                    ? S.wallet.paySplitBtn(requestedWalletINR, remainingAfterWalletINR)
                                    : `Pay ${fmt(netPayableOnline)} Securely`}
                        </button>
                        <button
                            disabled={isProcessing}
                            onClick={() => handlePlaceOrder(false)}
                            className="w-full border-2 border-brand-200 text-brand-700 font-bold py-3.5 rounded-2xl hover:bg-brand-50 disabled:opacity-50"
                        >
                            Pay at Counter
                        </button>
                    </>
                )}
            </div>
        </div>
    );
};
