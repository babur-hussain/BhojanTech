import React, { Suspense, lazy, useState, useEffect, useCallback, useMemo } from 'react';
import { useParams, useNavigate, useLocation } from 'react-router-dom';
import {
  GSTSlabBreakup, InvoiceLineItem, PaymentMode, PaymentSplit, Permission,
} from '@restaurant/types';
import {
  ArrowLeft, Printer, MessageSquare, CheckCircle,
  CreditCard, Smartphone, Banknote, Split,
  Tag, AlertTriangle, UserPlus, Search, Loader2, ShoppingCart, Plus, Minus, X, Camera, ScanLine, Wallet
} from 'lucide-react';
import { useLoyaltyBilling } from '../components/loyalty/useLoyaltyBilling';
import { LoyaltyPanel } from '../components/loyalty/LoyaltyPanel';
import { CustomerSuggestions } from '../components/insights/CustomerSuggestions';
import {
  ConsentCapture,
  ConsentSelection,
  DEFAULT_CONSENT_SELECTION,
} from '../components/consent/ConsentCapture';
import { useCouponBilling } from '../components/coupons/useCouponBilling';
import { CouponPanel } from '../components/coupons/CouponPanel';
import { useRewardBilling } from '../components/rewards/useRewardBilling';
import { VoucherPanel } from '../components/rewards/VoucherPanel';
import { StampProgress } from '../components/rewards/StampProgress';
import { useWalletBilling } from '../components/wallet/useWalletBilling';
import { WalletPanel } from '../components/wallet/WalletPanel';
import { WalletTopupDialog } from '../components/wallet/WalletTopupDialog';
import { useAuth } from '../context/AuthContext';
import { useCurrency } from '../context/CurrencyContext';
import InvoicePrint from '../components/Billing/InvoicePrint';
import { api } from '../utils/api';
import PageLoader from '../components/PageLoader';
import { printReceipt, toWordsEN, type ReceiptData } from '../utils/thermalPrint';
import { useBarcodeScanner } from '../hooks/useBarcodeScanner';
const CameraScanner = lazy(() => import('../components/CameraScanner'));
import { toast } from '../utils/feedback';

interface BillPreview {
  order: any;
  lineItems: InvoiceLineItem[];
  subtotalINR: number;
  gstBreakup: GSTSlabBreakup[];
  totalGSTINR: number;
  grandTotalINR: number;
  roundOff: number;
}

// --- Helpers ---
const formatDateToDisplay = (dateString?: string | Date) => {
  if (!dateString) return '';
  const d = new Date(dateString);
  if (isNaN(d.getTime())) return '';
  // Use UTC to prevent timezone shifts changing the date
  return `${d.getUTCDate().toString().padStart(2, '0')}/${(d.getUTCMonth()+1).toString().padStart(2, '0')}/${d.getUTCFullYear()}`;
};

export default function BillingScreen() {
  const { orderId } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const receiptRef = React.useRef<HTMLDivElement>(null);

  const [preview, setPreview] = useState<BillPreview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [paymentMode, setMode] = useState<PaymentMode>('CASH');
  const [cashReceived, setCash] = useState('');
  const [upiRef, setUpiRef] = useState('');
  const [splits, setSplits] = useState<PaymentSplit[]>([]);
  const [discountType, setDcType] = useState<'FLAT' | 'PERCENT'>('PERCENT');
  const [discountVal, setDcVal] = useState('');
  const [approver, setApprover] = useState('');
  const [showDiscount, setShowDc] = useState(false);
  const [showPrint, setShowPrint] = useState(false);
  const [paid, setPaid] = useState(false);
  const [paying, setPaying] = useState(false);
  const [generatingBill, setGeneratingBill] = useState(false);
  const [sendWhatsApp, setSendWhatsApp] = useState(true);
  const [invoiceData, setInvoiceData] = useState<any>(null);
  const [restaurant, setRestaurant] = useState<any>(null);

  const { user } = useAuth();
  const {
    currencyCode,
    currencySymbol,
    decimals,
    locale,
    timezone,
    taxConfig,
    formatMoney,
    computeTaxPreview,
  } = useCurrency();
  const canWalletTopup = Boolean(
    user?.role === 'OWNER' ||
      user?.role === 'SUPER_OWNER' ||
      user?.role === 'BRANCH_MANAGER' ||
      user?.role === 'MANAGER' ||
      user?.permissions?.includes(Permission.WALLET_TOPUP) ||
      user?.permissions?.includes(Permission.WALLET_MANAGE)
  );
  const [showWalletTopup, setShowWalletTopup] = useState(false);

  const [customerPhone, setCustomerPhone] = useState('');
  const [customerName, setCustomerName] = useState('');
  const [customerDob, setCustomerDob] = useState('');
  const [posConsent, setPosConsent] = useState<ConsentSelection>({ ...DEFAULT_CONSENT_SELECTION });
  const {
    customer,
    setCustomer,
    custLoading: customerLoading,
    isLoyaltyEnabled,
    pointValue,
    tierDiscountPct,
    maxRedeemablePoints,
    earnPreview: loyaltyEarnPreview,
    expiringSoon,
    redeemPoints,
    setRedeemPoints,
    referralCode,
    setReferralCode,
    loyaltyError,
    lastLookupData,
    suggestions: nboSuggestions,
    redemptionOtpThresholdPoints,
    pointsOtpToken,
    setPointsOtpToken,
    lookupCustomer,
    handleLoyaltyApiError,
    computePointsDiscount,
  } = useLoyaltyBilling();
  const {
    couponCodeInput,
    setCouponCodeInput,
    appliedCoupon,
    setAppliedCoupon,
    removeAutoCoupon,
    setRemoveAutoCoupon,
    suggestions: couponSuggestions,
    couponError,
    validatingCoupon,
    pipeline: couponPipeline,
    setPipeline: setCouponPipeline,
    fetchEligibleCoupons,
    applyCouponCode,
    clearAppliedCoupon,
  } = useCouponBilling();

  const {
    voucherCodeInput,
    setVoucherCodeInput,
    appliedVoucher,
    setAppliedVoucher,
    activeVouchers,
    claimableRewards,
    stampsPreview,
    setStampsPreview,
    voucherError,
    suggestedAddition,
    validatingVoucher,
    claimingRewardId,
    voucherPipeline,
    hydrateFromCustomerLookup,
    applyVoucherCode,
    claimRewardAtPos,
    clearAppliedVoucher,
  } = useRewardBilling();

  const {
    walletSummary,
    useWallet,
    walletAmountINR,
    effectiveWalletAmount,
    setWalletAmountINR,
    toggleUseWallet,
    syncFromWalletPayload,
    resetWalletBilling,
    needsOtp,
    otpRequested,
    otpInput,
    setOtpInput,
    walletOtpToken,
    otpCountdownSec,
    otpLoading,
    requestSpendOtp,
    verifySpendOtp,
    walletError,
    setWalletError,
    topupPlans,
    loadTopupPlans,
  } = useWalletBilling();

  // Live search suggestions
  const [suggestions, setSuggestions] = useState<any[]>([]);
  const [suggLoading, setSuggLoading] = useState(false);
  const [showSugg, setShowSugg] = useState(false);
  const [suggSelectedIndex, setSuggSelectedIndex] = useState(0);
  const [activeInput, setActiveInput] = useState<'phone' | 'name' | null>(null);
  const suggRef = React.useRef<HTMLDivElement>(null);
  const justSelectedRef = React.useRef(false);

  // Additional Items (Menu + Retail) added during checkout
  const [catalogItems, setCatalogItems] = useState<any[]>([]);
  const [additionalCart, setAdditionalCart] = useState<{ catalogId: string; name: string; priceINR: number; gstSlab: number; unit?: string; quantity: number; isMenu?: boolean; isRetail?: boolean; menuItemId?: string; retailItemId?: string; variantName?: string }[]>([]);
  const [showAdditional, setShowAdditional] = useState(false);
  const [additionalSearch, setAdditionalSearch] = useState('');
  const [showCamera, setShowCamera] = useState(false);
  const [scanFeedback, setScanFeedback] = useState<{ text: string; ok: boolean } | null>(null);

  // Custom Items
  const [showCustomItemForm, setShowCustomItemForm] = useState(false);
  const [customItemName, setCustomItemName] = useState('');
  const [customItemPrice, setCustomItemPrice] = useState('');
  const [customItemGst, setCustomItemGst] = useState('0');

  // Fetch bill preview from backend
  useEffect(() => {
    if (!orderId) return;
    (async () => {
      try {
        setLoading(true);
        const [prevRes, restRes] = await Promise.all([
          api.get(`/billing/preview/${orderId}`),
          api.get('/restaurant/print-info'),
        ]);
        setPreview(prevRes.data);
        setRestaurant(restRes.data);
        if (prevRes.data.appliedCoupon) {
          setAppliedCoupon(prevRes.data.appliedCoupon);
          setCouponCodeInput(prevRes.data.appliedCoupon.code || '');
        }
        if (prevRes.data.appliedVoucher) {
          setAppliedVoucher(prevRes.data.appliedVoucher);
          setVoucherCodeInput(prevRes.data.appliedVoucher.code || '');
        }
        if (Array.isArray(prevRes.data.stampsPreview)) {
          setStampsPreview(prevRes.data.stampsPreview);
        }
        if (prevRes.data.pipeline) {
          setCouponPipeline(prevRes.data.pipeline);
        }

        if (prevRes.data.order) {
          if (prevRes.data.order.customerPhone) {
            setCustomerPhone(prevRes.data.order.customerPhone);
          }
          if (prevRes.data.order.customerName) {
            setCustomerName(prevRes.data.order.customerName);
          }
        }

        // Load full catalog (menu + retail)
        try {
          const [menuRes, retailRes] = await Promise.all([
            api.get('/menu/items'),
            api.get('/retail-items')
          ]);
          
          const combined: any[] = [];
          menuRes.data.filter((i: any) => i.isAvailable).forEach((item: any) => {
            item.variants.forEach((v: any, vIdx: number) => {
              combined.push({
                catalogId: `menu-${item._id}-${vIdx}`,
                isMenu: true,
                menuItemId: item._id,
                name: v.name !== 'Regular' ? `${item.name} (${v.name})` : item.name,
                variantName: v.name !== 'Regular' ? v.name : undefined,
                priceINR: v.specialPriceINR || v.priceINR,
                gstSlab: item.gstSlab ?? 0,
                barcode: item.barcode // just in case some menu items have barcodes
              });
            });
          });
          retailRes.data.filter((i: any) => i.isActive).forEach((r: any) => {
            combined.push({
              ...r,
              catalogId: `retail-${r._id}`,
              isRetail: true,
              retailItemId: r._id,
              name: r.name,
              priceINR: r.priceINR,
              gstSlab: r.gstSlab ?? 0,
            });
          });
          setCatalogItems(combined);
        } catch {
          // Optional add-on catalog load failure is non-fatal
        }
      } catch (e: any) {
        setError(e?.response?.data?.error || 'Failed to load bill');
      } finally {
        setLoading(false);
      }
    })();
  }, [orderId]);

  // Customer CRM lookup (exact phone → full CRM details)
  const handleCustomerSearch = async (phone: string) => {
    const subtotalHint = (preview?.subtotalINR || 0) + additionalCart.reduce((s, c) => s + c.priceINR * c.quantity, 0);
    const found = await lookupCustomer(phone, subtotalHint);
    if (found) {
      setCustomerName(found.name);
      if (found.dob) {
        setCustomerDob(formatDateToDisplay(found.dob));
      }
    }
  };

  // Live suggestions search (partial phone or name)
  const searchSuggestions = useCallback(async (query: string) => {
    if (!query || query.length < 2) { setSuggestions([]); setShowSugg(false); setSuggSelectedIndex(0); return; }
    try {
      setSuggLoading(true);
      const res = await api.get(`/customers?q=${encodeURIComponent(query)}&limit=6`);
      setSuggestions(res.data?.customers || res.data || []);
      setSuggSelectedIndex(0);
      setShowSugg(true);
    } catch {
      setSuggestions([]);
      setSuggSelectedIndex(0);
    } finally {
      setSuggLoading(false);
    }
  }, []);

  // Debounced suggestions for phone
  useEffect(() => {
    if (customer || justSelectedRef.current) return;
    const t = setTimeout(() => searchSuggestions(customerPhone), 300);
    return () => clearTimeout(t);
  }, [customerPhone, customer, searchSuggestions]);

  // Debounced suggestions for name
  useEffect(() => {
    if (customer || justSelectedRef.current) return;
    const t = setTimeout(() => searchSuggestions(customerName), 300);
    return () => clearTimeout(t);
  }, [customerName, customer, searchSuggestions]);

  // Full CRM lookup when phone hits 10 digits
  useEffect(() => {
    const timer = setTimeout(() => {
      handleCustomerSearch(customerPhone);
    }, 400);
    return () => clearTimeout(timer);
  }, [customerPhone]);

  // Close suggestions on outside click
  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (suggRef.current && !suggRef.current.contains(e.target as Node)) {
        setShowSugg(false);
      }
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, []);

  // Select a suggestion → autofill both fields + trigger CRM lookup
  const selectSuggestion = (s: any) => {
    justSelectedRef.current = true;
    setCustomerPhone(s.phone || '');
    setCustomerName(s.name || '');
    if (s.dob) {
      setCustomerDob(formatDateToDisplay(s.dob));
    } else {
      setCustomerDob('');
    }
    setShowSugg(false);
    setSuggestions([]);
    // Trigger full CRM lookup
    handleCustomerSearch(s.phone);
    // Allow debounced search again after 500ms (longer than debounce timeout)
    setTimeout(() => { justSelectedRef.current = false; }, 500);
  };

  // ── Additional cart helpers ── MUST be before any early returns (Rules of Hooks) ──
  const addAdditionalItem = useCallback((item: any) => {
    setAdditionalCart(cart => {
      const ex = cart.find(c => c.catalogId === item.catalogId);
      if (ex) return cart.map(c => c.catalogId === item.catalogId ? { ...c, quantity: c.quantity + 1 } : c);
      return [...cart, { 
        catalogId: item.catalogId, 
        name: item.name, 
        priceINR: item.priceINR, 
        gstSlab: item.gstSlab, 
        unit: item.unit, 
        quantity: 1,
        isMenu: item.isMenu,
        isRetail: item.isRetail,
        menuItemId: item.menuItemId,
        retailItemId: item.retailItemId,
        variantName: item.variantName
      }];
    });
  }, []);

  const handleBarcodeScan = useCallback((barcode: string) => {
    const item = catalogItems.find(i => i.barcode === barcode);
    if (item) {
      addAdditionalItem(item);
      setScanFeedback({ text: `Scanned: ${item.name}`, ok: true });
      setShowAdditional(true);
    } else {
      setScanFeedback({ text: `Barcode ${barcode} not found`, ok: false });
    }
    setTimeout(() => setScanFeedback(null), 3000);
  }, [catalogItems, addAdditionalItem]);

  // ── Hardware barcode scanner (MUST be before early returns) ──
  useBarcodeScanner(handleBarcodeScan);

  const handleAddCustomItem = () => {
    if (!customItemName.trim() || !customItemPrice || isNaN(+customItemPrice)) return;
    const item = {
      catalogId: `custom-${Date.now()}`,
      name: customItemName.trim(),
      priceINR: +customItemPrice,
      gstSlab: +customItemGst,
      quantity: 1,
      isMenu: true,
      menuItemId: undefined,
    };
    setAdditionalCart(cart => [...cart, item]);
    setCustomItemName('');
    setCustomItemPrice('');
    setShowCustomItemForm(false);
  };

  // ── Merge additional items into a combined preview for InvoicePrint and Proforma Bill
  const combinedLineItems = useMemo(() => {
    if (!preview) return [];
    
    // Original items
    const baseItems = preview.lineItems.map((li: any) => ({
      name: li.name,
      variantName: li.variantName,
      hindiName: li.hindiName,
      quantity: li.quantity,
      unitPrice: li.unitPrice,
      gstSlab: li.gstSlab as 0 | 5 | 12 | 18,
      lineTotal: li.lineTotal,
      hsnCode: li.hsnCode,
    }));
    
    // Added items
    const addedItems = additionalCart.map(c => ({
      name: c.name,
      variantName: c.variantName,
      quantity: c.quantity,
      unitPrice: c.priceINR,
      gstSlab: c.gstSlab as 0 | 5 | 12 | 18,
      lineTotal: +(c.priceINR * c.quantity).toFixed(2),
      hsnCode: '',
    }));
    
    return [...baseItems, ...addedItems];
  }, [preview, additionalCart]);

  const additionalSubtotal = additionalCart.reduce((s, c) => s + c.priceINR * c.quantity, 0);
  const combinedSubtotal = (preview?.subtotalINR || 0) + additionalSubtotal;

  useEffect(() => {
    if (lastLookupData) {
      hydrateFromCustomerLookup(lastLookupData);
    }
  }, [lastLookupData, hydrateFromCustomerLookup]);

  useEffect(() => {
    if (!orderId || !preview) return;
    fetchEligibleCoupons({
      orderId,
      customerPhone: customerPhone || undefined,
      subtotalINR: combinedSubtotal,
    });
  }, [orderId, customerPhone, combinedSubtotal]);
  
  // Discount computation — now includes coupon + tier + points + manual discount cleanly
  const pointsDiscount = computePointsDiscount(preview ? (preview.subtotalINR + additionalSubtotal) : 0);
  const manualDiscountFlat = (() => {
    if (!preview || !discountVal) return 0;
    return discountType === 'FLAT'
      ? Math.min(+discountVal, combinedSubtotal)
      : +(combinedSubtotal * Math.min(+discountVal, 100) / 100).toFixed(2);
  })();
  const couponDiscountFlat = appliedVoucher ? 0 : (couponPipeline?.couponDiscountINR ?? appliedCoupon?.discountINR ?? 0);
  const voucherDiscountFlat = appliedVoucher ? (voucherPipeline?.voucherDiscountINR ?? appliedVoucher.discountINR ?? 0) : 0;
  const tierDiscountFlat = voucherPipeline?.tierDiscountINR ?? couponPipeline?.tierDiscountINR ?? 0;
  const discountFlat = Math.min(
    combinedSubtotal,
    +(couponDiscountFlat + voucherDiscountFlat + tierDiscountFlat + pointsDiscount + manualDiscountFlat).toFixed(2)
  );

  const billTaxPreview = useMemo(
    () =>
      computeTaxPreview(
        combinedLineItems.map((i) => ({
          unitPrice: i.unitPrice,
          quantity: i.quantity,
          taxRate: i.gstSlab ?? taxConfig.defaultRate,
        })),
        discountFlat
      ),
    [combinedLineItems, discountFlat, computeTaxPreview, taxConfig.defaultRate]
  );

  const combinedGstBreakup = useMemo(() => {
    return billTaxPreview.taxBreakup.map((tb) => {
      const comps = tb.components || [];
      const cgstComp = comps.find((c) => c.name.toLowerCase().includes('cgst'));
      const sgstComp = comps.find((c) => c.name.toLowerCase().includes('sgst'));
      const half = +(tb.taxAmount / 2).toFixed(decimals);
      return {
        slab: tb.rate,
        taxableAmount: tb.taxableAmount,
        cgst: cgstComp ? cgstComp.amount : half,
        sgst: sgstComp ? sgstComp.amount : +(tb.taxAmount - half).toFixed(decimals),
        total: tb.total,
      };
    });
  }, [billTaxPreview.taxBreakup, decimals]);

  const combinedTotalGST = billTaxPreview.totalTax;

  // Manual discount >10% approval excludes coupon, tier, and loyalty points discounts
  const needsApproval = preview
    ? discountType === 'PERCENT'
      ? +discountVal > 10
      : combinedSubtotal > 0 && manualDiscountFlat / combinedSubtotal > 0.10
    : false;
  const finalTotal = preview ? billTaxPreview.grandTotal : 0;
  const roundOff = billTaxPreview.roundOff;
  const walletAppliedINR = useWallet ? Math.min(effectiveWalletAmount, finalTotal) : 0;
  const remainingAfterWallet = Math.max(0, +(finalTotal - walletAppliedINR).toFixed(decimals));

  useEffect(() => {
    const srcWallet = lastLookupData?.wallet ?? (preview as any)?.wallet ?? null;
    syncFromWalletPayload(srcWallet, finalTotal);
  }, [lastLookupData?.wallet, (preview as any)?.wallet, finalTotal, syncFromWalletPayload]);

  if (loading) {
    return <PageLoader message="Loading bill…" />;
  }
  if (error || !preview) {
    return (
      <div className="flex flex-col items-center justify-center h-96 gap-4">
        <AlertTriangle size={48} className="text-red-400" />
        <p className="text-red-600 font-semibold">{error || 'Order not found'}</p>
        <button onClick={() => navigate(-1)} className="text-sm text-gray-500 underline">Go Back</button>
      </div>
    );
  }

  // Split helpers
  const addSplit = () => setSplits(s => [...s, { mode: 'CASH', amountINR: 0 }]);
  const updateSplit = (i: number, field: keyof PaymentSplit, val: any) =>
    setSplits(s => s.map((sp, idx) => idx === i ? { ...sp, [field]: val } : sp));
  const removeSplit = (i: number) => setSplits(s => s.filter((_, idx) => idx !== i));
  const splitsTotal = splits.reduce((s, sp) => s + (+sp.amountINR || 0), 0);

  // Generate Proforma Bill
  const handleGenerateBill = async () => {
    try {
      setGeneratingBill(true);
      
      const generatePayload: any = {};
      if (customerPhone) {
        generatePayload.customerPhone = customerPhone;
        generatePayload.customerName = customerName;
        if (customerDob) {
          const parts = customerDob.split('/');
          if (parts.length === 3 && parts[2].length === 4) {
            generatePayload.customerDob = `${parts[2]}-${parts[1]}-${parts[0]}`;
          }
        } else if (customerDob === '') {
          generatePayload.customerDob = null;
        }
      }
      
      await api.post(`/billing/generate/${orderId}`, generatePayload);
      
      const now = new Date();
      const printerName = restaurant?.printerName || localStorage.getItem('qz_receipt_printer') || '';
      const receiptData: ReceiptData = {
        restaurantName: restaurant?.name || '',
        address: restaurant?.address || '',
        contactNumber: restaurant?.contactNumber || '',
        gstin: taxConfig.registrationNumber || restaurant?.gstin || '',
        fssai: taxConfig.secondaryRegNumber || restaurant?.fssaiNumber || '',
        upiId: restaurant?.upiId || '',
        invoiceNumber: 'PROFORMA',
        tableNumber: preview?.order.tableNumber || 'Takeaway',
        waiterName: preview?.order.waiterName || 'Staff',
        paymentMode: paymentMode,
        date: now.toLocaleDateString(locale, { timeZone: timezone, day: '2-digit', month: 'short', year: 'numeric' }),
        time: now.toLocaleTimeString(locale, { timeZone: timezone, hour: '2-digit', minute: '2-digit' }),
        items: combinedLineItems.map((li: any) => ({
          name: li.name,
          variantName: li.variantName,
          quantity: li.quantity,
          unitPrice: li.unitPrice,
          lineTotal: li.lineTotal,
          gstSlab: li.gstSlab,
        })),
        subtotal: combinedSubtotal,
        discountFlat: discountFlat,
        roundOff: roundOff,
        grandTotal: finalTotal,
        gstBreakup: combinedGstBreakup,
        taxBreakup: billTaxPreview.taxBreakup,
        totalGST: combinedTotalGST,
        serviceCharge: billTaxPreview.serviceCharge,
        serviceChargeLabel: taxConfig.serviceChargeLabel,
        currencyCode,
        decimals,
        taxLabel: taxConfig.taxLabel,
        taxIdLabel: taxConfig.taxIdLabel,
        taxMode: taxConfig.mode,
        amountInWords: toWordsEN(finalTotal, currencyCode),
      };
      
      if (preview && preview.order) {
        setPreview({ ...preview, order: { ...preview.order, status: 'BILLED' } });
      }

      await printReceipt({
        receiptData,
        receiptContainerRef: receiptRef.current,
        printerName,
      });

      toast.success('Bill generated and table locked!');
    } catch (e: any) {
      toast.error(e?.response?.data?.error || 'Failed to generate bill');
    } finally {
      setGeneratingBill(false);
    }
  };

  // Pay — live API call
  const handlePay = async () => {
    try {
      if (walletAppliedINR > 0 && needsOtp && !walletOtpToken) {
        toast.error('Please verify customer wallet OTP before completing payment');
        return;
      }
      if (paymentMode === 'SPLIT' && splitsTotal !== remainingAfterWallet) {
        toast.warning(`Split total ${formatMoney(splitsTotal)} must match remaining total ${formatMoney(remainingAfterWallet)}`);
        return;
      }
      setPaying(true);
      const effectiveMode: PaymentMode =
        walletAppliedINR >= finalTotal && finalTotal > 0
          ? 'WALLET'
          : walletAppliedINR > 0
            ? 'SPLIT'
            : paymentMode;
      const effectivePayments: PaymentSplit[] =
        effectiveMode === 'WALLET'
          ? [{ mode: 'WALLET', amountINR: finalTotal }]
          : walletAppliedINR > 0
            ? [
                { mode: 'WALLET', amountINR: walletAppliedINR },
                ...(paymentMode === 'SPLIT'
                  ? splits.filter((s) => s.mode !== 'WALLET')
                  : [{ mode: paymentMode, amountINR: remainingAfterWallet }]),
              ]
            : paymentMode === 'SPLIT'
              ? splits
              : [{ mode: paymentMode, amountINR: finalTotal }];

      const body: any = {
        orderId,
        paymentMode: effectiveMode,
        amountPaidINR: finalTotal,
        payments: effectivePayments,
        ...(walletAppliedINR > 0 ? { walletAmountINR: walletAppliedINR } : {}),
        ...(walletAppliedINR > 0 && walletOtpToken ? { walletOtpToken } : {}),
        retailItems: additionalCart.filter(c => c.isRetail).map(c => ({ _id: c.retailItemId, quantity: c.quantity })),
        additionalMenuItems: additionalCart.filter(c => c.isMenu).map(c => ({
          menuItemId: c.menuItemId,
          name: c.name,
          variantName: c.variantName,
          quantity: c.quantity,
          priceAtOrderTime: c.priceINR,
          gstSlab: c.gstSlab
        })),
      };
      if (manualDiscountFlat > 0 && discountVal) {
        body.discount = { type: discountType, value: +discountVal, approvedBy: approver || undefined };
      }
      if (appliedVoucher?.code) {
        body.voucherCode = appliedVoucher.code;
        body.removeAutoCoupon = true;
      } else if (appliedCoupon?.code) {
        body.couponCode = appliedCoupon.code;
      } else if (removeAutoCoupon) {
        body.removeAutoCoupon = true;
      }
      if (customerPhone) {
        body.customerPhone = customerPhone;
        body.customerName = customerName;
        if (customerDob) {
          const parts = customerDob.split('/');
          if (parts.length === 3 && parts[2].length === 4) {
            body.customerDob = `${parts[2]}-${parts[1]}-${parts[0]}`;
          }
        } else if (customerDob === '') {
          body.customerDob = null;
        }
      }
      if (redeemPoints && +redeemPoints > 0) body.redeemPoints = +redeemPoints;
      if (pointsOtpToken) body.pointsOtpToken = pointsOtpToken;
      if (!customer && referralCode.trim()) body.referralCode = referralCode.trim().toUpperCase();
      if (!customer && customerPhone.length === 10 && (posConsent.whatsappMarketing || posConsent.whatsappLoyaltyUpdates)) {
        body.consent = posConsent;
      }
      if (sendWhatsApp && customerPhone) body.whatsappNumber = customerPhone;

      const res = await api.post('/billing/pay', body);
      const invoiceId = res.data?.invoice?._id;
      if (!invoiceId) throw new Error('No invoice ID in response');
      toast.success('Payment settled and invoice generated!');
      navigate(`/invoice/${invoiceId}`, { replace: true });
    } catch (e: any) {
      const loyaltyMsg = handleLoyaltyApiError(e);
      const errMsg = loyaltyMsg || e?.response?.data?.error || e?.message || 'Payment failed';
      toast.error(errMsg);
    } finally {
      setPaying(false);
    }
  };


  return (
    <div className="min-h-[100dvh] bg-gray-50 flex flex-col">
      {/* Header */}
      <div className="bg-maroon text-white px-3 sm:px-6 py-3 sm:py-4 flex items-center gap-2.5 sm:gap-4 shadow shrink-0">
        <button onClick={() => navigate(-1)} className="hover:bg-white hover:bg-opacity-20 p-1.5 rounded shrink-0" aria-label="Go back"><ArrowLeft size={20} /></button>
        <div className="flex-1 min-w-0 flex items-center gap-2 flex-wrap">
          <h1 className="text-base sm:text-xl font-bold truncate">Bill — Table {preview.order.tableNumber}</h1>
          {preview.order.billRequested && (
            <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-rose-500 text-white">
              Bill Requested
            </span>
          )}
          {typeof preview.order.guestCount === 'number' && preview.order.guestCount > 0 && (
            <span className="text-xs bg-white/15 px-2 py-0.5 rounded-full">
              {preview.order.guestCount} guest{preview.order.guestCount !== 1 ? 's' : ''}
            </span>
          )}
        </div>
        <span className="text-xs sm:text-sm bg-white bg-opacity-20 px-2.5 sm:px-3 py-1 rounded truncate max-w-[110px] sm:max-w-none">{preview.order.waiterName}</span>
      </div>

      <div className="flex-1 flex flex-col lg:flex-row lg:h-[calc(100dvh-64px)] lg:overflow-hidden">
        {/* Left: Order & GST */}
        <div className="flex-1 space-y-4 overflow-y-auto p-4">
          {/* Customer Section - Beautiful Live Search */}
          <div className="bg-white rounded-xl shadow-sm border border-gray-100">
            <div className="px-5 py-4 border-b border-gray-100 flex items-center gap-3">
              <div className="w-8 h-8 rounded-full bg-maroon bg-opacity-10 flex items-center justify-center">
                <UserPlus size={16} className="text-maroon" />
              </div>
              <div>
                <h3 className="font-bold text-gray-800 text-sm">Customer Details</h3>
                <p className="text-xs text-gray-400">Auto-fill via CRM or enter manually</p>
              </div>
            </div>

            <div className="p-5 relative" ref={suggRef}>
              {/* Phone + Name + DOB Row */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3 mb-4">
                {/* Phone Input with live dropdown */}
                <div className="relative">
                  <label className="block text-xs font-semibold text-gray-500 mb-1.5 uppercase tracking-wide">Mobile Number</label>
                  <div className="relative">
                    <input
                      type="tel" maxLength={18}
                      placeholder="e.g. +14155550192 or 9876543210"
                      value={customerPhone}
                      onFocus={() => setActiveInput('phone')}
                      onKeyDown={(e) => {
                        if (!showSugg || suggestions.length === 0) return;
                        if (e.key === 'ArrowDown') {
                          e.preventDefault();
                          setSuggSelectedIndex(prev => Math.min(prev + 1, suggestions.length - 1));
                        } else if (e.key === 'ArrowUp') {
                          e.preventDefault();
                          setSuggSelectedIndex(prev => Math.max(prev - 1, 0));
                        } else if (e.key === 'Enter') {
                          e.preventDefault();
                          selectSuggestion(suggestions[suggSelectedIndex]);
                        }
                      }}
                      onChange={e => { setCustomerPhone(e.target.value.replace(/[^\d+]/g, '')); setCustomer(null); }}
                      className="w-full px-3 pr-10 py-2.5 border border-gray-200 rounded-lg text-sm focus:ring-2 focus:ring-maroon focus:border-transparent transition-all"
                    />
                    {(customerLoading || (suggLoading && activeInput === 'phone')) && (
                      <Loader2 size={14} className="absolute right-3 top-1/2 -translate-y-1/2 animate-spin text-maroon" />
                    )}
                    {!customerLoading && customerPhone.length === 10 && (
                      <div className={`absolute right-3 top-1/2 -translate-y-1/2 w-2 h-2 rounded-full ${customer ? 'bg-green-500' : 'bg-gray-300'}`} />
                    )}
                  </div>
                </div>

                {/* Name Input with live dropdown */}
                <div className="relative">
                  <label className="block text-xs font-semibold text-gray-500 mb-1.5 uppercase tracking-wide">Customer Name</label>
                  <div className="relative">
                    <input
                      type="text"
                      placeholder="Enter name..."
                      value={customerName}
                      onFocus={() => setActiveInput('name')}
                      onKeyDown={(e) => {
                        if (!showSugg || suggestions.length === 0) return;
                        if (e.key === 'ArrowDown') {
                          e.preventDefault();
                          setSuggSelectedIndex(prev => Math.min(prev + 1, suggestions.length - 1));
                        } else if (e.key === 'ArrowUp') {
                          e.preventDefault();
                          setSuggSelectedIndex(prev => Math.max(prev - 1, 0));
                        } else if (e.key === 'Enter') {
                          e.preventDefault();
                          selectSuggestion(suggestions[suggSelectedIndex]);
                        }
                      }}
                      onChange={e => setCustomerName(e.target.value)}
                      className={`w-full px-3 py-2.5 border rounded-lg text-sm transition-all ${
                        customer
                          ? 'border-green-200 focus:ring-2 focus:ring-maroon focus:border-transparent text-gray-700 font-semibold'
                          : 'border-gray-200 focus:ring-2 focus:ring-maroon focus:border-transparent'
                      }`}
                    />
                    {suggLoading && activeInput === 'name' && !customer && (
                      <Loader2 size={14} className="absolute right-3 top-1/2 -translate-y-1/2 animate-spin text-maroon" />
                    )}
                  </div>
                </div>

                {/* Date of Birth Input */}
                <div className="relative">
                  <label className="block text-xs font-semibold text-gray-500 mb-1.5 uppercase tracking-wide">Date of Birth</label>
                  <div className="relative">
                    <input
                      type="text"
                      maxLength={10}
                      placeholder="DD/MM/YYYY"
                      value={customerDob}
                      onChange={e => {
                        const digits = e.target.value.replace(/\D/g, '');
                        let formatted = '';
                        if (digits.length > 0) {
                          formatted += digits.substring(0, 2);
                        }
                        if (digits.length > 2) {
                          formatted += '/' + digits.substring(2, 4);
                        }
                        if (digits.length > 4) {
                          formatted += '/' + digits.substring(4, 8);
                        }
                        setCustomerDob(formatted);
                      }}
                      className={`w-full px-3 py-2.5 border rounded-lg text-sm transition-all ${
                        customer
                          ? 'border-green-200 focus:ring-2 focus:ring-maroon focus:border-transparent text-gray-700 font-semibold'
                          : 'border-gray-200 focus:ring-2 focus:ring-maroon focus:border-transparent text-gray-700'
                      }`}
                    />
                  </div>
                </div>
              </div>

              {/* Live suggestions dropdown */}
              {showSugg && suggestions.length > 0 && !customer && (
                <div className="absolute z-50 left-5 right-5 mt-1 bg-white border-2 border-maroon border-opacity-30 rounded-xl overflow-hidden" style={{top: '80px', boxShadow: '0 8px 30px rgba(0,0,0,0.18)'}}>
                  <div className="px-3 py-2 bg-maroon bg-opacity-5 border-b border-maroon border-opacity-10 flex items-center gap-1.5">
                    <Search size={12} className="text-maroon" />
                    <span className="text-[11px] font-bold text-maroon uppercase tracking-wide">Matching Customers</span>
                  </div>
                  {suggestions.map((s: any, idx: number) => (
                    <button
                      key={s._id}
                      onMouseDown={(e) => { e.preventDefault(); selectSuggestion(s); }}
                      className={`w-full flex items-center gap-3 px-4 py-3 transition-colors text-left border-b border-gray-100 last:border-0 ${
                        idx === suggSelectedIndex ? 'bg-red-50' : 'hover:bg-red-50'
                      }`}
                    >
                      <div className="w-8 h-8 rounded-full bg-maroon text-white flex items-center justify-center font-black text-sm shrink-0">
                        {s.name?.charAt(0).toUpperCase()}
                      </div>
                      <div className="flex-1 min-w-0">
                        <p className="font-bold text-gray-900 text-sm truncate">{s.name}</p>
                        <p className="text-xs text-gray-500 font-medium">{s.phone} · {s.totalVisits || 0} visits · {formatMoney(s.totalSpend || 0)} spent</p>
                      </div>
                      <span className="text-xs bg-maroon text-white px-2 py-1 rounded-md font-bold">Select</span>
                    </button>
                  ))}
                </div>
              )}

              <LoyaltyPanel
                customer={customer}
                customerPhone={customerPhone}
                custLoading={customerLoading}
                isLoyaltyEnabled={isLoyaltyEnabled}
                isBilled={preview?.order?.status === 'BILLED'}
                pointValue={pointValue}
                maxRedeemablePoints={maxRedeemablePoints}
                redemptionOtpThresholdPoints={redemptionOtpThresholdPoints}
                pointsOtpToken={pointsOtpToken}
                onPointsOtpTokenChange={setPointsOtpToken}
                earnPreview={loyaltyEarnPreview}
                expiringSoon={expiringSoon}
                redeemPoints={redeemPoints}
                onRedeemPointsChange={setRedeemPoints}
                referralCode={referralCode}
                onReferralCodeChange={setReferralCode}
                loyaltyError={loyaltyError}
                onClearCustomer={() => {
                  setCustomer(null);
                  setCustomerPhone('');
                  setCustomerName('');
                  setRedeemPoints('');
                  setPosConsent({ ...DEFAULT_CONSENT_SELECTION });
                  resetWalletBilling();
                }}
              />
              <CustomerSuggestions
                customerId={customer?._id}
                suggestions={nboSuggestions}
                onVoucherIssued={() => lookupCustomer(customerPhone, preview?.subtotalINR || 0)}
              />
              <ConsentCapture
                visible={!customer && customerPhone.length === 10 && !customerLoading}
                value={posConsent}
                onChange={setPosConsent}
                compact
              />
            </div>
          </div>

          {/* Line Items */}
          <div className="bg-white rounded-xl shadow-sm border border-gray-100 overflow-hidden">
            <div className="bg-gray-50 px-4 py-3 border-b"><h2 className="font-bold text-gray-700">Order Items</h2></div>
            <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-gray-50 border-b text-gray-500 text-xs uppercase tracking-wide">
                <tr>
                  <th className="px-4 py-2 text-left">Item</th>
                  <th className="px-4 py-2 text-center">Qty</th>
                  <th className="px-4 py-2 text-right">Rate</th>
                  <th className="px-4 py-2 text-right">{taxConfig.taxLabel || 'Tax'}%</th>
                  <th className="px-4 py-2 text-right">Total</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-50">
                {preview.lineItems.map((item, i) => (
                  <tr key={i} className="hover:bg-gray-50">
                    <td className="px-4 py-3">
                      <p className="font-medium text-gray-800">{item.name}
                        {item.variantName && item.variantName !== 'Regular' && <span className="text-gray-400 text-xs ml-1">({item.variantName})</span>}
                      </p>
                      {item.hindiName && <p className="text-xs text-gray-400">{item.hindiName}</p>}
                    </td>
                    <td className="px-4 py-3 text-center">{item.quantity}</td>
                    <td className="px-4 py-3 text-right">{formatMoney(item.unitPrice)}</td>
                    <td className="px-4 py-3 text-right"><span className="bg-blue-50 text-blue-700 px-1.5 py-0.5 rounded text-xs font-medium">{item.gstSlab}%</span></td>
                    <td className="px-4 py-3 text-right font-semibold">{formatMoney(item.lineTotal)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
          </div>

          {/* Additional Items Section (Menu + Retail) */}
          <div className="bg-white rounded-xl shadow-sm border border-gray-100 overflow-hidden">
            <button
              onClick={() => setShowAdditional(r => !r)}
              className="w-full flex items-center justify-between px-4 py-3 bg-gray-50 border-b hover:bg-gray-100 transition-colors"
            >
              <div className="flex items-center gap-2">
                <ShoppingCart size={16} className="text-maroon" />
                <span className="font-bold text-gray-700">Add More Items</span>
                {additionalCart.length > 0 && (
                  <span className="bg-maroon text-white text-xs font-black px-2 py-0.5 rounded-full">
                    {additionalCart.reduce((s, c) => s + c.quantity, 0)} items · +{formatMoney(additionalSubtotal)}
                  </span>
                )}
              </div>
              <span className="text-gray-400 text-sm">{showAdditional ? '▲' : '▼'}</span>
            </button>

            {showAdditional && (
              <div className="p-4 space-y-3">
                {/* Search & Scan Actions */}
                <div className="flex gap-2">
                  <div className="relative flex-1">
                    <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
                    <input
                      value={additionalSearch} onChange={e => setAdditionalSearch(e.target.value)}
                      placeholder="Search items..."
                      className="w-full pl-8 pr-3 py-2 border border-gray-200 rounded-lg text-sm focus:ring-2 focus:ring-maroon focus:border-transparent"
                    />
                  </div>
                  <button 
                    onClick={() => setShowCamera(true)}
                    className="px-3 py-2 bg-gray-100 hover:bg-gray-200 border border-gray-200 rounded-lg text-gray-600 transition flex items-center justify-center"
                    title="Scan Barcode with Camera"
                  >
                    <Camera size={18} />
                  </button>
                  <button 
                    onClick={() => setShowCustomItemForm(!showCustomItemForm)}
                    className={`px-3 py-2 border rounded-lg text-sm font-semibold transition whitespace-nowrap ${showCustomItemForm ? 'bg-maroon text-white border-maroon' : 'bg-gray-100 hover:bg-gray-200 border-gray-200 text-gray-600'}`}
                  >
                    + Custom
                  </button>
                </div>

                {/* Custom Item Form */}
                {showCustomItemForm && (
                  <div className="bg-orange-50 border border-orange-200 p-3 rounded-lg flex flex-col gap-2">
                    <div className="flex gap-2">
                      <input 
                        type="text" placeholder="Item name" value={customItemName} onChange={e => setCustomItemName(e.target.value)}
                        className="flex-[2] min-w-0 px-2 py-1.5 border border-orange-200 rounded text-sm focus:outline-none focus:border-maroon"
                      />
                      <input 
                        type="number" placeholder={`${currencySymbol} Price`} value={customItemPrice} onChange={e => setCustomItemPrice(e.target.value)}
                        className="flex-1 min-w-0 px-2 py-1.5 border border-orange-200 rounded text-sm focus:outline-none focus:border-maroon"
                      />
                      <select 
                        value={customItemGst} onChange={e => setCustomItemGst(e.target.value)}
                        className="w-16 px-1 py-1.5 border border-orange-200 rounded text-sm focus:outline-none focus:border-maroon bg-white"
                      >
                        {(taxConfig.rates?.length ? taxConfig.rates : [{ rate: 0 }, { rate: 5 }, { rate: 12 }, { rate: 18 }]).map((r) => (
                          <option key={r.rate} value={String(r.rate)}>{r.rate}%</option>
                        ))}
                      </select>
                    </div>
                    <button 
                      onClick={handleAddCustomItem}
                      className="w-full bg-maroon text-white text-sm font-bold py-1.5 rounded hover:bg-opacity-90 transition"
                    >
                      Add Custom Item
                    </button>
                  </div>
                )}

                {/* Feedback Toast */}
                {scanFeedback && (
                  <div className={`p-2 rounded-lg text-sm text-center font-semibold animate-pulse ${scanFeedback.ok ? 'bg-green-100 text-green-700 border border-green-200' : 'bg-red-100 text-red-700 border border-red-200'}`}>
                    {scanFeedback.text}
                  </div>
                )}

                {/* Catalog grid */}
                <div className="grid grid-cols-2 gap-2 max-h-48 overflow-y-auto">
                  {catalogItems
                    .filter(i => i.name.toLowerCase().includes(additionalSearch.toLowerCase()))
                    .map(item => {
                      const inCart = additionalCart.find(c => c.catalogId === item.catalogId);
                      return (
                        <div
                          key={item.catalogId}
                          className={`flex items-center justify-between p-2.5 rounded-lg border text-sm cursor-pointer transition-all ${inCart ? 'border-maroon bg-red-50' : 'border-gray-100 hover:border-maroon hover:bg-gray-50'}`}
                        >
                          <div className="flex-1 min-w-0">
                            <p className="font-semibold text-gray-800 truncate text-xs">{item.name}</p>
                            <p className="text-maroon font-bold text-xs">{formatMoney(item.priceINR)}</p>
                          </div>
                          {inCart ? (
                            <div className="flex items-center gap-1 ml-2">
                              <button onClick={() => {
                                setAdditionalCart(cart => cart.map(c => c.catalogId === item.catalogId ? { ...c, quantity: Math.max(0, c.quantity - 1) } : c).filter(c => c.quantity > 0));
                              }} className="w-5 h-5 bg-maroon text-white rounded flex items-center justify-center text-xs font-bold"><Minus size={10} /></button>
                              <span className="w-5 text-center text-xs font-black">{inCart.quantity}</span>
                              <button onClick={() => addAdditionalItem(item)} className="w-5 h-5 bg-maroon text-white rounded flex items-center justify-center text-xs font-bold"><Plus size={10} /></button>
                            </div>
                          ) : (
                            <button onClick={() => addAdditionalItem(item)} className="ml-2 w-6 h-6 bg-maroon text-white rounded-full flex items-center justify-center hover:bg-opacity-90 transition">
                              <Plus size={12} />
                            </button>
                          )}
                        </div>
                      );
                    })}
                </div>

                {/* Additional cart summary */}
                {additionalCart.length > 0 && (
                  <div className="border-t pt-3 space-y-1">
                    {additionalCart.map(c => (
                      <div key={c.catalogId} className="flex items-center justify-between text-sm">
                        <span className="text-gray-700 flex-1">{c.name} × {c.quantity}</span>
                        <span className="font-semibold text-gray-800">{formatMoney(c.priceINR * c.quantity)}</span>
                        <button onClick={() => setAdditionalCart(cart => cart.filter(item => item.catalogId !== c.catalogId))} className="ml-2 text-red-400 hover:text-red-600"><X size={14} /></button>
                      </div>
                    ))}
                    <div className="flex justify-between font-black text-maroon pt-1 border-t text-sm">
                      <span>Additional Subtotal</span>
                      <span>{formatMoney(additionalSubtotal)}</span>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Tax Breakup */}
          {taxConfig.mode !== 'NONE' && (
          <div className="bg-white rounded-xl shadow-sm border border-gray-100 overflow-hidden">
            <div className="bg-gray-50 px-4 py-3 border-b">
              <h2 className="font-bold text-gray-700">
                {taxConfig.mode === 'INDIA_GST' ? 'GST Breakup (HSN: 9963)' : `${taxConfig.taxLabel || 'Tax'} Breakdown`}
              </h2>
            </div>
            <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-gray-50 border-b text-gray-500 text-xs uppercase tracking-wide">
                <tr>
                  <th className="px-4 py-2 text-left">Rate</th>
                  <th className="px-4 py-2 text-right">Taxable Amt</th>
                  <th className="px-4 py-2 text-right">{taxConfig.components?.[0]?.name || 'CGST'}</th>
                  <th className="px-4 py-2 text-right">{taxConfig.components?.[1]?.name || (taxConfig.mode === 'INDIA_GST' ? 'SGST' : 'Split')}</th>
                  <th className="px-4 py-2 text-right">Total {taxConfig.taxLabel || 'Tax'}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-50">
                {billTaxPreview.taxBreakup.map((tb, i) => (
                  <tr key={i}>
                    <td className="px-4 py-3 font-medium">@{tb.rate}%</td>
                    <td className="px-4 py-3 text-right">{formatMoney(tb.taxableAmount)}</td>
                    <td className="px-4 py-3 text-right text-blue-600">{formatMoney(tb.components?.[0]?.amount ?? tb.taxAmount)}</td>
                    <td className="px-4 py-3 text-right text-purple-600">{tb.components?.[1] ? formatMoney(tb.components[1].amount) : '—'}</td>
                    <td className="px-4 py-3 text-right font-semibold">{formatMoney(tb.taxAmount)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot className="bg-gray-50 border-t">
                <tr><td className="px-4 py-2 font-bold" colSpan={4}>Total {taxConfig.taxLabel || 'Tax'}</td><td className="px-4 py-2 text-right font-bold text-maroon">{formatMoney(combinedTotalGST)}</td></tr>
              </tfoot>
            </table>
            </div>
          </div>
          )}

          {/* Promo Coupon */}
          <CouponPanel
            couponCodeInput={couponCodeInput}
            onCouponCodeInputChange={setCouponCodeInput}
            appliedCoupon={appliedCoupon}
            suggestions={couponSuggestions}
            couponError={couponError}
            validatingCoupon={validatingCoupon}
            pipeline={couponPipeline}
            onApply={async (code) => {
              const ok = await applyCouponCode({
                code,
                orderId,
                customerPhone: customerPhone || undefined,
                manualDiscountINR: manualDiscountFlat,
                redeemPoints: redeemPoints ? Number(redeemPoints) : 0,
              });
              if (ok) clearAppliedVoucher();
            }}
            onRemove={clearAppliedCoupon}
            disabled={preview?.order?.status === 'BILLED'}
          />

          {/* Reward Vouchers & Stamp Progress */}
          <VoucherPanel
            voucherCodeInput={voucherCodeInput}
            onVoucherCodeInputChange={setVoucherCodeInput}
            appliedVoucher={appliedVoucher}
            hasActiveCoupon={Boolean(appliedCoupon)}
            activeVouchers={activeVouchers}
            claimableRewards={claimableRewards}
            customerPhone={customerPhone}
            voucherError={voucherError}
            suggestedAddition={suggestedAddition}
            validatingVoucher={validatingVoucher}
            claimingRewardId={claimingRewardId}
            onApply={async (code) => {
              const ok = await applyVoucherCode({
                code,
                orderId,
                customerPhone: customerPhone || undefined,
                manualDiscountINR: manualDiscountFlat,
                redeemPoints: redeemPoints ? Number(redeemPoints) : 0,
              });
              if (ok) {
                setAppliedCoupon(null);
                setCouponCodeInput('');
                setRemoveAutoCoupon(true);
              }
            }}
            onRemove={clearAppliedVoucher}
            onAddFreeItem={(suggested) => {
              const match = catalogItems.find((ci) => ci.isMenu && ci.menuItemId === suggested.menuItemId);
              if (match) {
                for (let i = 0; i < (suggested.quantity || 1); i++) {
                  addAdditionalItem(match);
                }
                toast.success(`Added ${match.name} to bill — click Apply to validate voucher`);
              } else {
                toast.warning(`Add ${suggested.name || 'the free item'} from Additional Items`);
                setShowAdditional(true);
              }
            }}
            onClaimReward={async (rewardId) => {
              if (!customerPhone) return;
              const res = await claimRewardAtPos(rewardId, customerPhone);
              if (res?.voucher) {
                toast.success(`Claimed voucher ${res.voucher.code}!`);
                await handleCustomerSearch(customerPhone);
              }
            }}
            disabled={preview?.order?.status === 'BILLED'}
          />
          <StampProgress stampsPreview={stampsPreview} />

          {/* Discount */}
          <div className="bg-white rounded-xl shadow-sm border border-gray-100 p-4">
            <button onClick={() => setShowDc(d => !d)} className="flex items-center gap-2 text-sm font-medium text-gray-600 hover:text-maroon">
              <Tag size={16} /> {showDiscount ? 'Remove Discount' : 'Apply Discount'}
            </button>
            {showDiscount && (
              <div className="mt-4 space-y-3">
                <div className="flex gap-3">
                  <select value={discountType} onChange={e => setDcType(e.target.value as any)} className="border rounded px-3 py-2 text-sm">
                    <option value="PERCENT">% Percentage</option><option value="FLAT">{currencySymbol} Flat Amount</option>
                  </select>
                  <input type="number" min="0" value={discountVal} onChange={e => setDcVal(e.target.value)}
                    placeholder={discountType === 'PERCENT' ? '0–100%' : `Amount in ${currencySymbol}`} className="flex-1 border rounded px-3 py-2 text-sm" />
                </div>
                {discountVal && <div className="flex items-center gap-2 text-green-700 text-sm bg-green-50 rounded px-3 py-2"><CheckCircle size={14} /> Discount: {formatMoney(discountFlat)}</div>}
                {needsApproval && (
                  <div className="border border-yellow-300 bg-yellow-50 rounded p-3">
                    <div className="flex items-center gap-2 text-yellow-800 text-sm font-medium mb-2"><AlertTriangle size={14} /> Discount &gt;10% requires Manager approval</div>
                    <input type="text" placeholder="Manager name / approval code" value={approver} onChange={e => setApprover(e.target.value)} className="w-full border rounded px-3 py-2 text-sm" />
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Right: Payment Panel */}
        <div className="w-full lg:w-96 space-y-4 lg:self-start lg:overflow-y-auto lg:max-h-full p-4 lg:p-0">

          {/* Totals */}
          <div className="bg-white rounded-xl shadow-sm border border-gray-100 overflow-hidden">
            <div className="bg-maroon text-white px-4 py-3"><h2 className="font-bold">Bill Summary</h2></div>
            <div className="p-4 space-y-2 text-sm">
              <div className="flex justify-between text-gray-600">
                <span>
                  {taxConfig.mode === 'NONE'
                    ? 'Sub-total'
                    : taxConfig.pricingMode === 'EXCLUSIVE'
                      ? 'Sub-total'
                      : `Sub-total (incl. ${taxConfig.taxLabel || 'Tax'})`}
                </span>
                <span>{formatMoney(combinedSubtotal)}</span>
              </div>
              {taxConfig.pricingMode === 'EXCLUSIVE' && combinedTotalGST > 0 && (
                <div className="flex justify-between text-gray-600"><span>{taxConfig.taxLabel || 'Tax'}</span><span>+{formatMoney(combinedTotalGST)}</span></div>
              )}
              {billTaxPreview.serviceCharge > 0 && (
                <div className="flex justify-between text-gray-600"><span>{taxConfig.serviceChargeLabel || 'Service Charge'}</span><span>+{formatMoney(billTaxPreview.serviceCharge)}</span></div>
              )}
              {discountFlat > 0 && <div className="flex justify-between text-green-600"><span>Discount</span><span>−{formatMoney(discountFlat)}</span></div>}
              <div className="flex justify-between text-gray-400 text-xs"><span>Round-off</span><span>{roundOff >= 0 ? '+' : '−'}{formatMoney(Math.abs(roundOff))}</span></div>
              <div className="flex justify-between font-bold text-xl text-maroon border-t pt-3 mt-2"><span>Total</span><span>{formatMoney(finalTotal)}</span></div>
              {walletAppliedINR > 0 && (
                <>
                  <div className="flex justify-between text-emerald-700 font-semibold"><span>Store Wallet</span><span>−{formatMoney(walletAppliedINR)}</span></div>
                  <div className="flex justify-between font-bold text-gray-900"><span>Balance Due</span><span>{formatMoney(remainingAfterWallet)}</span></div>
                </>
              )}
              <p className="text-xs text-gray-400 italic">
                ({discountFlat > 0 ? `After ${formatMoney(discountFlat)} discount · ` : ''}
                {taxConfig.taxLabel || 'Tax'} {formatMoney(combinedTotalGST)})
              </p>
            </div>
          </div>

          <WalletPanel
            walletSummary={walletSummary}
            customerPhone={customerPhone}
            billTotalINR={finalTotal}
            useWallet={useWallet}
            walletAmountINR={walletAmountINR}
            effectiveWalletAmount={walletAppliedINR}
            needsOtp={needsOtp}
            otpRequested={otpRequested}
            otpInput={otpInput}
            walletOtpToken={walletOtpToken}
            otpCountdownSec={otpCountdownSec}
            otpLoading={otpLoading}
            walletError={walletError}
            canTopup={canWalletTopup}
            disabled={preview?.order?.status === 'BILLED'}
            onToggleUseWallet={(en) => toggleUseWallet(en, finalTotal)}
            onWalletAmountChange={setWalletAmountINR}
            onOtpInputChange={(val) => {
              setWalletError('');
              setOtpInput(val);
            }}
            onRequestOtp={() => requestSpendOtp(customerPhone, walletAppliedINR)}
            onVerifyOtp={() => verifySpendOtp(customerPhone, walletAppliedINR, otpInput)}
            onOpenTopup={() => {
              loadTopupPlans();
              setShowWalletTopup(true);
            }}
          />

          <WalletTopupDialog
            open={showWalletTopup}
            customerPhone={customerPhone}
            customerName={customerName}
            plans={topupPlans}
            onClose={() => setShowWalletTopup(false)}
            onSuccess={async () => {
              toast.success('Wallet topped up!');
              if (customerPhone) await handleCustomerSearch(customerPhone);
            }}
          />

          {/* Payment Mode Selector */}
          <div className="bg-white rounded-xl shadow-sm border border-gray-100 p-4">
            <h2 className="font-bold text-gray-700 mb-3">Payment Method</h2>
            <div className="grid grid-cols-2 gap-2">
              {([
                { mode: 'CASH', label: 'Cash', Icon: Banknote },
                { mode: 'CARD', label: 'Card', Icon: CreditCard },
                { mode: 'UPI', label: 'UPI', Icon: Smartphone },
                { mode: 'SPLIT', label: 'Split', Icon: Split },
                { mode: 'ADVANCE', label: 'Balance', Icon: Wallet },
              ] as const).map(({ mode, label, Icon }) => (
                <button key={mode} onClick={() => setMode(mode)}
                  className={`flex items-center gap-2 px-4 py-3 rounded-lg border-2 font-semibold text-sm transition-all ${paymentMode === mode ? 'border-maroon bg-red-50 text-maroon' : 'border-gray-200 text-gray-600 hover:border-gray-300'}`}>
                  <Icon size={18} /> {label}
                </button>
              ))}
            </div>
          </div>

          {/* Mode-specific fields */}
          {paymentMode === 'CASH' && (() => {
            const received = parseFloat(cashReceived) || 0;
            const changeDue = +(received - finalTotal).toFixed(2);
            return (
              <div className="bg-white rounded-xl shadow-sm border border-gray-100 p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-sm font-bold text-gray-700 flex items-center gap-2">
                    <Banknote size={18} className="text-emerald-600" /> Cash Tendered
                  </span>
                  <span className="text-xs font-semibold text-gray-500">Collect {formatMoney(finalTotal)}</span>
                </div>
                <div className="relative">
                  <span className="absolute inset-y-0 left-3 flex items-center text-gray-500 font-bold">{currencySymbol}</span>
                  <input
                    type="number"
                    min="0"
                    placeholder={`Enter cash received (${formatMoney(finalTotal)})`}
                    value={cashReceived}
                    onChange={(e) => setCash(e.target.value)}
                    className="w-full pl-9 pr-3 py-2.5 border border-gray-300 rounded-lg text-base font-bold text-gray-900 focus:ring-2 focus:ring-maroon outline-none"
                  />
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                  <button
                    type="button"
                    onClick={() => setCash(String(finalTotal))}
                    className="py-1.5 px-2 rounded-lg text-xs font-bold bg-emerald-50 text-emerald-700 border border-emerald-200 hover:bg-emerald-100"
                  >
                    Exact
                  </button>
                  {(currencyCode === 'INR' ? [100, 500, 2000] : [20, 50, 100]).map((note) => (
                    <button
                      key={note}
                      type="button"
                      onClick={() => setCash(String(note))}
                      className="py-1.5 px-2 rounded-lg text-xs font-bold bg-gray-100 text-gray-700 border border-gray-200 hover:bg-gray-200"
                    >
                      {formatMoney(note, 0)}
                    </button>
                  ))}
                </div>
                {cashReceived !== '' && (
                  <div
                    className={`flex items-center justify-between px-3 py-2 rounded-lg text-sm font-bold ${
                      changeDue >= 0
                        ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                        : 'bg-red-50 text-red-700 border border-red-200'
                    }`}
                  >
                    <span>{changeDue >= 0 ? 'Change Due' : 'Short By'}</span>
                    <span>{formatMoney(Math.abs(changeDue))}</span>
                  </div>
                )}
              </div>
            );
          })()}

          {paymentMode === 'ADVANCE' && (
            <div className="bg-white rounded-xl shadow-sm border border-gray-100 p-4 text-center space-y-2">
              <Wallet size={48} className="text-gray-300 mx-auto" />
              <p className="text-sm text-gray-500">Deduct {formatMoney(finalTotal)} from Customer Balance</p>
              {!customerPhone && (
                <p className="text-xs text-red-500 mt-2 font-bold">⚠️ Customer phone required for balance payment</p>
              )}
            </div>
          )}

          {paymentMode === 'UPI' && (
            <div className="bg-white rounded-xl shadow-sm border border-gray-100 p-4 text-center space-y-3">
              <p className="text-sm text-gray-500">Collect {formatMoney(finalTotal)} via UPI</p>
              <input type="text" placeholder="UPI Transaction ID (optional)" value={upiRef} onChange={e => setUpiRef(e.target.value)} className="w-full border rounded px-3 py-2 text-sm" />
            </div>
          )}

          {paymentMode === 'CARD' && (
            <div className="bg-white rounded-xl shadow-sm border border-gray-100 p-4 text-center space-y-2">
              <CreditCard size={48} className="text-gray-300 mx-auto" />
              <p className="text-sm text-gray-500">Swipe / insert card for {formatMoney(finalTotal)}</p>
              <p className="text-xs text-gray-400">Mark as paid after terminal approval</p>
            </div>
          )}

          {paymentMode === 'SPLIT' && (
            <div className="bg-white rounded-xl shadow-sm border border-gray-100 p-4 space-y-3">
              <h3 className="font-semibold text-gray-700 text-sm">Split Payment</h3>
              {splits.map((sp, i) => (
                <div key={i} className="flex gap-2 items-center">
                  <select value={sp.mode} onChange={e => updateSplit(i, 'mode', e.target.value)} className="border rounded px-2 py-2 text-sm">
                    <option value="CASH">Cash</option><option value="CARD">Card</option><option value="UPI">UPI</option>
                  </select>
                  <div className="relative flex-1">
                    <span className="absolute inset-y-0 left-2 flex items-center text-gray-500 text-sm">{currencySymbol}</span>
                    <input type="number" value={sp.amountINR || ''} onChange={e => updateSplit(i, 'amountINR', +e.target.value)} className="w-full pl-8 border rounded px-2 py-2 text-sm" />
                  </div>
                  <button onClick={() => removeSplit(i)} className="text-red-400 hover:text-red-600">✕</button>
                </div>
              ))}
              <button onClick={addSplit} className="text-sm text-saffron hover:underline">+ Add payment</button>
              <div className={`text-sm font-semibold text-right ${splitsTotal === remainingAfterWallet ? 'text-green-600' : 'text-red-500'}`}>
                Collected: {formatMoney(splitsTotal)} / {formatMoney(remainingAfterWallet)}
              </div>
            </div>
          )}

          {/* WhatsApp Toggle */}
          <div className="flex items-center justify-between bg-white rounded-xl shadow-sm border border-gray-100 p-4 mb-4">
            <div className="flex items-center gap-2 text-sm font-semibold text-gray-700">
              <span className="text-green-600 text-lg">📱</span> WhatsApp Receipt (optional)
            </div>
            <button 
              onClick={() => setSendWhatsApp(!sendWhatsApp)}
              className={`w-11 h-6 rounded-full p-1 transition-colors duration-200 flex items-center ${sendWhatsApp ? 'bg-green-500' : 'bg-gray-300'}`}
            >
              <div className={`w-4 h-4 bg-white rounded-full shadow-sm transition-transform duration-200 ${sendWhatsApp ? 'translate-x-5' : 'translate-x-0'}`} />
            </button>
          </div>

          {/* Action Buttons */}
          <div className="space-y-2">
            <div className="flex gap-2">
              <button onClick={handlePay} disabled={
                paying || generatingBill ||
                (paymentMode === 'SPLIT' && splitsTotal !== finalTotal) ||
                (needsApproval && !approver.trim())
              }
                className="w-full py-4 bg-green-600 hover:bg-green-700 text-white font-black text-xl rounded-xl shadow-lg disabled:opacity-50 disabled:cursor-not-allowed transition-colors flex items-center justify-center gap-2"
              >
                {paying ? <Loader2 size={22} className="animate-spin" /> : null}
                {paying ? 'Processing…' : `GENERATE INVOICE`}
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Thermal Print Preview Container */}
      <div style={{ display: 'none' }}>
        <div ref={receiptRef}>
          <InvoicePrint
            preview={{
              ...preview,
              lineItems: combinedLineItems,
              subtotalINR: combinedSubtotal,
              gstBreakup: combinedGstBreakup,
              totalGSTINR: combinedTotalGST,
            }}
            finalTotal={finalTotal}
            discountFlat={discountFlat}
            roundOff={roundOff}
            paymentMode={paymentMode}
            invoiceNumber={invoiceData?.invoiceNumber || ''}
            restaurant={{
              name: restaurant?.name || '',
              address: restaurant?.address || '',
              contactNumber: restaurant?.contactNumber || '',
              gstin: restaurant?.gstin || '',
              fssai: restaurant?.fssaiNumber || '',
              upiId: restaurant?.upiId || '',
            }}
          />
        </div>
      </div>

      {/* Camera Scanner Modal */}
      {showCamera && (
        <Suspense fallback={null}>
          <CameraScanner 
            onScan={(barcode) => {
              handleBarcodeScan(barcode);
              setShowCamera(false);
            }}
            onClose={() => setShowCamera(false)}
          />
        </Suspense>
      )}

    </div>
  );
}
