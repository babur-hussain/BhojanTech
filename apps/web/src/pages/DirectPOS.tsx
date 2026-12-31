import React, { Suspense, lazy, useState, useEffect, useCallback, useRef, useMemo, useDeferredValue } from 'react';
import { MenuCategory, MenuItem, PaymentMode, PaymentSplit, Permission } from '@restaurant/types';
import {
  Search,
  Plus,
  Minus,
  ShoppingCart,
  Loader2,
  X,
  Image as ImageIcon,
  ScanLine,
  Camera,
  Package,
  ShoppingBag,
  LayoutGrid,
  List,
  Tag,
  Split,
  ChefHat,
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
import { api, getMediaUrl } from '../utils/api';
import { useSocket } from '../hooks/useSocket';
import PageLoader from '../components/PageLoader';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useBarcodeScanner } from '../hooks/useBarcodeScanner';
const CameraScanner = lazy(() => import('../components/CameraScanner'));
import { useBranchStore } from '../store/branchStore';
import { useAuth } from '../context/AuthContext';
import { useCurrency } from '../context/CurrencyContext';
import { toast } from '../utils/feedback';

interface CartItem {
  id: string;
  type: 'menu' | 'retail';
  name: string;
  variantName?: string;
  price: number;
  quantity: number;
  gstSlab: number;
  unit?: string;
  barcode?: string;
}

type PosPaymentMode = 'CASH' | 'UPI' | 'CARD' | 'SPLIT' | 'ADVANCE';

interface POSTab {
  id: string;
  cart: CartItem[];
  customerPhone: string;
  customerName: string;
  customerDob: string;
  paymentMode: PosPaymentMode;
  splits: PaymentSplit[];
  discountType: 'PERCENT' | 'FLAT';
  discountVal: string;
  showDiscount: boolean;
  sendWhatsApp: boolean;
  idempotencyKey: string;
}

const createIdempotencyKey = () =>
  `pos_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;

const createEmptyTab = (): POSTab => ({
  id: Date.now().toString() + Math.random().toString(36).slice(2, 6),
  cart: [],
  customerPhone: '',
  customerName: '',
  customerDob: '',
  paymentMode: 'CASH',
  splits: [],
  discountType: 'PERCENT',
  discountVal: '',
  showDiscount: false,
  sendWhatsApp: true,
  idempotencyKey: createIdempotencyKey(),
});

const POS_VIEW_MODE_KEY = 'resto_pos_view_mode';
const POS_SEND_TO_KITCHEN_KEY = 'resto_pos_send_to_kitchen';

export default function DirectPOS() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const editInvoiceId = searchParams.get('edit');
  const { user } = useAuth();
  const { currencySymbol, formatMoney, taxConfig, computeTaxPreview } = useCurrency();
  const kitchenPrefKey = `${POS_SEND_TO_KITCHEN_KEY}_${user?.id || 'default'}`;

  const [sendToKitchen, setSendToKitchen] = useState<boolean>(() => {
    try {
      const scoped = localStorage.getItem(`${POS_SEND_TO_KITCHEN_KEY}_${user?.id || 'default'}`);
      if (scoped !== null) return scoped === 'true';
      const fallback = localStorage.getItem(POS_SEND_TO_KITCHEN_KEY);
      if (fallback !== null) return fallback === 'true';
    } catch { /* ignore */ }
    return Boolean(user?.posSendToKitchen);
  });

  useEffect(() => {
    if (typeof user?.posSendToKitchen === 'boolean') {
      try {
        if (localStorage.getItem(kitchenPrefKey) === null) {
          setSendToKitchen(user.posSendToKitchen);
          localStorage.setItem(kitchenPrefKey, String(user.posSendToKitchen));
        }
      } catch { /* ignore */ }
    }
    api
      .get('/auth/preferences')
      .then((res) => {
        if (typeof res.data?.posSendToKitchen === 'boolean') {
          setSendToKitchen(res.data.posSendToKitchen);
          try {
            localStorage.setItem(kitchenPrefKey, String(res.data.posSendToKitchen));
            localStorage.setItem(POS_SEND_TO_KITCHEN_KEY, String(res.data.posSendToKitchen));
          } catch { /* ignore */ }
        }
      })
      .catch(() => { /* offline / transient */ });
  }, [user?.id]);

  const toggleSendToKitchen = useCallback(() => {
    setSendToKitchen((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(kitchenPrefKey, String(next));
        localStorage.setItem(POS_SEND_TO_KITCHEN_KEY, String(next));
      } catch { /* ignore */ }
      api.put('/auth/preferences', { posSendToKitchen: next }).catch(() => { /* offline */ });
      toast.success(next ? 'Send to Kitchen: ON (saved)' : 'Send to Kitchen: OFF (saved)');
      return next;
    });
  }, [kitchenPrefKey]);

  const [categories, setCategories] = useState<MenuCategory[]>([]);
  const [menuItems, setMenuItems] = useState<MenuItem[]>([]);
  const [retailItems, setRetailItems] = useState<any[]>([]);
  const [showRetailTab, setShowRetailTab] = useState(false);

  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [viewMode, setViewMode] = useState<'grid' | 'list'>(() => {
    try {
      return localStorage.getItem(POS_VIEW_MODE_KEY) === 'list' ? 'list' : 'grid';
    } catch {
      return 'grid';
    }
  });
  const [highlightedIdx, setHighlightedIdx] = useState(0);

  const [tabs, setTabs] = useState<POSTab[]>(() => [createEmptyTab()]);
  const [activeTabId, setActiveTabId] = useState<string>(() => '');
  const activeTab = tabs.find((t) => t.id === activeTabId) || tabs[0];

  useEffect(() => {
    if (!activeTabId && tabs[0]) {
      setActiveTabId(tabs[0].id);
    }
  }, [activeTabId, tabs]);

  useEffect(() => {
    try {
      localStorage.setItem(POS_VIEW_MODE_KEY, viewMode);
    } catch { /* ignore */ }
  }, [viewMode]);

  const updateActiveTab = (updates: Partial<POSTab>) => {
    setTabs((prev) => prev.map((t) => (t.id === activeTab.id ? { ...t, ...updates } : t)));
  };

  const cart = activeTab?.cart || [];
  const setCart = (updater: CartItem[] | ((prev: CartItem[]) => CartItem[])) => {
    setTabs((prev) =>
      prev.map((t) => {
        if (t.id !== activeTab.id) return t;
        const newCart = typeof updater === 'function' ? updater(t.cart) : updater;
        return { ...t, cart: newCart, idempotencyKey: createIdempotencyKey() };
      })
    );
  };

  const paymentMode = activeTab?.paymentMode || 'CASH';
  const setPaymentMode = (val: PosPaymentMode) => {
    if (val === 'SPLIT' && (!activeTab.splits || activeTab.splits.length === 0)) {
      updateActiveTab({ paymentMode: val, splits: [{ mode: 'CASH', amountINR: 0 }] });
    } else {
      updateActiveTab({ paymentMode: val });
    }
  };

  const splits = activeTab?.splits || [];
  const discountType = activeTab?.discountType || 'PERCENT';
  const discountVal = activeTab?.discountVal || '';
  const showDiscount = activeTab?.showDiscount || false;
  const sendWhatsApp = activeTab?.sendWhatsApp ?? true;
  const customerPhone = activeTab?.customerPhone || '';
  const customerName = activeTab?.customerName || '';
  const customerDob = activeTab?.customerDob || '';

  const [scanFeedback, setScanFeedback] = useState<{ text: string; ok: boolean } | null>(null);
  const [showCamera, setShowCamera] = useState(false);

  const [showCustomItemForm, setShowCustomItemForm] = useState(false);
  const [mobilePane, setMobilePane] = useState<'menu' | 'cart'>('menu');
  const [customItemName, setCustomItemName] = useState('');
  const [customItemPrice, setCustomItemPrice] = useState('');
  const [customItemGst, setCustomItemGst] = useState('0');
  const [itemForVariant, setItemForVariant] = useState<any>(null);

  const [paying, setPaying] = useState(false);
  const inFlightRef = useRef(false);
  const [posConsent, setPosConsent] = useState<ConsentSelection>({ ...DEFAULT_CONSENT_SELECTION });
  const [showWalletTopup, setShowWalletTopup] = useState(false);
  const canWalletTopup = Boolean(
    user?.role === 'OWNER' ||
      user?.role === 'SUPER_OWNER' ||
      user?.role === 'BRANCH_MANAGER' ||
      user?.role === 'MANAGER' ||
      user?.permissions?.includes(Permission.WALLET_TOPUP) ||
      user?.permissions?.includes(Permission.WALLET_MANAGE)
  );
  const {
    customer,
    setCustomer,
    custLoading,
    isLoyaltyEnabled,
    pointValue,
    maxRedeemablePoints,
    earnPreview,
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
    resetLoyalty,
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
    fetchEligibleCoupons,
    applyCouponCode,
    clearAppliedCoupon,
    resetCoupon,
  } = useCouponBilling();
  const {
    voucherCodeInput,
    setVoucherCodeInput,
    appliedVoucher,
    activeVouchers,
    claimableRewards,
    stampsPreview,
    voucherError,
    suggestedAddition,
    validatingVoucher,
    claimingRewardId,
    voucherPipeline,
    hydrateFromCustomerLookup,
    applyVoucherCode,
    claimRewardAtPos,
    clearAppliedVoucher,
    resetRewards,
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
  const [suggestions, setSuggestions] = useState<any[]>([]);
  const [, setSuggLoading] = useState(false);
  const [showSugg, setShowSugg] = useState(false);
  const suggRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const { selectedBranchId } = useBranchStore();

  const fetchCatalogData = useCallback(async (showLoader = false) => {
    try {
      if (showLoader) setLoading(true);
      const [catRes, itemRes, retailRes] = await Promise.all([
        api.get('/menu/categories'),
        api.get('/menu/items'),
        api.get('/retail-items'),
      ]);
      setCategories(catRes.data);
      setMenuItems(itemRes.data.filter((i: any) => i.isAvailable));
      setRetailItems(retailRes.data.filter((i: any) => i.isActive));
    } catch (err) {
      console.error('Failed to load POS data', err);
      if (showLoader) toast.error('Failed to load menu & retail catalog');
    } finally {
      if (showLoader) setLoading(false);
    }
  }, [selectedBranchId]);

  useEffect(() => {
    void fetchCatalogData(true);
  }, [fetchCatalogData]);

  // Real-time Web <-> App stock & catalog sync
  const { subscribe } = useSocket();
  useEffect(() => {
    return subscribe('menu_update', () => {
      void fetchCatalogData(false);
    });
  }, [subscribe, fetchCatalogData]);

  useEffect(() => {
    if (editInvoiceId && !loading) {
      api
        .get(`/billing/invoice/${editInvoiceId}`)
        .then((res) => {
          const invoice = res.data.invoice || res.data;
          const order = res.data.order;
          if (invoice) {
            const itemsSource = order ? order.items : invoice.lineItems;
            const newCart: CartItem[] = itemsSource.map((i: any) => ({
              id: i.menuItemId || i.retailItemId || i._id || Math.random().toString(),
              type: i.isRetailItem ? 'retail' : 'menu',
              name: i.name || 'Item',
              variantName: i.variantName,
              price: i.priceAtOrderTime || i.unitPrice || 0,
              quantity: i.quantity,
              gstSlab: i.gstSlab || 0,
            }));
            setCart(newCart);
            updateActiveTab({
              paymentMode: invoice.paymentMode || 'CASH',
              splits: invoice.payments || [],
              discountType: invoice.discount?.type || 'PERCENT',
              discountVal: invoice.discount?.value ? String(invoice.discount.value) : '',
              showDiscount: Boolean(invoice.discount?.value),
            });
            if (invoice.customerPhone) {
              updateActiveTab({ customerPhone: invoice.customerPhone });
              api
                .get(`/customers?q=${invoice.customerPhone}`)
                .then((cRes) => {
                  const custs = cRes.data?.customers || cRes.data || [];
                  const c = custs.find((x: any) => x.phone === invoice.customerPhone);
                  if (c) {
                    updateActiveTab({ customerName: c.name });
                    setCustomer(c);
                  }
                })
                .catch(console.error);
            }
          }
        })
        .catch(console.error);
    }
  }, [editInvoiceId, loading]);

  const searchSuggestions = useCallback(async (query: string) => {
    if (!query || query.length < 2) {
      setSuggestions([]);
      setShowSugg(false);
      return;
    }
    try {
      setSuggLoading(true);
      const res = await api.get(`/customers?q=${encodeURIComponent(query)}&limit=6`);
      setSuggestions(res.data?.customers || res.data || []);
      setShowSugg(true);
    } catch {
      setSuggestions([]);
    } finally {
      setSuggLoading(false);
    }
  }, []);

  useEffect(() => {
    if (customer) return;
    const t = setTimeout(() => searchSuggestions(customerPhone), 300);
    return () => clearTimeout(t);
  }, [customerPhone, customer, searchSuggestions]);

  useEffect(() => {
    if (customer) return;
    const t = setTimeout(() => searchSuggestions(customerName), 300);
    return () => clearTimeout(t);
  }, [customerName, customer, searchSuggestions]);

  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (suggRef.current && !suggRef.current.contains(e.target as Node)) setShowSugg(false);
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, []);

  const addMenuToCart = useCallback(
    (item: any, variantIdx = 0) => {
      const variant = item.variants[variantIdx];
      if (!variant) return;
      const variantName = variant.name !== 'Regular' ? variant.name : undefined;
      const key = item._id + (variantName || '');
      setCart((prev) => {
        const ex = prev.find((c) => c.id === key);
        if (ex) return prev.map((c) => (c.id === key ? { ...c, quantity: c.quantity + 1 } : c));
        return [
          ...prev,
          {
            id: key,
            type: 'menu',
            name: item.name,
            variantName,
            price: variant.specialPriceINR || variant.priceINR,
            quantity: 1,
            gstSlab: item.gstSlab ?? 0,
          },
        ];
      });
    },
    [activeTab?.id]
  );

  const addRetailToCart = useCallback(
    (item: any): boolean => {
      const liveStock = Number(item.stock ?? 0);
      if (liveStock <= 0) {
        toast.error(`${item.name} is out of stock (0 left)`);
        return false;
      }
      const totalAcrossTabs = tabs.reduce((sum, tab) => {
        const match = tab.cart.find((c) => c.id === item._id && c.type === 'retail');
        return sum + (match ? match.quantity : 0);
      }, 0);
      if (totalAcrossTabs >= liveStock) {
        toast.error(`Stock limit reached: only ${liveStock} ${item.unit || 'pcs'} available`);
        return false;
      }
      setCart((prev) => {
        const ex = prev.find((c) => c.id === item._id && c.type === 'retail');
        if (ex) {
          return prev.map((c) =>
            c.id === item._id && c.type === 'retail' ? { ...c, quantity: c.quantity + 1 } : c
          );
        }
        return [
          ...prev,
          {
            id: item._id,
            type: 'retail',
            name: item.name,
            price: item.priceINR,
            quantity: 1,
            gstSlab: item.gstSlab ?? 0,
            unit: item.unit,
            barcode: item.barcode,
          },
        ];
      });
      return true;
    },
    [activeTab?.id, tabs]
  );

  const handleBarcodeScan = useCallback(
    async (rawBarcode: string) => {
      const barcode = String(rawBarcode || '').trim();
      if (!barcode) return;
      const lower = barcode.toLowerCase();

      // 1. Check live backend lookup first so stock reflects concurrent mobile/web sales
      let foundRetail: any = null;
      let foundMenu: any = null;
      try {
        const res = await api.get(`/retail-items/barcode/${encodeURIComponent(barcode)}`);
        if (res.data?.found && res.data?.item) {
          foundRetail = res.data.item;
        } else if (res.data?.found && res.data?.kind === 'menu' && res.data?.menuItem) {
          foundMenu = res.data.menuItem;
        }
      } catch {
        // Fallback to local catalogs
      }

      if (!foundRetail && !foundMenu) {
        foundRetail = retailItems.find(
          (i) =>
            (i.barcode && i.barcode.trim().toLowerCase() === lower) ||
            (i.sku && i.sku.trim().toLowerCase() === lower)
        );
        if (!foundRetail) {
          foundMenu = menuItems.find(
            (m: any) =>
              (m.barcode && m.barcode.trim().toLowerCase() === lower) ||
              (m.shortCode && m.shortCode.trim().toLowerCase() === lower)
          );
        }
      }

      if (foundRetail) {
        setRetailItems((prev) =>
          prev.some((r) => r._id === foundRetail._id)
            ? prev.map((r) => (r._id === foundRetail._id ? foundRetail : r))
            : [foundRetail, ...prev]
        );
        const ok = addRetailToCart(foundRetail);
        setScanFeedback(
          ok
            ? { text: `✓ ${foundRetail.name} added`, ok: true }
            : { text: `${foundRetail.name} — insufficient stock (${foundRetail.stock ?? 0} left)`, ok: false }
        );
        if (!showRetailTab) setShowRetailTab(true);
      } else if (foundMenu) {
        addMenuToCart(foundMenu, 0);
        setScanFeedback({ text: `✓ ${foundMenu.name} added`, ok: true });
      } else {
        setScanFeedback({ text: `Barcode ${barcode} not found in catalog`, ok: false });
      }
      setTimeout(() => setScanFeedback(null), 3000);
    },
    [retailItems, menuItems, showRetailTab, addRetailToCart, addMenuToCart]
  );

  useBarcodeScanner(handleBarcodeScan);

  const handleAddCustomItem = () => {
    if (!customItemName.trim() || !customItemPrice || isNaN(+customItemPrice)) return;
    setCart((prev) => [
      ...prev,
      {
        id: `custom-${Date.now()}`,
        type: 'menu',
        name: customItemName.trim(),
        price: +customItemPrice,
        quantity: 1,
        gstSlab: +customItemGst,
      },
    ]);
    setCustomItemName('');
    setCustomItemPrice('');
    setShowCustomItemForm(false);
  };

  const updateQty = (id: string, type: 'menu' | 'retail', delta: number) => {
    setCart((prev) =>
      prev
        .map((c) =>
          c.id === id && c.type === type ? { ...c, quantity: Math.max(0, c.quantity + delta) } : c
        )
        .filter((c) => c.quantity > 0)
    );
  };

  // Totals matching BillingScreen + backend inclusive GST math
  const subtotal = cart.reduce((s, c) => s + c.price * c.quantity, 0);
  const parsedDiscountVal = Math.max(0, Number(discountVal) || 0);
  const manualDiscountFlat =
    discountVal && parsedDiscountVal > 0
      ? discountType === 'FLAT'
        ? Math.min(parsedDiscountVal, subtotal)
        : +((subtotal * Math.min(parsedDiscountVal, 100)) / 100).toFixed(2)
      : 0;
  useEffect(() => {
    if (lastLookupData) {
      hydrateFromCustomerLookup(lastLookupData);
    }
  }, [lastLookupData, hydrateFromCustomerLookup]);

  const couponDiscountFlat = appliedVoucher ? 0 : (couponPipeline?.couponDiscountINR ?? appliedCoupon?.discountINR ?? 0);
  const voucherDiscountFlat = appliedVoucher ? (voucherPipeline?.voucherDiscountINR ?? appliedVoucher.discountINR ?? 0) : 0;
  const tierDiscountFlat = voucherPipeline?.tierDiscountINR ?? couponPipeline?.tierDiscountINR ?? 0;
  const discountFlat = Math.min(
    subtotal,
    +(manualDiscountFlat + couponDiscountFlat + voucherDiscountFlat + tierDiscountFlat).toFixed(2)
  );
  const pointsDiscount = computePointsDiscount(+(subtotal - discountFlat).toFixed(2));
  const totalBillDiscount = Math.min(subtotal, +(discountFlat + pointsDiscount).toFixed(2));
  const posTaxPreview = computeTaxPreview(
    cart.map((c) => ({ unitPrice: c.price, quantity: c.quantity, taxRate: c.gstSlab ?? taxConfig.defaultRate })),
    totalBillDiscount
  );
  const inclusiveGst = posTaxPreview.totalTax;
  useEffect(() => {
    if (cart.length === 0) return;
    const t = setTimeout(() => {
      fetchEligibleCoupons({
        customerPhone: customerPhone || undefined,
        subtotalINR: subtotal,
        orderType: 'TAKEAWAY',
      });
    }, 300);
    return () => clearTimeout(t);
  }, [cart.length, subtotal, customerPhone]);

  const payableTotal = posTaxPreview.grandTotal;
  const roundOff = posTaxPreview.roundOff;
  const totalItems = cart.reduce((s, c) => s + c.quantity, 0);
  const walletAppliedINR = !editInvoiceId && useWallet ? Math.min(effectiveWalletAmount, payableTotal) : 0;
  const remainingAfterWallet = Math.max(0, +(payableTotal - walletAppliedINR).toFixed(2));

  useEffect(() => {
    syncFromWalletPayload((lastLookupData as any)?.wallet ?? null, payableTotal);
  }, [lastLookupData, payableTotal, syncFromWalletPayload]);

  const splitsTotal = splits.reduce((s, sp) => s + (Number(sp.amountINR) || 0), 0);
  const splitInvalid = paymentMode === 'SPLIT' && splitsTotal !== remainingAfterWallet;

  const deferredSearch = useDeferredValue(searchQuery);

  const filteredMenu = useMemo(
    () => {
      const q = deferredSearch.toLowerCase();
      return menuItems.filter(
        (i) =>
          (selectedCategory === 'all' || i.categoryId === selectedCategory) &&
          i.name.toLowerCase().includes(q)
      );
    },
    [menuItems, selectedCategory, deferredSearch]
  );

  const filteredRetail = useMemo(
    () => {
      const q = deferredSearch.toLowerCase();
      return retailItems.filter(
        (i) =>
          i.name.toLowerCase().includes(q) ||
          (i.barcode && i.barcode.includes(deferredSearch))
      );
    },
    [retailItems, deferredSearch]
  );

  const visibleCatalog = showRetailTab ? filteredRetail : filteredMenu;

  useEffect(() => {
    setHighlightedIdx(0);
  }, [searchQuery, selectedCategory, showRetailTab, activeTabId]);

  const handleProceed = useCallback(async () => {
    if (cart.length === 0 || paying || inFlightRef.current) return;
    if (splitInvalid) {
      toast.warning(`Split total ${formatMoney(splitsTotal)} must match remaining total ${formatMoney(remainingAfterWallet)}`);
      return;
    }
    if (walletAppliedINR > 0 && needsOtp && !walletOtpToken) {
      toast.error('Please verify customer wallet OTP before creating invoice');
      return;
    }

    inFlightRef.current = true;
    try {
      setPaying(true);
      const menuCartItems = cart.filter((c) => c.type === 'menu');
      const retailCartItems = cart.filter((c) => c.type === 'retail');
      const discountPayload =
        manualDiscountFlat > 0 && parsedDiscountVal > 0
          ? { type: discountType, value: parsedDiscountVal }
          : undefined;
      const effectiveMode: PaymentMode =
        walletAppliedINR >= payableTotal && payableTotal > 0
          ? 'WALLET'
          : walletAppliedINR > 0
            ? 'SPLIT'
            : paymentMode;
      const paymentsPayload =
        effectiveMode === 'WALLET'
          ? [{ mode: 'WALLET' as PaymentMode, amountINR: payableTotal }]
          : walletAppliedINR > 0
            ? [
                { mode: 'WALLET' as PaymentMode, amountINR: walletAppliedINR },
                ...(paymentMode === 'SPLIT'
                  ? splits.filter((s) => s.mode !== 'WALLET')
                  : [{ mode: paymentMode, amountINR: remainingAfterWallet }]),
              ]
            : paymentMode === 'SPLIT'
              ? splits
              : [{ mode: paymentMode, amountINR: payableTotal }];

      if (editInvoiceId) {
        await api.put(`/billing/invoice/${editInvoiceId}`, {
          paymentMode,
          payments: paymentsPayload,
          amountPaidINR: payableTotal,
          discount: discountPayload,
          customerPhone: customerPhone || '9999999999',
          customerName: customerName.trim() || 'Walk-in Customer',
          customerDob: customerDob ? customerDob.split('/').reverse().join('-') : undefined,
          ...(redeemPoints && +redeemPoints > 0 ? { redeemPoints: +redeemPoints } : {}),
          ...(!customer && referralCode.trim() ? { referralCode: referralCode.trim().toUpperCase() } : {}),
          ...(appliedCoupon?.code ? { couponCode: appliedCoupon.code } : removeAutoCoupon ? { removeAutoCoupon: true } : {}),
          sendWhatsApp,
          items: menuCartItems.map((c) => ({
            menuItemId: c.id,
            name: c.name,
            variantName: c.variantName,
            quantity: c.quantity,
            priceAtOrderTime: c.price,
            gstSlab: c.gstSlab,
          })),
          retailItems: retailCartItems.map((c) => ({
            _id: c.id,
            name: c.name,
            quantity: c.quantity,
            priceAtOrderTime: c.price,
            gstSlab: c.gstSlab,
          })),
        });
        setSearchParams({});
        toast.success('Invoice updated!');
        navigate(`/invoice/${editInvoiceId}`);
      } else {
        const directItems = [
          ...menuCartItems.map((c) => ({
            ...(c.id.startsWith('custom-') ? {} : { menuItemId: c.id }),
            name: c.name,
            variantName: c.variantName,
            quantity: c.quantity,
            priceAtOrderTime: c.price,
            gstSlab: c.gstSlab,
          })),
          ...retailCartItems.map((c) => ({
            retailItemId: c.id,
            isRetailItem: true,
            name: c.name,
            quantity: c.quantity,
            priceAtOrderTime: c.price,
            gstSlab: c.gstSlab,
          })),
        ];

        // Atomic direct billing: creates order + retail deduction + invoice in a single transaction
        // with idempotencyKey protection — never leaves stranded Open orders if payment fails.
        const payRes = await api.post('/billing/direct', {
          orderType: 'TAKEAWAY',
          items: directItems,
          paymentMode: effectiveMode,
          payments: paymentsPayload,
          amountPaidINR: payableTotal,
          ...(walletAppliedINR > 0 ? { walletAmountINR: walletAppliedINR } : {}),
          ...(walletAppliedINR > 0 && walletOtpToken ? { walletOtpToken } : {}),
          discount: discountPayload,
          customerPhone: customerPhone || '9999999999',
          customerName: customerName.trim() || 'Walk-in Customer',
          customerDob: customerDob ? customerDob.split('/').reverse().join('-') : undefined,
          ...(redeemPoints && +redeemPoints > 0 ? { redeemPoints: +redeemPoints } : {}),
          ...(redeemPoints && +redeemPoints > 0 && pointsOtpToken ? { pointsOtpToken } : {}),
          ...(!customer && referralCode.trim() ? { referralCode: referralCode.trim().toUpperCase() } : {}),
          ...(appliedVoucher?.code ? { voucherCode: appliedVoucher.code, removeAutoCoupon: true } : appliedCoupon?.code ? { couponCode: appliedCoupon.code } : removeAutoCoupon ? { removeAutoCoupon: true } : {}),
          ...(!customer && customerPhone.length === 10 && (posConsent.whatsappMarketing || posConsent.whatsappLoyaltyUpdates) ? { consent: posConsent } : {}),
          sendWhatsApp,
          sendToKitchen,
          idempotencyKey: activeTab.idempotencyKey,
        });

        toast.success(`Invoice ${payRes.data.invoice.invoiceNumber || ''} created!`);
        navigate(`/invoice/${payRes.data.invoice._id}`);

        if (tabs.length === 1) {
          const newTab = createEmptyTab();
          setTabs([newTab]);
          setActiveTabId(newTab.id);
        } else {
          const filtered = tabs.filter((t) => t.id !== activeTab.id);
          setTabs(filtered);
          setActiveTabId(filtered[filtered.length - 1].id);
        }
        resetLoyalty();
        resetCoupon();
        resetRewards();
        resetWalletBilling();
      }
    } catch (e: any) {
      console.error('POS error:', e?.response?.data || e);
      const loyaltyMsg = handleLoyaltyApiError(e);
      const errorData = e?.response?.data;
      const errMsg =
        loyaltyMsg ||
        (typeof errorData?.error === 'string'
          ? errorData.error
          : errorData?.message
            ? errorData.message
            : errorData?.error
              ? JSON.stringify(errorData.error)
              : 'Failed to create invoice. Please try again.');
      toast.error(errMsg);
    } finally {
      inFlightRef.current = false;
      setPaying(false);
    }
  }, [
    cart,
    paying,
    splitInvalid,
    splitsTotal,
    payableTotal,
    discountFlat,
    parsedDiscountVal,
    discountType,
    paymentMode,
    splits,
    editInvoiceId,
    customerPhone,
    customerName,
    customerDob,
    sendWhatsApp,
    sendToKitchen,
    tabs,
    activeTab?.id,
    activeTab?.idempotencyKey,
    walletAppliedINR,
    remainingAfterWallet,
    needsOtp,
    walletOtpToken,
    resetWalletBilling,
    navigate,
    setSearchParams,
  ]);

  // ─── Keyboard-First Shortcuts ──────────────────────────────────────────────
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (itemForVariant || showCamera) return;
      const target = e.target as HTMLElement;
      const isSearchFocused = target === searchInputRef.current;
      const isTypingOther =
        !isSearchFocused &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT');

      if (e.key === 'F2' || (e.key === '/' && !isTypingOther && !isSearchFocused)) {
        e.preventDefault();
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
        return;
      }

      if (e.key === 'F4') {
        e.preventDefault();
        const currIdx = tabs.findIndex((t) => t.id === activeTab.id);
        if (e.shiftKey || currIdx === tabs.length - 1) {
          const newTab = createEmptyTab();
          setTabs((prev) => [...prev, newTab]);
          setActiveTabId(newTab.id);
        } else {
          setActiveTabId(tabs[currIdx + 1].id);
        }
        return;
      }

      if (e.key === 'F12') {
        e.preventDefault();
        handleProceed();
        return;
      }

      if (isTypingOther) return;

      if (e.key === 'ArrowDown') {
        if (visibleCatalog.length === 0) return;
        e.preventDefault();
        setHighlightedIdx((i) => Math.min(i + 1, visibleCatalog.length - 1));
        return;
      }

      if (e.key === 'ArrowUp') {
        if (visibleCatalog.length === 0) return;
        e.preventDefault();
        setHighlightedIdx((i) => Math.max(i - 1, 0));
        return;
      }

      if (e.key === 'Enter' && (isSearchFocused || target === document.body)) {
        const picked = visibleCatalog[highlightedIdx];
        if (picked) {
          e.preventDefault();
          if (showRetailTab) {
            addRetailToCart(picked);
          } else if (picked.variants && picked.variants.length > 1) {
            setItemForVariant(picked);
          } else {
            addMenuToCart(picked, 0);
          }
        }
        return;
      }

      if (!isSearchFocused && (e.key === '+' || e.key === '=')) {
        const last = cart[cart.length - 1];
        if (last) {
          e.preventDefault();
          updateQty(last.id, last.type, 1);
        }
        return;
      }

      if (!isSearchFocused && e.key === '-') {
        const last = cart[cart.length - 1];
        if (last) {
          e.preventDefault();
          updateQty(last.id, last.type, -1);
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    itemForVariant,
    showCamera,
    tabs,
    activeTab?.id,
    visibleCatalog,
    highlightedIdx,
    showRetailTab,
    cart,
    addMenuToCart,
    addRetailToCart,
    handleProceed,
  ]);

  if (loading) return <PageLoader message="Loading POS..." />;

  return (
    <div className="flex flex-col lg:flex-row gap-3 sm:gap-4 min-h-[calc(100dvh-72px)] lg:h-[calc(100dvh-88px)] -m-1 sm:-m-2 md:-m-4 p-1 sm:p-2 md:p-4">
      {/* Mobile Menu / Cart Switcher */}
      <div className="lg:hidden grid grid-cols-2 gap-1.5 bg-white p-1 rounded-xl border border-black/[0.06] shadow-apple-sm shrink-0">
        <button
          type="button"
          onClick={() => setMobilePane('menu')}
          className={`py-2 px-3 rounded-lg text-xs font-bold transition-colors ${
            mobilePane === 'menu' ? 'bg-maroon text-white shadow-sm' : 'text-gray-600'
          }`}
        >
          Browse Menu
        </button>
        <button
          type="button"
          onClick={() => setMobilePane('cart')}
          className={`py-2 px-3 rounded-lg text-xs font-bold transition-colors flex items-center justify-center gap-1.5 ${
            mobilePane === 'cart' ? 'bg-maroon text-white shadow-sm' : 'text-gray-600'
          }`}
        >
          <ShoppingCart size={14} />
          <span>Cart ({totalItems})</span>
          {cart.length > 0 && <span className="tabular-nums">· {formatMoney(payableTotal)}</span>}
        </button>
      </div>

      {/* ── Left: Menu + Retail ── */}
      <div className={`${mobilePane === 'menu' ? 'flex' : 'hidden lg:flex'} flex-1 flex-col bg-white rounded-2xl shadow-apple-card border border-black/[0.06] overflow-hidden min-h-0`}>
        <div className="p-4 border-b border-black/[0.06] space-y-3 bg-[#FBFBFD]">
          {/* Customer */}
          <div className="flex flex-wrap sm:flex-nowrap gap-2 relative" ref={suggRef}>
            <input
              type="tel"
              maxLength={10}
              placeholder="Customer Phone"
              value={customerPhone}
              onChange={(e) => {
                const digits = e.target.value.replace(/\D/g, '');
                updateActiveTab({ customerPhone: digits });
                if (digits.length === 10) {
                  lookupCustomer(digits, subtotal).then((found) => {
                    if (found?.name) updateActiveTab({ customerName: found.name });
                  });
                } else {
                  setCustomer(null);
                }
              }}
              className={`flex-1 min-w-[140px] bg-white border rounded-xl px-3.5 py-2 text-sm font-medium text-[#1D1D1F] placeholder-gray-400 focus:ring-2 focus:ring-maroon/30 focus:border-maroon/40 outline-none shadow-apple-sm tabular-nums ${
                customer ? 'border-emerald-400 bg-emerald-50/50' : 'border-black/[0.08]'
              }`}
            />
            <input
              type="text"
              placeholder="Name"
              value={customerName}
              onChange={(e) => {
                const capitalized = e.target.value.replace(/\b\w/g, (c) => c.toUpperCase());
                updateActiveTab({ customerName: capitalized });
              }}
              className="flex-1 sm:flex-none sm:w-1/3 min-w-[120px] bg-white border border-black/[0.08] rounded-xl px-3.5 py-2 text-sm font-medium text-[#1D1D1F] placeholder-gray-400 focus:ring-2 focus:ring-maroon/30 focus:border-maroon/40 outline-none shadow-apple-sm capitalize"
            />
            <input
              type="text"
              maxLength={10}
              placeholder="DD/MM/YYYY"
              value={customerDob}
              onChange={(e) => {
                const digits = e.target.value.replace(/\D/g, '');
                let formatted = '';
                if (digits.length > 0) formatted += digits.substring(0, 2);
                if (digits.length > 2) formatted += '/' + digits.substring(2, 4);
                if (digits.length > 4) formatted += '/' + digits.substring(4, 8);
                updateActiveTab({ customerDob: formatted });
              }}
              className="hidden sm:block w-1/4 bg-white border border-black/[0.08] rounded-xl px-3.5 py-2 text-sm font-medium text-[#1D1D1F] placeholder-gray-400 focus:ring-2 focus:ring-maroon/30 focus:border-maroon/40 outline-none shadow-apple-sm tabular-nums"
            />

            {showSugg && suggestions.length > 0 && !customer && (
              <div
                className="absolute z-50 left-0 right-0 bg-white border shadow-lg rounded-lg overflow-hidden"
                style={{ top: 'calc(100% + 4px)' }}
              >
                {suggestions.map((s: any) => (
                  <button
                    key={s._id}
                    type="button"
                    onMouseDown={(e) => {
                      e.preventDefault();
                      if (s.phone) lookupCustomer(s.phone, subtotal);
                      else setCustomer(s);
                      let dobStr = '';
                      if (s.dob) {
                        const d = new Date(s.dob);
                        dobStr = `${String(d.getDate()).padStart(2, '0')}/${String(
                          d.getMonth() + 1
                        ).padStart(2, '0')}/${d.getFullYear()}`;
                      }
                      updateActiveTab({
                        customerPhone: s.phone || '',
                        customerName: s.name || '',
                        customerDob: dobStr,
                      });
                      setShowSugg(false);
                    }}
                    className="w-full flex items-center justify-between px-3 py-2 text-left hover:bg-gray-50 border-b border-gray-100 last:border-0"
                  >
                    <div className="flex-1 min-w-0">
                      <p className="font-semibold text-sm text-gray-800 truncate">{s.name}</p>
                      <p className="text-xs text-gray-500">{s.phone}</p>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>

          <LoyaltyPanel
            customer={customer}
            customerPhone={customerPhone}
            custLoading={custLoading}
            isLoyaltyEnabled={isLoyaltyEnabled}
            pointValue={pointValue}
            maxRedeemablePoints={maxRedeemablePoints}
            redemptionOtpThresholdPoints={redemptionOtpThresholdPoints}
            pointsOtpToken={pointsOtpToken}
            onPointsOtpTokenChange={setPointsOtpToken}
            earnPreview={earnPreview}
            expiringSoon={expiringSoon}
            redeemPoints={redeemPoints}
            onRedeemPointsChange={setRedeemPoints}
            referralCode={referralCode}
            onReferralCodeChange={setReferralCode}
            loyaltyError={loyaltyError}
            onClearCustomer={() => {
              resetLoyalty();
              setPosConsent({ ...DEFAULT_CONSENT_SELECTION });
              updateActiveTab({ customerPhone: '', customerName: '' });
            }}
          />
          <CustomerSuggestions
            customerId={customer?._id}
            suggestions={nboSuggestions}
            onVoucherIssued={() => lookupCustomer(customerPhone, subtotal)}
          />

          <ConsentCapture
            visible={!customer && customerPhone.length === 10 && !custLoading}
            value={posConsent}
            onChange={setPosConsent}
            compact
          />

          {/* Search + Layout Toggle + Scanner */}
          <div className="flex flex-wrap gap-2 items-center">
            <div className="relative flex-1 min-w-[180px]">
              <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-400" size={17} />
              <input
                ref={searchInputRef}
                type="text"
                placeholder={
                  showRetailTab
                    ? 'Search retail or scan barcode…'
                    : 'Search menu items… (↑↓ + Enter)'
                }
                className="w-full pl-10 pr-16 py-2 border border-black/[0.08] bg-white rounded-xl text-sm font-medium focus:ring-2 focus:ring-maroon/30 focus:border-maroon/40 outline-none shadow-apple-sm"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
              />
              <kbd className="hidden sm:inline-block absolute right-2.5 top-1/2 -translate-y-1/2 text-[11px] font-mono font-bold text-gray-400 bg-black/[0.04] px-1.5 py-0.5 rounded-md border border-black/[0.06]">
                F2
              </kbd>
            </div>

            {/* Grid vs Speed List View Toggle */}
            <div className="flex items-center bg-black/[0.05] rounded-xl p-0.5">
              <button
                type="button"
                onClick={() => setViewMode('grid')}
                className={`p-1.5 rounded-lg text-xs font-semibold flex items-center gap-1 transition-all ${
                  viewMode === 'grid'
                    ? 'bg-white text-[#1D1D1F] shadow-apple-sm'
                    : 'text-gray-500 hover:text-[#1D1D1F]'
                }`}
                title="Grid cards"
              >
                <LayoutGrid size={15} />
              </button>
              <button
                type="button"
                onClick={() => setViewMode('list')}
                className={`p-1.5 rounded-lg text-xs font-semibold flex items-center gap-1 transition-all ${
                  viewMode === 'list'
                    ? 'bg-white text-[#1D1D1F] shadow-apple-sm'
                    : 'text-gray-500 hover:text-[#1D1D1F]'
                }`}
                title="Compact Speed List (image-free)"
              >
                <List size={15} />
                <span className="hidden sm:inline text-[11px] pr-1">Speed</span>
              </button>
            </div>

            <button
              type="button"
              onClick={() => setShowCamera(true)}
              className="px-3 py-2 bg-white border border-gray-200 rounded-lg text-gray-600 hover:bg-gray-50 flex items-center gap-1.5 text-sm font-medium shadow-sm"
              title="Scan barcode with camera"
            >
              <Camera size={18} />
            </button>

            <button
              type="button"
              onClick={() => setShowCustomItemForm(!showCustomItemForm)}
              className={`px-3 py-2 border rounded-lg text-sm font-semibold transition whitespace-nowrap shadow-sm ${
                showCustomItemForm
                  ? 'bg-maroon text-white border-maroon'
                  : 'bg-white hover:bg-gray-50 border-gray-200 text-gray-600'
              }`}
            >
              + Custom
            </button>
          </div>

          <div className="hidden md:flex items-center gap-3 text-[11px] text-gray-400 font-medium">
            <span><kbd className="px-1 bg-white border rounded">F2</kbd> / <kbd className="px-1 bg-white border rounded">/</kbd> Search</span>
            <span><kbd className="px-1 bg-white border rounded">↑↓</kbd> + <kbd className="px-1 bg-white border rounded">Enter</kbd> Add</span>
            <span><kbd className="px-1 bg-white border rounded">+/-</kbd> Qty</span>
            <span><kbd className="px-1 bg-white border rounded">F4</kbd> Next/New Tab</span>
            <span><kbd className="px-1 bg-white border rounded">F12</kbd> Checkout</span>
          </div>

          {showCustomItemForm && (
            <div className="bg-orange-50 border border-orange-200 p-3 rounded-lg flex flex-col gap-2">
              <div className="flex gap-2">
                <input
                  type="text"
                  placeholder="Item name"
                  value={customItemName}
                  onChange={(e) => setCustomItemName(e.target.value)}
                  className="flex-[2] min-w-0 px-2 py-1.5 border border-orange-200 rounded text-sm focus:outline-none focus:border-maroon"
                />
                <input
                  type="number"
                  placeholder={`${currencySymbol} Price`}
                  value={customItemPrice}
                  onChange={(e) => setCustomItemPrice(e.target.value)}
                  className="flex-1 min-w-0 px-2 py-1.5 border border-orange-200 rounded text-sm focus:outline-none focus:border-maroon"
                />
                <select
                  value={customItemGst}
                  onChange={(e) => setCustomItemGst(e.target.value)}
                  className="w-16 px-1 py-1.5 border border-orange-200 rounded text-sm focus:outline-none focus:border-maroon bg-white"
                >
                  {(taxConfig.rates?.length ? taxConfig.rates : [{ rate: 0 }, { rate: 5 }, { rate: 12 }, { rate: 18 }]).map((r) => (
                    <option key={r.rate} value={String(r.rate)}>{r.rate}%</option>
                  ))}
                </select>
              </div>
              <button
                type="button"
                onClick={handleAddCustomItem}
                className="w-full bg-maroon text-white text-sm font-bold py-1.5 rounded hover:bg-opacity-90 transition"
              >
                Add Custom Item
              </button>
            </div>
          )}

          {scanFeedback && (
            <div
              className={`px-3 py-2 rounded-lg text-sm font-semibold flex items-center gap-2 animate-pulse ${
                scanFeedback.ok
                  ? 'bg-green-100 text-green-700 border border-green-200'
                  : 'bg-red-100 text-red-700 border border-red-200'
              }`}
            >
              <ScanLine size={14} />
              {scanFeedback.text}
            </div>
          )}

          {/* Category + Retail tabs */}
          <div className="flex gap-2 overflow-x-auto pb-1 no-scrollbar">
            <button
              type="button"
              onClick={() => {
                setShowRetailTab(false);
                setSelectedCategory('all');
              }}
              className={`whitespace-nowrap px-4 py-1.5 rounded-full text-[13px] font-bold transition-all ${
                !showRetailTab && selectedCategory === 'all'
                  ? 'bg-maroon text-white shadow-apple-sm'
                  : 'bg-white border border-black/[0.07] text-gray-600 hover:bg-black/[0.03]'
              }`}
            >
              All Items
            </button>
            {categories.map((c) => (
              <button
                key={(c as any)._id}
                type="button"
                onClick={() => {
                  setSelectedCategory((c as any)._id);
                  setShowRetailTab(false);
                }}
                className={`whitespace-nowrap px-4 py-1.5 rounded-full text-[13px] font-bold transition-all ${
                  !showRetailTab && selectedCategory === (c as any)._id
                    ? 'bg-maroon text-white shadow-apple-sm'
                    : 'bg-white border border-black/[0.07] text-gray-600 hover:bg-black/[0.03]'
                }`}
              >
                {c.name}
              </button>
            ))}
            <button
              type="button"
              onClick={() => {
                setShowRetailTab(true);
                setSelectedCategory('');
              }}
              className={`whitespace-nowrap px-4 py-1.5 rounded-full text-[13px] font-bold transition-all flex items-center gap-1.5 ${
                showRetailTab
                  ? 'bg-blue-600 text-white shadow-apple-sm'
                  : 'bg-blue-50 border border-blue-200/80 text-blue-700 hover:bg-blue-100'
              }`}
            >
              <ShoppingBag size={13} /> Retail
              {retailItems.length > 0 && (
                <span
                  className={`text-[11px] px-1.5 py-0.5 rounded-full font-bold tabular-nums ${
                    showRetailTab ? 'bg-white text-blue-700' : 'bg-blue-600 text-white'
                  }`}
                >
                  {retailItems.length}
                </span>
              )}
            </button>
          </div>
        </div>

        {/* ── Catalog Area ── */}
        <div className="flex-1 overflow-y-auto p-4 bg-gray-50/50">
          {!showRetailTab ? (
            viewMode === 'list' ? (
              /* ── Image-Free Speed List ── */
              <div className="divide-y divide-gray-100 bg-white border border-gray-200 rounded-xl overflow-hidden">
                {filteredMenu.length === 0 ? (
                  <p className="py-12 text-center text-sm text-gray-400">No menu items match your search</p>
                ) : (
                  filteredMenu.map((item: any, idx: number) => {
                    const isHighlighted = idx === highlightedIdx;
                    return (
                      <div
                        key={item._id}
                        onMouseEnter={() => setHighlightedIdx(idx)}
                        onClick={() => {
                          if (item.variants && item.variants.length > 1) {
                            setItemForVariant(item);
                          } else {
                            addMenuToCart(item, 0);
                          }
                        }}
                        className={`flex items-center justify-between px-3.5 py-2.5 cursor-pointer transition-colors ${
                          isHighlighted ? 'bg-orange-50 ring-1 ring-inset ring-saffron' : 'hover:bg-gray-50'
                        }`}
                      >
                        <div className="flex items-center gap-2.5 min-w-0 flex-1">
                          <div
                            className={`w-3 h-3 border flex items-center justify-center shrink-0 ${
                              item.isVeg ? 'border-green-600' : 'border-red-600'
                            }`}
                          >
                            <div
                              className={`w-1.5 h-1.5 rounded-full ${
                                item.isVeg ? 'bg-green-600' : 'bg-red-600'
                              }`}
                            />
                          </div>
                          <span className="font-semibold text-sm text-gray-900 truncate">
                            {item.name}
                          </span>
                          {item.hindiName && (
                            <span className="hidden sm:inline text-xs text-gray-400 truncate">
                              ({item.hindiName})
                            </span>
                          )}
                          <span className="text-[10px] font-mono text-gray-400 bg-gray-100 px-1.5 py-0.5 rounded shrink-0">
                            {item.gstSlab ?? 0}% {taxConfig.taxLabel || 'Tax'}
                          </span>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0 ml-2">
                          {item.variants.length > 1 ? (
                            item.variants.map((v: any, vIdx: number) => (
                              <button
                                key={vIdx}
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  addMenuToCart(item, vIdx);
                                }}
                                className="px-2 py-1 text-xs font-bold bg-gray-100 hover:bg-maroon hover:text-white rounded-md transition-colors"
                              >
                                {v.name} · {formatMoney(v.specialPriceINR || v.priceINR)}
                              </button>
                            ))
                          ) : (
                            <span className="font-bold text-sm text-gray-900 min-w-[56px] text-right">
                              {formatMoney(item.variants[0]?.specialPriceINR || item.variants[0]?.priceINR)}
                            </span>
                          )}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            ) : (
              /* ── Menu Grid ── */
              <div className="grid grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3">
                {filteredMenu.map((item: any, idx: number) => {
                  const isHighlighted = idx === highlightedIdx && searchQuery.length > 0;
                  return (
                    <div
                      key={item._id}
                      onMouseEnter={() => setHighlightedIdx(idx)}
                      onClick={() => {
                        if (item.variants && item.variants.length > 1) {
                          setItemForVariant(item);
                        } else {
                          addMenuToCart(item, 0);
                        }
                      }}
                      className={`cv-auto bg-white border rounded-2xl p-3 cursor-pointer hover:shadow-apple-card hover:-translate-y-0.5 transition-all flex flex-col ${
                        isHighlighted
                          ? 'border-maroon ring-2 ring-maroon/20 shadow-apple-card'
                          : 'border-black/[0.06] shadow-apple-sm'
                      }`}
                    >
                      {item.imageUrls?.[0] || item.imageUrl ? (
                        <div className="relative mb-3 rounded-xl overflow-hidden ring-1 ring-black/[0.05] aspect-[16/10] bg-gray-50">
                          <img
                            src={getMediaUrl(item.imageUrls?.[0] || item.imageUrl)}
                            alt={item.name}
                            loading="lazy"
                            decoding="async"
                            className="w-full h-full object-cover"
                          />
                          <div
                            className={`absolute top-2 left-2 w-3.5 h-3.5 bg-white/95 rounded border flex items-center justify-center shadow-sm ${
                              item.isVeg ? 'border-emerald-600' : 'border-rose-600'
                            }`}
                          >
                            <div
                              className={`w-1.5 h-1.5 rounded-full ${
                                item.isVeg ? 'bg-emerald-600' : 'bg-rose-600'
                              }`}
                            />
                          </div>
                        </div>
                      ) : (
                        <div className="relative w-full aspect-[16/10] bg-black/[0.03] border border-dashed border-black/[0.08] rounded-xl mb-3 flex items-center justify-center text-gray-300">
                          <ImageIcon size={26} />
                          <div
                            className={`absolute top-2 left-2 w-3.5 h-3.5 bg-white rounded border flex items-center justify-center ${
                              item.isVeg ? 'border-emerald-600' : 'border-rose-600'
                            }`}
                          >
                            <div
                              className={`w-1.5 h-1.5 rounded-full ${
                                item.isVeg ? 'bg-emerald-600' : 'bg-rose-600'
                              }`}
                            />
                          </div>
                        </div>
                      )}
                      <div className="flex justify-between items-start gap-2 mb-1">
                        <h3 className="font-bold text-[#1D1D1F] text-sm leading-snug line-clamp-2">
                          {item.name}
                        </h3>
                        <div className="flex items-center gap-1 shrink-0 tabular-nums">
                          {item.variants[0].specialPriceINR && (
                            <span className="text-xs text-gray-400 line-through">
                              {formatMoney(item.variants[0].priceINR)}
                            </span>
                          )}
                          <span className="font-bold text-[#1D1D1F] text-sm">
                            {formatMoney(item.variants[0].specialPriceINR || item.variants[0].priceINR)}
                          </span>
                        </div>
                      </div>
                      {item.hindiName && <p className="text-xs text-gray-400">{item.hindiName}</p>}
                      {item.variants.length > 1 && (
                        <p className="text-xs text-saffron mt-auto italic">Multiple variants</p>
                      )}
                    </div>
                  );
                })}
              </div>
            )
          ) : (
            <div>
              <div className="flex items-center gap-2 mb-3 text-blue-700">
                <ScanLine size={16} />
                <p className="text-xs font-bold">
                  Hardware scanner active — scan any barcode to add instantly
                </p>
              </div>
              {filteredRetail.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-16 text-gray-400 gap-2">
                  <Package size={40} className="text-gray-200" />
                  <p className="text-sm font-medium">No retail items found</p>
                  <p className="text-xs">
                    Add items in the Retail section or try a different search
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3">
                  {filteredRetail.map((item: any, idx: number) => {
                    const inCart = cart.find((c) => c.id === item._id && c.type === 'retail');
                    const isHighlighted = idx === highlightedIdx && searchQuery.length > 0;
                    return (
                      <div
                        key={item._id}
                        className={`cv-auto bg-white border-2 rounded-xl p-3 cursor-pointer transition-all flex flex-col ${
                          inCart
                            ? 'border-blue-500 bg-blue-50 shadow-md'
                            : isHighlighted
                              ? 'border-maroon shadow-md'
                              : 'border-gray-100 hover:border-blue-300 hover:shadow-md'
                        }`}
                        onClick={() => addRetailToCart(item)}
                      >
                        <div className="flex justify-between items-start mb-2">
                          <span className="text-[10px] bg-blue-100 text-blue-700 px-1.5 py-0.5 rounded font-bold uppercase">
                            {item.category}
                          </span>
                          <span className="font-black text-gray-800 text-sm">
                            {formatMoney(item.priceINR)}
                          </span>
                        </div>
                        <h3 className="font-semibold text-gray-800 text-sm leading-tight mb-1">
                          {item.name}
                        </h3>
                        {item.brand && <p className="text-xs text-gray-400">{item.brand}</p>}
                        {item.barcode && (
                          <p className="text-[10px] font-mono text-gray-300 mt-auto truncate">
                            {item.barcode}
                          </p>
                        )}
                        <div className="mt-2 flex items-center justify-between">
                          <span
                            className={`text-xs font-medium ${
                              item.stock <= item.lowStockAlert ? 'text-red-500' : 'text-green-600'
                            }`}
                          >
                            {item.stock} {item.unit} left
                          </span>
                          {inCart ? (
                            <div
                              className="flex items-center gap-1 bg-blue-600 rounded-lg px-2 py-0.5"
                              onClick={(e) => e.stopPropagation()}
                            >
                              <button
                                type="button"
                                onClick={() => updateQty(item._id, 'retail', -1)}
                                className="text-white"
                              >
                                <Minus size={12} />
                              </button>
                              <span className="text-white text-xs font-black w-4 text-center">
                                {inCart.quantity}
                              </span>
                              <button
                                type="button"
                                onClick={() => updateQty(item._id, 'retail', 1)}
                                className="text-white"
                              >
                                <Plus size={12} />
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              className="w-6 h-6 bg-blue-600 text-white rounded-full flex items-center justify-center hover:bg-blue-700 transition"
                              onClick={(e) => {
                                e.stopPropagation();
                                addRetailToCart(item);
                              }}
                            >
                              <Plus size={12} />
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Mobile Sticky Bottom Cart Pill while browsing menu */}
      {mobilePane === 'menu' && (
        <div className="lg:hidden sticky bottom-2 z-20 px-1 pt-1 pb-safe">
          <button
            type="button"
            onClick={() => setMobilePane('cart')}
            className="w-full py-3 px-4 rounded-2xl bg-gradient-to-r from-maroon to-[#9E2A2B] text-white shadow-apple-float flex items-center justify-between gap-3 active:scale-[0.99] transition-transform"
          >
            <span className="flex items-center gap-2 text-sm font-bold">
              <ShoppingCart size={17} />
              <span>{totalItems === 0 ? 'Cart is empty' : `${totalItems} item${totalItems > 1 ? 's' : ''}`}</span>
            </span>
            <span className="text-sm font-extrabold tabular-nums">
              {cart.length > 0 ? `Review & Pay · ${formatMoney(payableTotal)}` : 'Open Cart →'}
            </span>
          </button>
        </div>
      )}

      {/* ── Right: Cart, Discount, Split Payment & Checkout ── */}
      <div className={`${mobilePane === 'cart' ? 'flex' : 'hidden lg:flex'} w-full lg:w-[390px] flex-col gap-3 flex-1 lg:flex-none lg:h-full lg:max-h-[calc(100dvh-88px)] min-h-0`}>
        {/* Tabs */}
        <div className="flex gap-2 overflow-x-auto pb-1 items-center shrink-0 w-full no-scrollbar">
          {tabs.map((tab, idx) => (
            <div
              key={tab.id}
              onClick={() => setActiveTabId(tab.id)}
              className={`flex items-center gap-2 px-3.5 py-1.5 rounded-full border cursor-pointer whitespace-nowrap transition-all ${
                activeTab.id === tab.id
                  ? 'bg-maroon text-white border-maroon shadow-apple-sm'
                  : 'bg-white text-gray-700 border-black/[0.07] hover:bg-gray-50'
              }`}
            >
              <span className="text-sm font-bold">Order {idx + 1}</span>
              {tab.cart.length > 0 && (
                <span
                  className={`text-xs px-1.5 py-0.5 rounded-full font-bold tabular-nums ${
                    activeTab.id === tab.id ? 'bg-white text-maroon' : 'bg-maroon text-white'
                  }`}
                >
                  {tab.cart.length}
                </span>
              )}
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  if (tabs.length === 1) {
                    const newTab = createEmptyTab();
                    setTabs([newTab]);
                    setActiveTabId(newTab.id);
                  } else {
                    const newTabs = tabs.filter((t) => t.id !== tab.id);
                    setTabs(newTabs);
                    if (activeTab.id === tab.id) setActiveTabId(newTabs[newTabs.length - 1].id);
                  }
                }}
                className="p-0.5 rounded-full hover:bg-black/10 transition-colors ml-0.5"
              >
                <X size={12} />
              </button>
            </div>
          ))}
          <button
            type="button"
            onClick={() => {
              const newTab = createEmptyTab();
              setTabs((prev) => [...prev, newTab]);
              setActiveTabId(newTab.id);
            }}
            className="flex items-center justify-center p-1.5 bg-white border border-dashed border-black/15 rounded-full text-gray-500 hover:text-[#1D1D1F] hover:border-black/30 transition ml-1"
            title="New Invoice Tab (F4)"
          >
            <Plus size={15} />
          </button>
        </div>

        <div className="w-full bg-white rounded-2xl shadow-apple-card border border-black/[0.06] flex flex-col overflow-hidden flex-1 min-h-0">
          <div className="bg-gradient-to-r from-maroon to-[#9E2A2B] text-white px-4 py-3 flex items-center justify-between shrink-0">
            <h2 className="font-bold flex items-center gap-2 text-[15px] tracking-tight">
              <ShoppingCart size={17} /> Current Order
            </h2>
            <div className="flex items-center gap-2">
              <span className="bg-white/20 px-2.5 py-0.5 rounded-full text-xs font-semibold tabular-nums">
                {totalItems} items
              </span>
              {cart.length > 0 && (
                <button
                  type="button"
                  onClick={() => setCart([])}
                  className="bg-white/10 hover:bg-white/20 px-2.5 py-0.5 rounded-full text-xs font-semibold transition"
                >
                  Clear
                </button>
              )}
            </div>
          </div>

          <div className="flex-1 overflow-y-auto p-3 space-y-2">
            {cart.length === 0 ? (
              <div className="h-full flex flex-col items-center justify-center text-gray-400">
                <ShoppingCart size={44} className="mb-2 opacity-20" />
                <p className="text-sm">Cart is empty</p>
                <p className="text-xs mt-1 text-gray-300">Click items or scan barcode to add</p>
              </div>
            ) : (
              <>
                {cart
                  .filter((c) => c.type === 'menu')
                  .map((c) => (
                    <div
                      key={c.id}
                      className="flex justify-between items-center p-2 bg-gray-50 rounded-lg border border-gray-100"
                    >
                      <div className="flex-1 min-w-0 pr-2">
                        <p className="font-semibold text-gray-800 text-sm truncate">{c.name}</p>
                        <p className="text-xs text-gray-500">
                          {formatMoney(c.price)}
                          {c.variantName ? ` · ${c.variantName}` : ''}
                        </p>
                      </div>
                      <div className="flex items-center gap-1.5 bg-white rounded-lg border border-gray-200 p-0.5">
                        <button
                          type="button"
                          onClick={() => updateQty(c.id, 'menu', -1)}
                          className="p-1 hover:bg-gray-100 rounded text-gray-600"
                        >
                          <Minus size={13} />
                        </button>
                        <span className="text-sm font-bold w-4 text-center">{c.quantity}</span>
                        <button
                          type="button"
                          onClick={() => updateQty(c.id, 'menu', 1)}
                          className="p-1 hover:bg-gray-100 rounded text-gray-600"
                        >
                          <Plus size={13} />
                        </button>
                      </div>
                      <div className="w-16 text-right font-bold text-gray-800 text-sm pl-2">
                        {formatMoney(c.price * c.quantity)}
                      </div>
                    </div>
                  ))}

                {cart.filter((c) => c.type === 'retail').length > 0 && (
                  <>
                    <div className="flex items-center gap-2 pt-1">
                      <div className="flex-1 border-t border-dashed border-blue-200" />
                      <span className="text-[10px] font-bold text-blue-600 flex items-center gap-1">
                        <ShoppingBag size={10} /> RETAIL
                      </span>
                      <div className="flex-1 border-t border-dashed border-blue-200" />
                    </div>
                    {cart
                      .filter((c) => c.type === 'retail')
                      .map((c) => (
                        <div
                          key={c.id}
                          className="flex justify-between items-center p-2 bg-blue-50 rounded-lg border border-blue-100"
                        >
                          <div className="flex-1 min-w-0 pr-2">
                            <p className="font-semibold text-gray-800 text-sm truncate">{c.name}</p>
                            <p className="text-xs text-blue-500">
                              {formatMoney(c.price)} · {c.unit}
                            </p>
                          </div>
                          <div className="flex items-center gap-1.5 bg-white rounded-lg border border-blue-200 p-0.5">
                            <button
                              type="button"
                              onClick={() => updateQty(c.id, 'retail', -1)}
                              className="p-1 hover:bg-blue-50 rounded text-blue-600"
                            >
                              <Minus size={13} />
                            </button>
                            <span className="text-sm font-bold w-4 text-center">{c.quantity}</span>
                            <button
                              type="button"
                              onClick={() => updateQty(c.id, 'retail', 1)}
                              className="p-1 hover:bg-blue-50 rounded text-blue-600"
                            >
                              <Plus size={13} />
                            </button>
                          </div>
                          <div className="w-16 text-right font-bold text-blue-700 text-sm pl-2">
                            {formatMoney(c.price * c.quantity)}
                          </div>
                        </div>
                      ))}
                  </>
                )}
              </>
            )}
          </div>

          {/* Checkout Panel */}
          <div className="border-t border-gray-100 bg-gray-50 p-3.5 space-y-2.5 shrink-0">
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
                  lines: cart.map((c) => ({
                    ...(c.type === 'menu' && !c.id.startsWith('custom-') ? { menuItemId: c.id } : {}),
                    name: c.name,
                    quantity: c.quantity,
                    lineTotalINR: +(c.price * c.quantity).toFixed(2),
                  })),
                  subtotalINR: subtotal,
                  customerPhone: customerPhone || undefined,
                  orderType: 'TAKEAWAY',
                  manualDiscountINR: manualDiscountFlat,
                  redeemPoints: redeemPoints ? Number(redeemPoints) : 0,
                });
                if (ok) clearAppliedVoucher();
              }}
              onRemove={clearAppliedCoupon}
            />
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
                  lines: cart.map((c) => ({
                    ...(c.type === 'menu' && !c.id.startsWith('custom-') ? { menuItemId: c.id } : {}),
                    name: c.name,
                    quantity: c.quantity,
                    lineTotalINR: +(c.price * c.quantity).toFixed(2),
                  })),
                  subtotalINR: subtotal,
                  customerPhone: customerPhone || undefined,
                  orderType: 'TAKEAWAY',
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
                const mi = menuItems.find((m) => ((m as any)._id || m.id) === suggested.menuItemId);
                if (mi) {
                  for (let i = 0; i < (suggested.quantity || 1); i++) {
                    addMenuToCart(mi, 0);
                  }
                  toast.success(`Added ${mi.name} to cart — click Apply to validate voucher`);
                } else {
                  toast.warning(`Add ${suggested.name || 'the free item'} to cart first`);
                }
              }}
              onClaimReward={async (rewardId) => {
                if (!customerPhone) return;
                const res = await claimRewardAtPos(rewardId, customerPhone);
                if (res?.voucher) {
                  toast.success(`Claimed voucher ${res.voucher.code}!`);
                  await lookupCustomer(customerPhone, subtotal);
                }
              }}
            />
            <StampProgress stampsPreview={stampsPreview} />

            {/* Discount Toggle & Input */}
            <div>
              <button
                type="button"
                onClick={() => updateActiveTab({ showDiscount: !showDiscount })}
                className="flex items-center gap-1.5 text-xs font-semibold text-gray-600 hover:text-maroon"
              >
                <Tag size={13} /> {showDiscount ? 'Hide Discount' : 'Apply Discount'}
                {discountFlat > 0 && (
                  <span className="text-emerald-700 font-bold">(−{formatMoney(discountFlat)})</span>
                )}
              </button>
              {showDiscount && (
                <div className="flex gap-2 mt-2">
                  <select
                    value={discountType}
                    onChange={(e) =>
                      updateActiveTab({ discountType: e.target.value as 'PERCENT' | 'FLAT' })
                    }
                    className="border border-gray-300 rounded-lg px-2 py-1.5 text-xs bg-white font-semibold"
                  >
                    <option value="PERCENT">% Off</option>
                    <option value="FLAT">{currencySymbol} Flat</option>
                  </select>
                  <input
                    type="number"
                    min="0"
                    max={discountType === 'PERCENT' ? 100 : subtotal}
                    value={discountVal}
                    onChange={(e) => updateActiveTab({ discountVal: e.target.value })}
                    placeholder={discountType === 'PERCENT' ? '0–100%' : `Amount ${currencySymbol}`}
                    className="flex-1 border border-gray-300 rounded-lg px-2.5 py-1.5 text-xs bg-white"
                  />
                </div>
              )}
            </div>

            {/* Totals Breakdown */}
            <div className="pt-2 border-t border-gray-200 space-y-1 text-xs">
              <div className="flex justify-between text-gray-600">
                <span>
                  {taxConfig.mode === 'NONE'
                    ? 'Sub-total'
                    : taxConfig.pricingMode === 'EXCLUSIVE'
                      ? 'Sub-total'
                      : `Sub-total (incl. ${formatMoney(inclusiveGst)} ${taxConfig.taxLabel || 'Tax'})`}
                </span>
                <span className="tabular-nums">{formatMoney(subtotal)}</span>
              </div>
              {taxConfig.pricingMode === 'EXCLUSIVE' && posTaxPreview.totalTax > 0 && (
                <div className="flex justify-between text-gray-600 tabular-nums">
                  <span>{taxConfig.taxLabel || 'Tax'}</span>
                  <span>+{formatMoney(posTaxPreview.totalTax)}</span>
                </div>
              )}
              {posTaxPreview.serviceCharge > 0 && (
                <div className="flex justify-between text-gray-600 tabular-nums">
                  <span>{taxConfig.serviceChargeLabel || 'Service Charge'}</span>
                  <span>+{formatMoney(posTaxPreview.serviceCharge)}</span>
                </div>
              )}
              {discountFlat > 0 && (
                <div className="flex justify-between text-emerald-700 font-semibold tabular-nums">
                  <span>Discount</span>
                  <span>−{formatMoney(discountFlat)}</span>
                </div>
              )}
              {roundOff !== 0 && (
                <div className="flex justify-between text-gray-400 tabular-nums">
                  <span>Round-off</span>
                  <span>
                    {roundOff >= 0 ? '+' : '−'}{formatMoney(Math.abs(roundOff))}
                  </span>
                </div>
              )}
              <div className="flex justify-between text-[17px] font-bold tracking-tight text-maroon pt-1 tabular-nums">
                <span>Payable Total</span>
                <span>{formatMoney(payableTotal)}</span>
              </div>
              {walletAppliedINR > 0 && (
                <>
                  <div className="flex justify-between text-emerald-700 font-semibold tabular-nums">
                    <span>Store Wallet</span>
                    <span>−{formatMoney(walletAppliedINR)}</span>
                  </div>
                  <div className="flex justify-between text-gray-900 font-bold tabular-nums">
                    <span>Balance Due</span>
                    <span>{formatMoney(remainingAfterWallet)}</span>
                  </div>
                </>
              )}
            </div>

            {!editInvoiceId && (
              <WalletPanel
                walletSummary={walletSummary}
                customerPhone={customerPhone}
                billTotalINR={payableTotal}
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
                onToggleUseWallet={(en) => toggleUseWallet(en, payableTotal)}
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
            )}

            <WalletTopupDialog
              open={showWalletTopup}
              customerPhone={customerPhone}
              customerName={customerName}
              plans={topupPlans}
              onClose={() => setShowWalletTopup(false)}
              onSuccess={async () => {
                toast.success('Wallet topped up!');
                if (customerPhone) await lookupCustomer(customerPhone, subtotal);
              }}
            />

            {/* Send to Kitchen Toggle (persisted forever per user & device) */}
            {!editInvoiceId && (
              <div className="flex items-center justify-between px-1 py-0.5 rounded-lg">
                <div className="min-w-0 pr-2">
                  <span className="text-xs font-semibold text-gray-700 flex items-center gap-1.5">
                    <ChefHat size={15} className={sendToKitchen ? 'text-orange-600' : 'text-gray-400'} />
                    Send to Kitchen (KDS)
                    <span
                      className={`text-[10px] font-bold px-1.5 py-0.5 rounded-full ${
                        sendToKitchen ? 'bg-orange-100 text-orange-700' : 'bg-gray-100 text-gray-500'
                      }`}
                    >
                      {sendToKitchen ? 'ON' : 'OFF'}
                    </span>
                  </span>
                  <p className="text-[10px] text-gray-400 leading-tight mt-0.5">
                    {sendToKitchen ? 'Invoices push KOT to kitchen display' : 'Direct invoices skip kitchen display'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={toggleSendToKitchen}
                  aria-label="Toggle Send to Kitchen"
                  className={`w-10 h-5 rounded-full p-0.5 shrink-0 transition-colors duration-200 ${
                    sendToKitchen ? 'bg-orange-500' : 'bg-gray-300'
                  }`}
                >
                  <div
                    className={`w-4 h-4 bg-white rounded-full shadow-sm transition-transform duration-200 ${
                      sendToKitchen ? 'translate-x-5' : 'translate-x-0'
                    }`}
                  />
                </button>
              </div>
            )}

            {/* WhatsApp Receipt Toggle */}
            <div className="flex items-center justify-between px-1">
              <span className="text-xs font-semibold text-gray-700 flex items-center gap-1.5">
                <span className="text-green-600 text-base">📱</span> WhatsApp Receipt
              </span>
              <button
                type="button"
                onClick={() => updateActiveTab({ sendWhatsApp: !sendWhatsApp })}
                className={`w-10 h-5 rounded-full p-0.5 transition-colors duration-200 ${
                  sendWhatsApp ? 'bg-green-500' : 'bg-gray-300'
                }`}
              >
                <div
                  className={`w-4 h-4 bg-white rounded-full shadow-sm transition-transform duration-200 ${
                    sendWhatsApp ? 'translate-x-5' : 'translate-x-0'
                  }`}
                />
              </button>
            </div>

            {/* Payment Mode Grid */}
            <div className="grid grid-cols-3 sm:grid-cols-5 gap-1.5 sm:gap-1">
              {(['CASH', 'UPI', 'CARD', 'SPLIT', 'ADVANCE'] as const).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setPaymentMode(mode)}
                  className={`py-1.5 rounded-lg text-[11px] font-bold border transition-colors flex items-center justify-center gap-0.5 ${
                    paymentMode === mode
                      ? mode === 'CASH'
                        ? 'bg-green-600 text-white border-green-700'
                        : mode === 'UPI'
                          ? 'bg-blue-600 text-white border-blue-700'
                          : mode === 'CARD'
                            ? 'bg-purple-600 text-white border-purple-700'
                            : mode === 'SPLIT'
                              ? 'bg-amber-600 text-white border-amber-700'
                              : 'bg-teal-600 text-white border-teal-700'
                      : 'bg-white text-gray-600 border-gray-200 hover:border-gray-300'
                  }`}
                >
                  {mode === 'SPLIT' && <Split size={10} />}
                  {mode === 'ADVANCE' ? 'Bal' : mode}
                </button>
              ))}
            </div>

            {/* Split Payment Rows */}
            {paymentMode === 'SPLIT' && (
              <div className="bg-white border border-amber-200 rounded-lg p-2.5 space-y-2">
                {splits.map((sp, i) => (
                  <div key={i} className="flex gap-1.5 items-center">
                    <select
                      value={sp.mode}
                      onChange={(e) =>
                        updateActiveTab({
                          splits: splits.map((s, idx) =>
                            idx === i ? { ...s, mode: e.target.value as any } : s
                          ),
                        })
                      }
                      className="border border-gray-300 rounded px-1.5 py-1 text-xs bg-white"
                    >
                      <option value="CASH">Cash</option>
                      <option value="UPI">UPI</option>
                      <option value="CARD">Card</option>
                    </select>
                    <input
                      type="number"
                      min="0"
                      value={sp.amountINR || ''}
                      placeholder={`${currencySymbol} Amt`}
                      onChange={(e) =>
                        updateActiveTab({
                          splits: splits.map((s, idx) =>
                            idx === i ? { ...s, amountINR: Number(e.target.value) || 0 } : s
                          ),
                        })
                      }
                      className="flex-1 border border-gray-300 rounded px-2 py-1 text-xs"
                    />
                    {splits.length > 1 && (
                      <button
                        type="button"
                        onClick={() =>
                          updateActiveTab({ splits: splits.filter((_, idx) => idx !== i) })
                        }
                        className="text-red-400 hover:text-red-600 px-1"
                      >
                        <X size={13} />
                      </button>
                    )}
                  </div>
                ))}
                <div className="flex items-center justify-between text-xs pt-0.5">
                  <button
                    type="button"
                    onClick={() =>
                      updateActiveTab({
                        splits: [
                          ...splits,
                          { mode: 'UPI', amountINR: Math.max(0, remainingAfterWallet - splitsTotal) },
                        ],
                      })
                    }
                    className="text-maroon font-semibold hover:underline"
                  >
                    + Add Split
                  </button>
                  <span
                    className={`font-bold ${
                      splitsTotal === remainingAfterWallet ? 'text-emerald-600' : 'text-red-600'
                    }`}
                  >
                    {formatMoney(splitsTotal)} / {formatMoney(remainingAfterWallet)}
                  </span>
                </div>
              </div>
            )}

            <button
              type="button"
              onClick={handleProceed}
              disabled={cart.length === 0 || paying || splitInvalid}
              className="w-full py-3.5 bg-maroon hover:bg-maroon/90 text-white font-bold text-base tracking-tight rounded-xl shadow-apple-sm disabled:opacity-50 flex items-center justify-center gap-2 transition-all active:scale-[0.98] tabular-nums"
            >
              {paying ? <Loader2 size={18} className="animate-spin" /> : null}
              {paying
                ? 'Processing...'
                : editInvoiceId
                  ? `Update Invoice · ${formatMoney(payableTotal)}`
                  : `Create Invoice · ${formatMoney(payableTotal)}`}
            </button>
          </div>
        </div>
      </div>

      {showCamera && (
        <Suspense fallback={null}>
          <CameraScanner
            title="Scan Retail Barcode"
            onScan={(barcode) => {
              handleBarcodeScan(barcode);
              setShowCamera(false);
            }}
            onClose={() => setShowCamera(false)}
          />
        </Suspense>
      )}

      {itemForVariant && (
        <div className="fixed inset-0 bg-black/25 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-white/95 backdrop-blur-2xl rounded-2xl shadow-apple-float ring-1 ring-black/[0.08] w-full max-w-md p-5 animate-fadeIn">
            <div className="flex justify-between items-center mb-4">
              <h3 className="text-lg font-bold text-gray-800">Choose Variant</h3>
              <button
                type="button"
                onClick={() => setItemForVariant(null)}
                className="text-gray-400 hover:text-gray-600"
              >
                <X size={20} />
              </button>
            </div>
            <div className="mb-4 flex items-center gap-3">
              {itemForVariant.imageUrls?.[0] || itemForVariant.imageUrl ? (
                <img
                  src={getMediaUrl(itemForVariant.imageUrls?.[0] || itemForVariant.imageUrl)}
                  alt={itemForVariant.name}
                  className="w-16 h-16 object-cover rounded-lg border border-gray-100"
                />
              ) : (
                <div className="w-16 h-16 bg-gray-50 border border-dashed border-gray-200 rounded-lg flex items-center justify-center text-gray-300">
                  <ImageIcon size={20} />
                </div>
              )}
              <div>
                <p className="font-bold text-gray-800">{itemForVariant.name}</p>
                {itemForVariant.hindiName && (
                  <p className="text-xs text-gray-500">{itemForVariant.hindiName}</p>
                )}
              </div>
            </div>
            <div className="space-y-2 max-h-[400px] overflow-y-auto">
              {itemForVariant.variants.map((v: any, idx: number) => (
                <button
                  key={idx}
                  type="button"
                  onClick={() => {
                    addMenuToCart(itemForVariant, idx);
                    setItemForVariant(null);
                  }}
                  className="w-full flex items-center justify-between p-3 border border-gray-200 rounded-lg hover:border-maroon hover:bg-red-50 transition-all text-left"
                >
                  <span className="font-semibold text-sm text-gray-800">{v.name}</span>
                  <div className="text-right">
                    {v.specialPriceINR && v.specialPriceINR < v.priceINR ? (
                      <>
                        <span className="text-xs text-gray-400 line-through mr-1.5">
                          {formatMoney(v.priceINR)}
                        </span>
                        <span className="font-bold text-maroon">{formatMoney(v.specialPriceINR)}</span>
                      </>
                    ) : (
                      <span className="font-bold text-gray-800">{formatMoney(v.priceINR)}</span>
                    )}
                  </div>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
