import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
    ActivityIndicator,
    Alert,
    FlatList,
    KeyboardAvoidingView,
    Modal,
    Platform,
    ScrollView,
    Share,
    StyleSheet,
    Switch,
    Text,
    TextInput,
    TouchableOpacity,
    View,
} from 'react-native';
import ReactNativeHapticFeedback from 'react-native-haptic-feedback';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Endpoints } from '../constants/api';
import { SocketEvents } from '../constants/socketEvents';
import { Colors, FontSize, Radius, Shadows, Spacing } from '../constants/theme';
import { AppleColors, AppleRadius, AppleShadows } from '../constants/appleTheme';
import { useInventory } from '../hooks/useInventory';
import { api } from '../services/api';
import { onSocketEvent } from '../services/socket';
import { useAuthStore } from '../store/authStore';
import { useBranchStore } from '../store/branchStore';
import { useMenuStore } from '../store/menuStore';
import { usePrintBridgeStore, type RemotePrintResult } from '../store/printBridgeStore';
import { AppIcon } from './AppIcon';
import QRScanner from './QRScanner';
import {
    PrinterBridgeOverlay,
    PrinterStatusIconButton,
    PrintViaWebToggle,
} from './PrinterBridgeControl';
import {
    ConsentCapture,
    LoyaltyPanel,
    OffersPanel,
    Permission,
    StampsLine,
    SuggestionChips,
    WalletPanel,
    clearBillOffersTab,
    friendlyErrorMessage,
    settleDirectBill,
    settleOrderBill,
    useBillOffers,
    useCanAny,
    useCapabilities,
} from '../loyalty';
import { MenuItem, UserRole } from '../types';
import {
    formatMoney,
    formatOutletDateTime,
    getMobileCurrencyMeta,
    getMobileCurrencySymbol,
    getMobileTaxConfig,
    inrFormat,
} from '../utils/formatters';
import { isValidIndianPhone } from '../utils/validators';

// ─── Types ───────────────────────────────────────────────────────────────────

interface RetailItem {
    id: string;
    _id?: string;
    name: string;
    category?: string;
    brand?: string;
    barcode?: string;
    sku?: string;
    priceINR: number;
    stock: number;
    lowStockAlert?: number;
    unit?: string;
    gstSlab?: number;
    isActive?: boolean;
}

interface CartItem {
    key: string;
    id: string; // menuItemId / retailItemId / custom-*
    type: 'menu' | 'retail';
    isCustom?: boolean;
    name: string;
    variantName?: string;
    price: number;
    quantity: number;
    gstSlab: 0 | 5 | 12 | 18;
    unit?: string;
    maxStock?: number;
}

type PosPaymentMode = 'CASH' | 'UPI' | 'CARD' | 'SPLIT' | 'ADVANCE';
type SplitMode = 'CASH' | 'UPI' | 'CARD' | 'ADVANCE';

interface SplitRow {
    mode: SplitMode;
    amountINR: number;
}

interface CRMCustomer {
    _id?: string;
    id?: string;
    name: string;
    phone: string;
    dob?: string;
    tier?: string;
    loyaltyPoints?: number;
    totalVisits?: number;
    totalSpend?: number;
}

interface POSTab {
    id: string;
    cart: CartItem[];
    customerPhone: string;
    customerName: string;
    customerDob: string;
    customer: CRMCustomer | null;
    pointValue: number;
    minRedeemPoints: number;
    tierDiscountPct: number;
    applyTierDiscount: boolean;
    redeemPoints: string;
    paymentMode: PosPaymentMode;
    splits: SplitRow[];
    cashReceived: string;
    discountType: 'PERCENT' | 'FLAT';
    discountVal: string;
    showDiscount: boolean;
    sendWhatsApp: boolean;
    pendingOrderId: string | null;
    editingInvoiceId: string | null;
    idempotencyKey: string;
}

interface CreatedInvoice {
    _id?: string;
    id?: string;
    orderId?: string;
    invoiceNumber: string;
    tableNumber?: string;
    waiterName?: string;
    orderType?: string;
    lineItems: Array<{
        name: string;
        variantName?: string;
        quantity: number;
        unitPrice: number;
        gstSlab: number;
        lineTotal: number;
    }>;
    subtotalINR: number;
    gstBreakup: Array<{
        slab: number;
        taxableAmount: number;
        cgst: number;
        sgst: number;
        total?: number;
    }>;
    totalGSTINR: number;
    discount?: {
        type: string;
        value: number;
        flatAmount: number;
    };
    roundOff?: number;
    grandTotalINR: number;
    payments?: Array<{ mode: string; amountINR: number }>;
    paymentMode: string;
    amountPaidINR?: number;
    changeINR?: number;
    totalInWords?: string;
    customerPhone?: string;
    customerName?: string;
    createdAt?: string;
}

interface RestaurantPrintInfo {
    name?: string;
    address?: string;
    contactNumber?: string;
    gstin?: string;
    fssaiNumber?: string;
    upiId?: string;
}

interface NewBillModalProps {
    visible: boolean;
    onClose: () => void;
    onInvoiceCompleted?: () => void;
}

const VALID_SLABS = new Set([0, 5, 12, 18]);

function sanitizeSlab(slab?: number): 0 | 5 | 12 | 18 {
    const n = Number(slab ?? 0);
    return (VALID_SLABS.has(n) ? n : 0) as 0 | 5 | 12 | 18;
}

function createIdempotencyKey(): string {
    return `mob_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

function createEmptyTab(): POSTab {
    return {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        cart: [],
        customerPhone: '',
        customerName: '',
        customerDob: '',
        customer: null,
        pointValue: 1,
        minRedeemPoints: 0,
        tierDiscountPct: 0,
        applyTierDiscount: false,
        redeemPoints: '',
        paymentMode: 'CASH',
        splits: [],
        cashReceived: '',
        discountType: 'PERCENT',
        discountVal: '',
        showDiscount: false,
        sendWhatsApp: true,
        pendingOrderId: null,
        editingInvoiceId: null,
        idempotencyKey: createIdempotencyKey(),
    };
}

function formatDateDisplay(dateValue?: string | Date): string {
    if (!dateValue) return '';
    const d = new Date(dateValue);
    if (isNaN(d.getTime())) return '';
    return `${String(d.getUTCDate()).padStart(2, '0')}/${String(d.getUTCMonth() + 1).padStart(2, '0')}/${d.getUTCFullYear()}`;
}

function parseDobToIso(dob: string): { valid: boolean; iso?: string } {
    const trimmed = dob.trim();
    if (!trimmed) return { valid: true, iso: undefined };
    const match = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(trimmed);
    if (!match) return { valid: false };
    const day = Number(match[1]);
    const month = Number(match[2]);
    const year = Number(match[3]);
    const nowYear = new Date().getFullYear();
    if (year < 1900 || year > nowYear || month < 1 || month > 12 || day < 1 || day > 31) {
        return { valid: false };
    }
    const testDate = new Date(Date.UTC(year, month - 1, day));
    if (
        testDate.getUTCFullYear() !== year ||
        testDate.getUTCMonth() !== month - 1 ||
        testDate.getUTCDate() !== day
    ) {
        return { valid: false };
    }
    return {
        valid: true,
        iso: `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
    };
}

function capitalizeWords(input: string): string {
    return input.replace(/\b\w/g, (c) => c.toUpperCase());
}

function haptic(type: 'selection' | 'impactLight' | 'notificationSuccess' = 'impactLight') {
    ReactNativeHapticFeedback.trigger(type, {
        enableVibrateFallback: false,
        ignoreAndroidSystemSettings: false,
    });
}

// ─── Component ───────────────────────────────────────────────────────────────

export default function NewBillModal({
    visible,
    onClose,
    onInvoiceCompleted,
}: NewBillModalProps) {
    const insets = useSafeAreaInsets();
    const user = useAuthStore((s) => s.user);
    const branches = useBranchStore((s) => s.branches);
    const selectedBranchId = useBranchStore((s) => s.selectedBranchId);
    const getActiveBranchId = useBranchStore((s) => s.getActiveBranchId);
    const { categories, items: menuItems, fetchMenu, isLoading: menuLoading } = useMenuStore();
    const { refreshInventory } = useInventory();

    const canApplyDiscount = useMemo(() => {
        if (!user) return false;
        if (user.role === UserRole.SUPER_OWNER || user.role === UserRole.OWNER) return true;
        return Array.isArray(user.permissions) && user.permissions.includes('APPLY_DISCOUNT');
    }, [user]);
    const capabilities = useCapabilities();
    const canIssueManualVoucher = useCanAny([
        Permission.LOYALTY_MANAGE,
        Permission.SETTINGS_MANAGE,
    ]);

    const [tabs, setTabs] = useState<POSTab[]>(() => [createEmptyTab()]);
    const [activeTabId, setActiveTabId] = useState<string>(() => '');
    const activeTab = useMemo(
        () => tabs.find((t) => t.id === activeTabId) || tabs[0],
        [tabs, activeTabId],
    );

    useEffect(() => {
        if (!activeTabId && tabs[0]) setActiveTabId(tabs[0].id);
    }, [activeTabId, tabs]);

    const updateActiveTab = useCallback(
        (updates: Partial<POSTab>) => {
            setTabs((prev) =>
                prev.map((t) =>
                    t.id === activeTab.id
                        ? {
                              ...t,
                              ...updates,
                              ...(updates.cart
                                  ? { idempotencyKey: createIdempotencyKey() }
                                  : {}),
                          }
                        : t,
                ),
            );
        },
        [activeTab?.id],
    );

    const [catalogTab, setCatalogTab] = useState<'MENU' | 'RETAIL' | 'BILL'>('MENU');
    const [viewMode, setViewMode] = useState<'cards' | 'speed'>('speed');
    const [selectedCatId, setSelectedCatId] = useState<string | null>(null);
    const [searchQuery, setSearchQuery] = useState('');
    const [retailItems, setRetailItems] = useState<RetailItem[]>([]);
    const [retailLoading, setRetailLoading] = useState(false);
    const [showBarcodeScanner, setShowBarcodeScanner] = useState(false);
    const [barcodeLookingUp, setBarcodeLookingUp] = useState(false);
    const [scanFeedback, setScanFeedback] = useState<{ text: string; ok: boolean } | null>(null);
    const scanFeedbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

    // Modals
    const [variantItem, setVariantItem] = useState<MenuItem | null>(null);
    const [showCustomModal, setShowCustomModal] = useState(false);
    const [customName, setCustomName] = useState('');
    const [customPrice, setCustomPrice] = useState('');
    const [customGst, setCustomGst] = useState<0 | 5 | 12 | 18>(0);

    const [showCheckoutSheet, setShowCheckoutSheet] = useState(false);
    const [submitting, setSubmitting] = useState(false);
    const inFlightRef = useRef(false);

    // Persistent "Send to Kitchen" preference (saved per device + synced to user profile)
    const kitchenPrefKey = `@bhojantech/pos_send_to_kitchen_${user?.id || 'default'}`;
    const [sendToKitchen, setSendToKitchen] = useState<boolean>(() =>
        Boolean(user?.posSendToKitchen),
    );
    const sendToKitchenRef = useRef(sendToKitchen);
    const userTouchedKitchenPrefRef = useRef(false);

    useEffect(() => {
        sendToKitchenRef.current = sendToKitchen;
    }, [sendToKitchen]);

    useEffect(() => {
        let active = true;
        userTouchedKitchenPrefRef.current = false;
        (async () => {
            try {
                const stored = await AsyncStorage.getItem(kitchenPrefKey);
                if (active && stored !== null && !userTouchedKitchenPrefRef.current) {
                    const next = stored === 'true';
                    sendToKitchenRef.current = next;
                    setSendToKitchen(next);
                }
            } catch { /* ignore */ }
            if (visible) {
                try {
                    const prefs = await api<{ posSendToKitchen?: boolean }>(
                        Endpoints.AUTH_PREFERENCES,
                    );
                    if (
                        active &&
                        !userTouchedKitchenPrefRef.current &&
                        typeof prefs?.posSendToKitchen === 'boolean'
                    ) {
                        sendToKitchenRef.current = prefs.posSendToKitchen;
                        setSendToKitchen(prefs.posSendToKitchen);
                        await AsyncStorage.setItem(
                            kitchenPrefKey,
                            String(prefs.posSendToKitchen),
                        );
                        useAuthStore
                            .getState()
                            .updateUserPreferences({ posSendToKitchen: prefs.posSendToKitchen });
                    }
                } catch { /* offline / transient */ }
            }
        })();
        return () => {
            active = false;
        };
    }, [visible, kitchenPrefKey]);

    const handleToggleSendToKitchen = useCallback(
        async (next: boolean) => {
            haptic('selection');
            userTouchedKitchenPrefRef.current = true;
            sendToKitchenRef.current = next;
            setSendToKitchen(next);
            try {
                await AsyncStorage.setItem(kitchenPrefKey, String(next));
            } catch { /* ignore */ }
            useAuthStore.getState().updateUserPreferences({ posSendToKitchen: next });
            api(Endpoints.AUTH_PREFERENCES, {
                method: 'PUT',
                body: { posSendToKitchen: next },
            }).catch(() => { /* ignore if offline */ });
        },
        [kitchenPrefKey],
    );

    // Customer CRM autocomplete
    const [suggestions, setSuggestions] = useState<CRMCustomer[]>([]);
    const [showSugg, setShowSugg] = useState(false);
    const justSelectedRef = useRef(false);

    // Post-creation Invoice Receipt modal
    const [receiptInvoice, setReceiptInvoice] = useState<CreatedInvoice | null>(null);
    const [restaurantPrintInfo, setRestaurantPrintInfo] = useState<RestaurantPrintInfo | null>(null);
    const [localPrintSheetOpen, setLocalPrintSheetOpen] = useState(false);
    const [printNotice, setPrintNotice] = useState<RemotePrintResult | null>(null);
    const [printingViaWeb, setPrintingViaWeb] = useState(false);

    const triggerWebPrintIfNeeded = useCallback(async (invoiceId?: string | null) => {
        if (!invoiceId) return;
        const pb = usePrintBridgeStore.getState();
        if (!pb.printViaWebEnabled || !pb.paired) {
            setPrintNotice(null);
            return;
        }
        setPrintingViaWeb(true);
        try {
            const res = await pb.printInvoiceViaWeb(invoiceId);
            setPrintNotice(res);
        } finally {
            setPrintingViaWeb(false);
        }
    }, []);

    const handleManualWebPrint = useCallback(async () => {
        const invId = receiptInvoice?._id || receiptInvoice?.id;
        if (!invId) return;
        const pb = usePrintBridgeStore.getState();
        if (!pb.paired) {
            setLocalPrintSheetOpen(true);
            return;
        }
        haptic('selection');
        setPrintingViaWeb(true);
        try {
            const res = await pb.printInvoiceViaWeb(invId);
            setPrintNotice(res);
            if (!res.success && res.errorMessage) {
                Alert.alert('Print Failed', res.errorMessage);
            } else if (res.success) {
                haptic('notificationSuccess');
            }
        } finally {
            setPrintingViaWeb(false);
        }
    }, [receiptInvoice]);
    const [resendingWA, setResendingWA] = useState(false);

    const fetchRetail = useCallback(async () => {
        setRetailLoading(true);
        try {
            const res = await api<RetailItem[]>(Endpoints.RETAIL_ITEMS);
            setRetailItems(
                Array.isArray(res)
                    ? res
                          .filter((r) => r.isActive !== false)
                          .map((r) => ({ ...r, id: r.id || r._id || '' }))
                    : [],
            );
        } catch {
            // Keep existing list on transient failure
        } finally {
            setRetailLoading(false);
        }
    }, []);

    useEffect(() => {
        if (!visible) return;
        fetchMenu();
        fetchRetail();
    }, [visible, selectedBranchId, fetchMenu, fetchRetail]);

    // Real-time Web <-> Mobile catalog & order sync while modal is open
    useEffect(() => {
        if (!visible) return;
        let timer: ReturnType<typeof setTimeout> | null = null;
        const refreshCatalog = () => {
            if (timer) clearTimeout(timer);
            timer = setTimeout(() => {
                fetchMenu();
                fetchRetail();
            }, 600);
        };
        const unsubMenu = onSocketEvent(SocketEvents.MENU_UPDATE, refreshCatalog);
        const unsubOrder = onSocketEvent(SocketEvents.ORDER_UPDATE, refreshCatalog);
        return () => {
            if (timer) clearTimeout(timer);
            unsubMenu();
            unsubOrder();
        };
    }, [visible, fetchMenu, fetchRetail]);

    // Debounced customer suggestions
    useEffect(() => {
        if (!visible || activeTab.customer || justSelectedRef.current) return;
        const q = activeTab.customerPhone.trim() || activeTab.customerName.trim();
        if (q.length < 2) {
            setSuggestions([]);
            setShowSugg(false);
            return;
        }
        const timer = setTimeout(async () => {
            try {
                const res = await api<any>(
                    `${Endpoints.CUSTOMERS}?q=${encodeURIComponent(q)}&limit=6`,
                );
                const list: CRMCustomer[] = Array.isArray(res)
                    ? res
                    : Array.isArray(res?.customers)
                      ? res.customers
                      : [];
                setSuggestions(list);
                setShowSugg(list.length > 0);
            } catch {
                setSuggestions([]);
                setShowSugg(false);
            }
        }, 300);
        return () => clearTimeout(timer);
    }, [visible, activeTab.customerPhone, activeTab.customerName, activeTab.customer]);

    // Full CRM lookup when phone reaches 10 valid Indian digits
    const lookupCustomerCRM = useCallback(
        async (phone: string) => {
            if (!isValidIndianPhone(phone)) {
                updateActiveTab({
                    customer: null,
                    tierDiscountPct: 0,
                    applyTierDiscount: false,
                    redeemPoints: '',
                });
                return;
            }
            try {
                const res = await api<any>(Endpoints.BILLING_CUSTOMER(phone));
                if (res?.found && res?.customer) {
                    updateActiveTab({
                        customer: res.customer,
                        customerName: res.customer.name || activeTab.customerName,
                        customerDob: res.customer.dob
                            ? formatDateDisplay(res.customer.dob)
                            : activeTab.customerDob,
                        pointValue: Number(res.pointsPerRupeeRedemption) || 1,
                        minRedeemPoints: Number(res.minimumRedemptionPoints) || 0,
                        tierDiscountPct: Number(res.tierDiscountPercent) || 0,
                    });
                }
            } catch {
                // 404 = new customer, not an error
                updateActiveTab({ customer: null, tierDiscountPct: 0, applyTierDiscount: false });
            }
        },
        [activeTab.customerName, activeTab.customerDob, updateActiveTab],
    );

    const handlePhoneChange = (raw: string) => {
        const cleaned = raw.startsWith('+')
            ? '+' + raw.slice(1).replace(/\D/g, '').slice(0, 15)
            : raw.replace(/\D/g, '').slice(0, 15);
        updateActiveTab({
            customerPhone: cleaned,
            customer: null,
            tierDiscountPct: 0,
            applyTierDiscount: false,
            redeemPoints: '',
        });
        billOffers.setCustomer(cleaned);
        if (cleaned.length >= 7 && isValidIndianPhone(cleaned)) {
            lookupCustomerCRM(cleaned);
        }
    };

    const handleSelectSuggestion = (s: CRMCustomer) => {
        justSelectedRef.current = true;
        setShowSugg(false);
        setSuggestions([]);
        updateActiveTab({
            customerPhone: s.phone || '',
            customerName: s.name || '',
            customerDob: s.dob ? formatDateDisplay(s.dob) : '',
            customer: s,
        });
        if (s.phone) {
            billOffers.setCustomer(s.phone, s.name);
        }
        if (s.phone && isValidIndianPhone(s.phone)) {
            lookupCustomerCRM(s.phone);
        }
        setTimeout(() => {
            justSelectedRef.current = false;
        }, 500);
    };

    // ─── Cart Actions ────────────────────────────────────────────────────────

    const addMenuToCart = (item: MenuItem, variantIdx = 0) => {
        const variant = item.variants?.[variantIdx] || item.variants?.[0];
        if (!variant) return;
        const variantName = variant.name && variant.name !== 'Regular' ? variant.name : undefined;
        const unitPrice = Number(variant.specialPriceINR || variant.priceINR) || 0;
        const key = `menu:${item.id}:${variantName || 'Regular'}`;
        haptic('selection');

        setTabs((prev) =>
            prev.map((t) => {
                if (t.id !== activeTab.id) return t;
                const existing = t.cart.find((c) => c.key === key);
                const nextCart = existing
                    ? t.cart.map((c) =>
                          c.key === key
                              ? { ...c, quantity: Math.min(100, c.quantity + 1) }
                              : c,
                      )
                    : [
                          ...t.cart,
                          {
                              key,
                              id: item.id,
                              type: 'menu' as const,
                              name: item.name,
                              variantName,
                              price: unitPrice,
                              quantity: 1,
                              gstSlab: sanitizeSlab(item.gstSlab),
                          },
                      ];
                return { ...t, cart: nextCart, pendingOrderId: null };
            }),
        );
    };

    const getTotalRetailQtyAcrossTabs = useCallback(
        (retailId: string) => {
            const key = `retail:${retailId}`;
            return tabs.reduce((sum, tab) => {
                const match = tab.cart.find((c) => c.key === key);
                return sum + (match ? match.quantity : 0);
            }, 0);
        },
        [tabs],
    );

    const showTransientScanFeedback = useCallback((text: string, ok: boolean) => {
        setScanFeedback({ text, ok });
        if (scanFeedbackTimerRef.current) clearTimeout(scanFeedbackTimerRef.current);
        scanFeedbackTimerRef.current = setTimeout(() => {
            setScanFeedback(null);
        }, 3200);
    }, []);

    useEffect(() => {
        return () => {
            if (scanFeedbackTimerRef.current) clearTimeout(scanFeedbackTimerRef.current);
        };
    }, []);

    const addRetailToCart = (item: RetailItem): { added: boolean; remaining: number } => {
        const liveStock = Number(item.stock ?? 0);
        if (liveStock <= 0) {
            showTransientScanFeedback(`Out of stock: ${item.name} (0 left)`, false);
            Alert.alert('Out of Stock', `${item.name} currently has 0 stock.`);
            return { added: false, remaining: 0 };
        }
        const key = `retail:${item.id}`;
        const existing = activeTab.cart.find((c) => c.key === key);
        const totalAllocated = getTotalRetailQtyAcrossTabs(item.id);
        if (totalAllocated >= liveStock) {
            const msg = `Stock limit: only ${liveStock} ${item.unit || 'pcs'} of ${item.name} available across open bills.`;
            showTransientScanFeedback(msg, false);
            Alert.alert('Stock Limit', msg);
            return { added: false, remaining: 0 };
        }
        haptic('selection');
        setTabs((prev) =>
            prev.map((t) => {
                if (t.id !== activeTab.id) return t;
                const nextCart = existing
                    ? t.cart.map((c) =>
                          c.key === key
                              ? { ...c, quantity: c.quantity + 1, maxStock: liveStock }
                              : c,
                      )
                    : [
                          ...t.cart,
                          {
                              key,
                              id: item.id,
                              type: 'retail' as const,
                              name: item.name,
                              price: Number(item.priceINR) || 0,
                              quantity: 1,
                              gstSlab: sanitizeSlab(item.gstSlab),
                              unit: item.unit,
                              maxStock: liveStock,
                          },
                      ];
                return { ...t, cart: nextCart, pendingOrderId: null };
            }),
        );
        return { added: true, remaining: Math.max(0, liveStock - (totalAllocated + 1)) };
    };

    const handleBarcodeScan = useCallback(
        async (rawBarcode: string, fromCamera = false) => {
            const code = String(rawBarcode || '').trim();
            if (!code || barcodeLookingUp) return;
            setBarcodeLookingUp(true);
            try {
                // 1. Query backend first so stock count reflects real-time web/branch inventory
                let resolvedRetail: RetailItem | null = null;
                let resolvedMenu: MenuItem | null = null;

                try {
                    const lookupRes = await api<{
                        found?: boolean;
                        kind?: 'retail' | 'menu';
                        item?: RetailItem;
                        menuItem?: any;
                    }>(Endpoints.RETAIL_BARCODE(code));

                    if (lookupRes?.found && lookupRes.item) {
                        resolvedRetail = {
                            ...lookupRes.item,
                            id: lookupRes.item.id || lookupRes.item._id || '',
                        };
                    } else if (lookupRes?.found && lookupRes.kind === 'menu' && lookupRes.menuItem) {
                        const rawM = lookupRes.menuItem;
                        resolvedMenu = {
                            ...rawM,
                            id: rawM.id || rawM._id || '',
                        };
                    }
                } catch {
                    // Fallback to local catalog if offline or 404
                }

                // 2. Fallback match in loaded local Retail & Menu catalogs (by barcode / sku / shortCode)
                if (!resolvedRetail && !resolvedMenu) {
                    const lower = code.toLowerCase();
                    resolvedRetail =
                        retailItems.find(
                            (r) =>
                                (r.barcode && r.barcode.trim().toLowerCase() === lower) ||
                                (r.sku && r.sku.trim().toLowerCase() === lower),
                        ) || null;

                    if (!resolvedRetail) {
                        resolvedMenu =
                            menuItems.find(
                                (m) =>
                                    m.isAvailable &&
                                    ((m.barcode && m.barcode.trim().toLowerCase() === lower) ||
                                        (m.shortCode && m.shortCode.trim().toLowerCase() === lower)),
                            ) || null;
                    }
                }

                if (resolvedRetail) {
                    // Sync fresh server stock back into local retail catalog
                    setRetailItems((prev) => {
                        const exists = prev.some((r) => r.id === resolvedRetail!.id);
                        return exists
                            ? prev.map((r) => (r.id === resolvedRetail!.id ? resolvedRetail! : r))
                            : [resolvedRetail!, ...prev];
                    });

                    const res = addRetailToCart(resolvedRetail);
                    if (res.added) {
                        showTransientScanFeedback(
                            `Added ${resolvedRetail.name} · ${res.remaining} ${resolvedRetail.unit || 'pcs'} left`,
                            true,
                        );
                    }
                    return;
                }

                if (resolvedMenu) {
                    const variants = resolvedMenu.variants || [];
                    if (variants.length > 1) {
                        if (fromCamera) setShowBarcodeScanner(false);
                        setVariantItem(resolvedMenu);
                        showTransientScanFeedback(`Select variant for ${resolvedMenu.name}`, true);
                    } else if (variants.length === 1) {
                        addMenuToCart(resolvedMenu, 0);
                        showTransientScanFeedback(`Added ${resolvedMenu.name}`, true);
                    } else {
                        showTransientScanFeedback(`${resolvedMenu.name} has no price variants`, false);
                    }
                    return;
                }

                ReactNativeHapticFeedback.trigger('notificationError');
                showTransientScanFeedback(`Barcode "${code}" not found in Web catalog`, false);
            } finally {
                setBarcodeLookingUp(false);
            }
        },
        [
            barcodeLookingUp,
            retailItems,
            menuItems,
            addRetailToCart,
            addMenuToCart,
            showTransientScanFeedback,
        ],
    );

    const handleAddCustomItem = () => {
        const trimmedName = customName.trim().slice(0, 200);
        const price = Number(customPrice);
        if (!trimmedName) {
            Alert.alert('Required', 'Please enter a custom item name.');
            return;
        }
        if (!Number.isFinite(price) || price < 0 || price > 1_000_000) {
            Alert.alert('Invalid Price', `Enter a valid price between ${formatMoney(0)} and ${formatMoney(1_000_000)}.`);
            return;
        }
        haptic('selection');
        const key = `custom:${Date.now()}:${Math.random().toString(36).slice(2, 5)}`;
        updateActiveTab({
            cart: [
                ...activeTab.cart,
                {
                    key,
                    id: key,
                    type: 'menu',
                    isCustom: true,
                    name: trimmedName,
                    price: +price.toFixed(2),
                    quantity: 1,
                    gstSlab: customGst,
                },
            ],
            pendingOrderId: null,
        });
        setCustomName('');
        setCustomPrice('');
        setCustomGst(0);
        setShowCustomModal(false);
    };

    const updateCartQty = (key: string, delta: number) => {
        haptic('impactLight');
        setTabs((prev) =>
            prev.map((t) => {
                if (t.id !== activeTab.id) return t;
                const target = t.cart.find((c) => c.key === key);
                if (!target) return t;
                const nextQty = target.quantity + delta;
                if (nextQty <= 0) {
                    return {
                        ...t,
                        cart: t.cart.filter((c) => c.key !== key),
                        pendingOrderId: null,
                    };
                }
                if (nextQty > 100) {
                    Alert.alert('Limit Reached', 'Maximum 100 units per line item.');
                    return t;
                }
                if (target.type === 'retail') {
                    const liveItem = retailItems.find((r) => r.id === target.id);
                    const cap = liveItem ? Number(liveItem.stock ?? 0) : target.maxStock;
                    const totalOtherTabs = tabs.reduce((sum, tab) => {
                        if (tab.id === activeTab.id) return sum;
                        const other = tab.cart.find((c) => c.key === key);
                        return sum + (other ? other.quantity : 0);
                    }, 0);
                    if (cap !== undefined && nextQty + totalOtherTabs > cap) {
                        Alert.alert(
                            'Stock Limit',
                            `Only ${cap} ${target.unit || 'pcs'} available in stock${totalOtherTabs > 0 ? ` (${totalOtherTabs} in other open tab)` : ''}.`,
                        );
                        return t;
                    }
                } else if (target.maxStock !== undefined && nextQty > target.maxStock) {
                    Alert.alert('Stock Limit', `Only ${target.maxStock} available in stock.`);
                    return t;
                }
                return {
                    ...t,
                    cart: t.cart.map((c) => (c.key === key ? { ...c, quantity: nextQty } : c)),
                    pendingOrderId: null,
                };
            }),
        );
    };

    // ─── Totals & Authoritative GST-Inclusive Math (Matches Web + Backend) ───

    const cart = activeTab.cart;
    const subtotal = useMemo(
        () => +cart.reduce((s, c) => s + c.price * c.quantity, 0).toFixed(2),
        [cart],
    );

    const parsedManualDiscount = Math.max(0, Number(activeTab.discountVal) || 0);
    // Coupon, tier, and points discounts are strictly excluded from manualDiscountFlat (and approval thresholds).
    const manualDiscountFlat = useMemo(() => {
        if (!canApplyDiscount || parsedManualDiscount <= 0 || subtotal <= 0) return 0;
        if (activeTab.discountType === 'FLAT') {
            return Math.min(parsedManualDiscount, subtotal);
        }
        return +((subtotal * Math.min(parsedManualDiscount, 100)) / 100).toFixed(2);
    }, [canApplyDiscount, parsedManualDiscount, activeTab.discountType, subtotal]);

    const billOffersContext = useMemo(
        () => ({
            mode: (activeTab.pendingOrderId ? 'ORDER' : 'DIRECT') as 'ORDER' | 'DIRECT',
            orderId: activeTab.pendingOrderId || undefined,
            items: cart.map((c) => ({
                ...(c.type === 'menu' && !c.isCustom ? { menuItemId: c.id } : {}),
                ...(c.type === 'retail' ? { retailItemId: c.id } : {}),
                name: c.name,
                priceINR: c.price,
                quantity: c.quantity,
                variantName: c.variantName,
            })),
            orderType: 'TAKEAWAY' as const,
            discount:
                canApplyDiscount && parsedManualDiscount > 0
                    ? { type: activeTab.discountType, value: parsedManualDiscount }
                    : null,
            manualDiscountINR: manualDiscountFlat,
            paymentMode: activeTab.paymentMode,
            enabled: visible && !capabilities.legacyMode && cart.length > 0 && !activeTab.editingInvoiceId,
        }),
        [
            activeTab.pendingOrderId,
            activeTab.discountType,
            activeTab.paymentMode,
            activeTab.editingInvoiceId,
            cart,
            canApplyDiscount,
            parsedManualDiscount,
            manualDiscountFlat,
            visible,
            capabilities.legacyMode,
        ],
    );

    const billOffers = useBillOffers(activeTab.id, billOffersContext);
    const serverPreview = !capabilities.legacyMode && !activeTab.editingInvoiceId ? billOffers.preview : null;

    const totalDiscountFlat = useMemo(() => {
        if (serverPreview?.pipeline) {
            return Math.min(subtotal, serverPreview.pipeline.totalDiscountINR);
        }
        return Math.min(subtotal, +manualDiscountFlat.toFixed(2));
    }, [serverPreview, subtotal, manualDiscountFlat]);

    const gstBreakup = useMemo(() => {
        if (serverPreview?.gstBreakup && serverPreview.gstBreakup.length > 0) {
            return serverPreview.gstBreakup;
        }
        const tc = getMobileTaxConfig();
        const isExclusive = tc.pricingMode === 'EXCLUSIVE';
        const taxOff = tc.mode === 'NONE';
        const discountRatio = subtotal > 0 ? totalDiscountFlat / subtotal : 0;
        const slabMap = new Map<number, { taxable: number; cgst: number; sgst: number }>();

        for (const item of cart) {
            const lineTotal = item.price * item.quantity;
            const effective = lineTotal * (1 - discountRatio);
            const rate = taxOff ? 0 : (item.gstSlab ?? tc.defaultRate ?? 0) / 100;
            const taxable = +(isExclusive ? effective : (rate > 0 ? effective / (1 + rate) : effective)).toFixed(2);
            const half = +((taxable * rate) / 2).toFixed(2);

            const cur = slabMap.get(item.gstSlab) || { taxable: 0, cgst: 0, sgst: 0 };
            slabMap.set(item.gstSlab, {
                taxable: +(cur.taxable + taxable).toFixed(2),
                cgst: +(cur.cgst + half).toFixed(2),
                sgst: +(cur.sgst + half).toFixed(2),
            });
        }

        return Array.from(slabMap.entries()).map(([slab, v]) => ({
            slab,
            taxableAmount: v.taxable,
            cgst: v.cgst,
            sgst: v.sgst,
        }));
    }, [serverPreview, cart, subtotal, totalDiscountFlat]);

    const totalGST = useMemo(
        () =>
            typeof serverPreview?.totalGSTINR === 'number'
                ? serverPreview.totalGSTINR
                : +gstBreakup.reduce((s, g) => s + g.cgst + g.sgst, 0).toFixed(2),
        [serverPreview, gstBreakup],
    );

    const afterDiscount = +(subtotal - totalDiscountFlat + (getMobileTaxConfig().pricingMode === 'EXCLUSIVE' && !serverPreview ? totalGST : 0)).toFixed(2);
    const payableTotal =
        typeof serverPreview?.grandTotalINR === 'number'
            ? serverPreview.grandTotalINR
            : Math.max(0, +afterDiscount.toFixed(getMobileCurrencyMeta().decimals));
    const roundOff =
        typeof serverPreview?.roundOff === 'number'
            ? serverPreview.roundOff
            : +(payableTotal - afterDiscount).toFixed(2);
    const totalItemsCount = useMemo(
        () => cart.reduce((s, c) => s + c.quantity, 0),
        [cart],
    );

    const splitsTotal = useMemo(
        () => activeTab.splits.reduce((s, sp) => s + (Number(sp.amountINR) || 0), 0),
        [activeTab.splits],
    );
    const splitInvalid = activeTab.paymentMode === 'SPLIT' && splitsTotal !== payableTotal;

    const cashTendered = Number(activeTab.cashReceived) || 0;
    const cashChange =
        activeTab.paymentMode === 'CASH' && cashTendered > payableTotal
            ? +(cashTendered - payableTotal).toFixed(2)
            : 0;

    // ─── Filtered Catalog ────────────────────────────────────────────────────

    const filteredMenu = useMemo(() => {
        const q = searchQuery.trim().toLowerCase();
        return menuItems.filter((item) => {
            if (!item.isAvailable) return false;
            if (selectedCatId && item.categoryId !== selectedCatId) return false;
            if (q) {
                const nameMatch = item.name.toLowerCase().includes(q);
                const hindiMatch = (item.hindiName || '').toLowerCase().includes(q);
                const barcodeMatch = (item.barcode || '').toLowerCase().includes(q);
                const codeMatch = (item.shortCode || '').toLowerCase().includes(q);
                if (!nameMatch && !hindiMatch && !barcodeMatch && !codeMatch) return false;
            }
            return true;
        });
    }, [menuItems, selectedCatId, searchQuery]);

    const filteredRetail = useMemo(() => {
        const q = searchQuery.trim().toLowerCase();
        return retailItems.filter((item) => {
            if (!q) return true;
            return (
                item.name.toLowerCase().includes(q) ||
                (item.barcode && item.barcode.toLowerCase().includes(q)) ||
                (item.sku && item.sku.toLowerCase().includes(q)) ||
                (item.category && item.category.toLowerCase().includes(q))
            );
        });
    }, [retailItems, searchQuery]);

    // ─── Payment Mode Helpers ────────────────────────────────────────────────

    const handleSelectPaymentMode = (mode: PosPaymentMode) => {
        haptic('selection');
        if (mode === 'SPLIT' && activeTab.splits.length === 0) {
            updateActiveTab({
                paymentMode: mode,
                splits: [{ mode: 'CASH', amountINR: payableTotal }],
            });
        } else {
            updateActiveTab({ paymentMode: mode });
        }
    };

    // ─── Submit Order / Create or Update Invoice ─────────────────────────────

    const resetOrCloseTab = () => {
        clearBillOffersTab(activeTab.id);
        if (tabs.length <= 1) {
            const fresh = createEmptyTab();
            setTabs([fresh]);
            setActiveTabId(fresh.id);
        } else {
            const remaining = tabs.filter((t) => t.id !== activeTab.id);
            setTabs(remaining);
            setActiveTabId(remaining[remaining.length - 1].id);
        }
    };

    const submitInvoice = async (settleNow: boolean) => {
        if (cart.length === 0 || inFlightRef.current || submitting) return;

        const cleanPhone = activeTab.customerPhone.replace(/\D/g, '');
        if (cleanPhone.length > 0 && !isValidIndianPhone(cleanPhone)) {
            Alert.alert(
                'Invalid Mobile Number',
                'Enter a valid 10-digit Indian mobile number starting with 6–9, or leave it blank for Walk-in.',
            );
            return;
        }

        const dobCheck = parseDobToIso(activeTab.customerDob);
        if (!dobCheck.valid) {
            Alert.alert('Invalid Date of Birth', 'Use DD/MM/YYYY format (or leave blank).');
            return;
        }

        if (settleNow && activeTab.paymentMode === 'SPLIT') {
            if (activeTab.splits.length === 0 || splitsTotal !== payableTotal) {
                Alert.alert(
                    'Split Mismatch',
                    `Split total (${inrFormat(splitsTotal)}) must equal Payable Total (${inrFormat(payableTotal)}).`,
                );
                return;
            }
            if (activeTab.splits.some((sp) => !Number.isFinite(sp.amountINR) || sp.amountINR <= 0)) {
                Alert.alert('Invalid Split', `Each split payment row must be greater than ${formatMoney(0)}.`);
                return;
            }
        }

        const activeRedeemPts = Math.max(0, Math.floor(Number(billOffers.state.redeemPointsInput || activeTab.redeemPoints || 0)));

        if (settleNow && billOffers.isPreviewEnabled) {
            await billOffers.ensureFreshPreview();
        }

        inFlightRef.current = true;
        setSubmitting(true);

        try {
            const menuPayload = cart
                .filter((c) => c.type === 'menu')
                .map((c) => ({
                    ...(c.isCustom ? {} : { menuItemId: c.id }),
                    name: c.name,
                    variantName: c.variantName,
                    quantity: c.quantity,
                    priceAtOrderTime: c.price,
                    gstSlab: c.gstSlab,
                }));

            const retailPayload = cart
                .filter((c) => c.type === 'retail')
                .map((c) => ({
                    _id: c.id,
                    name: c.name,
                    quantity: c.quantity,
                    priceAtOrderTime: c.price,
                    gstSlab: c.gstSlab,
                }));

            const discountPayload =
                canApplyDiscount && manualDiscountFlat > 0 && parsedManualDiscount > 0
                    ? { type: activeTab.discountType, value: parsedManualDiscount }
                    : undefined;

            const finalPhone = cleanPhone || '9999999999';
            const finalName = activeTab.customerName.trim().slice(0, 100) || 'Walk-in Customer';
            const paymentsPayload =
                activeTab.paymentMode === 'SPLIT'
                    ? activeTab.splits
                    : [{ mode: activeTab.paymentMode, amountINR: payableTotal }];
            const amountPaid =
                activeTab.paymentMode === 'CASH' && cashTendered > payableTotal
                    ? cashTendered
                    : payableTotal;

            // 1. Edit existing invoice mode (Web ?edit=... parity)
            if (activeTab.editingInvoiceId) {
                const editRes = await api<{ invoice: CreatedInvoice }>(
                    Endpoints.BILLING_INVOICE(activeTab.editingInvoiceId),
                    {
                        method: 'PUT',
                        body: {
                            paymentMode: activeTab.paymentMode,
                            payments: paymentsPayload,
                            amountPaidINR: amountPaid,
                            discount: discountPayload,
                            customerPhone: finalPhone,
                            customerName: finalName,
                            customerDob: dobCheck.iso,
                            sendWhatsApp: activeTab.sendWhatsApp,
                            items: menuPayload,
                            retailItems: retailPayload,
                        },
                    },
                );

                const updatedInvId =
                    editRes?.invoice?._id ||
                    editRes?.invoice?.id ||
                    activeTab.editingInvoiceId;
                haptic('notificationSuccess');
                setShowCheckoutSheet(false);
                await loadInvoiceReceipt(updatedInvId);
                triggerWebPrintIfNeeded(updatedInvId);
                resetOrCloseTab();
                fetchRetail();
                refreshInventory();
                onInvoiceCompleted?.();
                return;
            }

            // 2. KOT Only path (explicit kitchen order with idempotency protection)
            if (!settleNow) {
                const pbState = usePrintBridgeStore.getState();
                const pairedBranchOk =
                    pbState.printViaWebEnabled &&
                    pbState.paired &&
                    pbState.branchId &&
                    branches.some((b) => b.id === pbState.branchId);
                const branchId =
                    selectedBranchId === 'all' && pairedBranchOk
                        ? pbState.branchId!
                        : getActiveBranchId();
                const orderRes = await api<{ _id?: string; id?: string }>(
                    Endpoints.ORDER_TAKEAWAY,
                    {
                        method: 'POST',
                        body: {
                            orderType: 'TAKEAWAY',
                            sendToKitchen: true,
                            items: menuPayload,
                            retailItems: retailPayload,
                            idempotencyKey: activeTab.idempotencyKey,
                            ...(cleanPhone ? { customerPhone: cleanPhone } : {}),
                            ...(activeTab.customerName.trim()
                                ? { customerName: activeTab.customerName.trim() }
                                : {}),
                            ...(branchId ? { branchId } : {}),
                        },
                    },
                );
                if (!orderRes?._id && !orderRes?.id) {
                    throw new Error('Server did not return an order ID.');
                }
                haptic('notificationSuccess');
                setShowCheckoutSheet(false);
                resetOrCloseTab();
                fetchRetail();
                refreshInventory();
                onInvoiceCompleted?.();
                Alert.alert(
                    'Sent to Kitchen',
                    'Takeaway order and KOT pushed to Kitchen Display & Web.',
                );
                return;
            }

            // 3. Atomic direct invoice settlement (order + retail stock + invoice in 1 transaction)
            const offersIntent = billOffers.buildSettlementIntent();
            let payRes: { invoice: CreatedInvoice };
            if (activeTab.pendingOrderId) {
                payRes = await billOffers.runPaymentWithIdempotency((idempotencyKey) =>
                    settleOrderBill(
                        {
                            ...(capabilities.legacyMode
                                ? {
                                      applyTierDiscount: activeTab.applyTierDiscount,
                                      ...(activeRedeemPts > 0 ? { redeemPoints: activeRedeemPts } : {}),
                                  }
                                : offersIntent),
                            orderId: activeTab.pendingOrderId,
                            orderType: 'TAKEAWAY',
                            paymentMode: activeTab.paymentMode,
                            payments: paymentsPayload,
                            amountPaidINR: amountPaid,
                            discount: discountPayload,
                            customerPhone: finalPhone,
                            customerName: finalName,
                            customerDob: dobCheck.iso,
                            sendWhatsApp: activeTab.sendWhatsApp,
                            retailItems: [],
                            additionalMenuItems: [],
                        },
                        idempotencyKey,
                    ),
                );
            } else {
                const directItems = [
                    ...menuPayload,
                    ...retailPayload.map((r) => ({
                        retailItemId: r._id,
                        isRetailItem: true,
                        name: r.name,
                        quantity: r.quantity,
                        priceAtOrderTime: r.priceAtOrderTime,
                        gstSlab: r.gstSlab,
                    })),
                ];
                const pbState = usePrintBridgeStore.getState();
                const pairedBranchOk =
                    pbState.printViaWebEnabled &&
                    pbState.paired &&
                    pbState.branchId &&
                    branches.some((b) => b.id === pbState.branchId);
                const branchId =
                    selectedBranchId === 'all' && pairedBranchOk
                        ? pbState.branchId!
                        : getActiveBranchId();
                payRes = await billOffers.runPaymentWithIdempotency((idempotencyKey) =>
                    settleDirectBill(
                        {
                            ...(capabilities.legacyMode
                                ? {
                                      applyTierDiscount: activeTab.applyTierDiscount,
                                      ...(activeRedeemPts > 0 ? { redeemPoints: activeRedeemPts } : {}),
                                  }
                                : offersIntent),
                            orderType: 'TAKEAWAY',
                            items: directItems,
                            paymentMode: activeTab.paymentMode,
                            payments: paymentsPayload,
                            amountPaidINR: amountPaid,
                            discount: discountPayload,
                            customerPhone: finalPhone,
                            customerName: finalName,
                            customerDob: dobCheck.iso,
                            sendWhatsApp: activeTab.sendWhatsApp,
                            sendToKitchen: Boolean(sendToKitchenRef.current),
                            ...(branchId ? { branchId } : {}),
                        },
                        idempotencyKey,
                    ),
                );
            }

            const invoiceId = payRes?.invoice?._id || payRes?.invoice?.id;
            haptic('notificationSuccess');
            setShowCheckoutSheet(false);
            if (invoiceId) {
                await loadInvoiceReceipt(invoiceId, payRes.invoice);
                triggerWebPrintIfNeeded(invoiceId);
            } else if (payRes?.invoice) {
                setReceiptInvoice(payRes.invoice);
                setPrintNotice(null);
            }
            resetOrCloseTab();
            fetchRetail();
            refreshInventory();
            onInvoiceCompleted?.();
        } catch (err: any) {
            Alert.alert('Checkout Failed', friendlyErrorMessage(err, 'Could not create invoice.'));
        } finally {
            inFlightRef.current = false;
            setSubmitting(false);
        }
    };

    const loadInvoiceReceipt = async (
        invoiceId: string,
        fallbackInvoice?: CreatedInvoice,
    ) => {
        try {
            const [invRes, printRes] = await Promise.allSettled([
                api<{ invoice?: CreatedInvoice } & CreatedInvoice>(
                    Endpoints.BILLING_INVOICE(invoiceId),
                ),
                api<RestaurantPrintInfo>(Endpoints.RESTAURANT_PRINT_INFO),
            ]);
            if (invRes.status === 'fulfilled') {
                const inv = invRes.value?.invoice || invRes.value;
                setReceiptInvoice(inv || fallbackInvoice || null);
            } else if (fallbackInvoice) {
                setReceiptInvoice(fallbackInvoice);
            }
            if (printRes.status === 'fulfilled') {
                setRestaurantPrintInfo(printRes.value);
            }
        } catch {
            if (fallbackInvoice) setReceiptInvoice(fallbackInvoice);
        }
    };

    const handleEditFromReceipt = async (inv: CreatedInvoice) => {
        const invId = inv._id || inv.id;
        if (!invId) return;
        try {
            const res = await api<{ invoice: CreatedInvoice; order?: any }>(
                Endpoints.BILLING_INVOICE(invId),
            );
            const fullInv = res?.invoice || inv;
            const orderItems = res?.order?.items || fullInv.lineItems || [];
            const mappedCart: CartItem[] = orderItems.map((i: any, idx: number) => {
                const isRetail = Boolean(i.isRetailItem || i.retailItemId);
                const itemId = i.menuItemId || i.retailItemId || `custom-edit-${idx}`;
                const key = isRetail
                    ? `retail:${itemId}`
                    : `menu:${itemId}:${i.variantName || 'Regular'}:${idx}`;
                return {
                    key,
                    id: String(itemId),
                    type: isRetail ? 'retail' : 'menu',
                    isCustom:
                        !isRetail &&
                        (!i.menuItemId ||
                            String(i.menuItemId) === '000000000000000000000000'),
                    name: i.name || 'Item',
                    variantName: i.variantName,
                    price: Number(i.priceAtOrderTime ?? i.unitPrice) || 0,
                    quantity: Number(i.quantity) || 1,
                    gstSlab: sanitizeSlab(i.gstSlab),
                };
            });

            const editPhone =
                fullInv.customerPhone && fullInv.customerPhone !== '9999999999'
                    ? fullInv.customerPhone
                    : '';
            const editName =
                fullInv.customerName && fullInv.customerName !== 'Walk-in Customer'
                    ? fullInv.customerName
                    : '';

            const editTab: POSTab = {
                ...createEmptyTab(),
                cart: mappedCart,
                customerPhone: editPhone,
                customerName: editName,
                paymentMode: (fullInv.paymentMode as PosPaymentMode) || 'CASH',
                splits: (fullInv.payments || []) as SplitRow[],
                discountType:
                    fullInv.discount?.type === 'FLAT' ? 'FLAT' : 'PERCENT',
                discountVal: fullInv.discount?.value
                    ? String(fullInv.discount.value)
                    : '',
                showDiscount: Boolean(fullInv.discount?.value),
                editingInvoiceId: invId,
            };

            setReceiptInvoice(null);
            setTabs((prev) => [...prev, editTab]);
            setActiveTabId(editTab.id);
            setShowCheckoutSheet(true);
        } catch (err: any) {
            Alert.alert('Edit Unavailable', err?.message || 'Could not load invoice for editing.');
        }
    };

    const handleResendWhatsApp = async () => {
        if (!receiptInvoice?.orderId || resendingWA) return;
        const phone = receiptInvoice.customerPhone;
        if (!phone || phone === '9999999999') {
            Alert.alert('No Customer Phone', 'Walk-in bills without a phone number cannot be sent on WhatsApp.');
            return;
        }
        setResendingWA(true);
        try {
            await api(Endpoints.BILLING_WHATSAPP(String(receiptInvoice.orderId)), {
                method: 'POST',
                body: { customerPhone: phone },
            });
            haptic('notificationSuccess');
            Alert.alert('Sent', `WhatsApp receipt queued for ${phone}.`);
        } catch (err: any) {
            Alert.alert('WhatsApp Failed', err?.message || 'Could not resend WhatsApp receipt.');
        } finally {
            setResendingWA(false);
        }
    };

    const handleShareReceipt = async () => {
        if (!receiptInvoice) return;
        const tc = getMobileTaxConfig();
        const taxIdLabel = tc.taxIdLabel || 'GSTIN';
        const taxLabel = tc.taxLabel || 'GST';
        const lines: string[] = [
            restaurantPrintInfo?.name || 'Restaurant Receipt',
            restaurantPrintInfo?.gstin ? `${taxIdLabel}: ${restaurantPrintInfo.gstin}` : '',
            `Invoice: ${receiptInvoice.invoiceNumber}`,
            `Date: ${formatOutletDateTime(receiptInvoice.createdAt || new Date())}`,
            receiptInvoice.customerName ? `Customer: ${receiptInvoice.customerName}` : '',
            '--------------------------------',
            ...(receiptInvoice.lineItems || []).map(
                (li) =>
                    `${li.name}${li.variantName ? ` (${li.variantName})` : ''} × ${li.quantity} = ${formatMoney(li.lineTotal)}`,
            ),
            '--------------------------------',
            `Subtotal: ${formatMoney(receiptInvoice.subtotalINR)}`,
            receiptInvoice.discount?.flatAmount
                ? `Discount: -${formatMoney(receiptInvoice.discount.flatAmount)}`
                : '',
            `Total ${taxLabel} (${tc.pricingMode === 'EXCLUSIVE' ? 'Excl.' : 'Incl.'}): ${formatMoney(receiptInvoice.totalGSTINR)}`,
            `Grand Total: ${formatMoney(receiptInvoice.grandTotalINR)}`,
            `Paid via: ${receiptInvoice.paymentMode}`,
        ].filter(Boolean);

        try {
            await Share.share({ message: lines.join('\n') });
        } catch {
            // User cancelled share
        }
    };

    // ─── Render Helpers ──────────────────────────────────────────────────────

    const getMenuCartQty = (itemId: string) =>
        cart
            .filter((c) => c.type === 'menu' && c.id === itemId)
            .reduce((s, c) => s + c.quantity, 0);

    return (
        <Modal
            visible={visible}
            animationType="slide"
            presentationStyle="fullScreen"
            onRequestClose={onClose}
        >
            <View style={[styles.root, { paddingTop: insets.top }]}>
                {/* ── Top Bar ─────────────────────────────────────────────── */}
                <View style={styles.header}>
                    <TouchableOpacity
                        style={styles.closeBtn}
                        onPress={onClose}
                        hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                    >
                        <Text style={styles.closeBtnText}>Close</Text>
                    </TouchableOpacity>

                    <View style={styles.headerCenter}>
                        <Text style={styles.headerTitle}>
                            {activeTab.editingInvoiceId ? 'Edit Invoice' : 'New Bill'}
                        </Text>
                        <Text style={styles.headerSub}>POS · Synced with Web</Text>
                    </View>

                    <View style={styles.headerRight}>
                        <PrinterStatusIconButton onPress={() => setLocalPrintSheetOpen(true)} />
                        <TouchableOpacity
                            style={styles.customBtn}
                            onPress={() => setShowCustomModal(true)}
                        >
                            <Text style={styles.customBtnText}>+ Custom</Text>
                        </TouchableOpacity>
                    </View>
                </View>

                {/* ── Multi-Tab Draft Bar ─────────────────────────────────── */}
                <View style={styles.tabsStrip}>
                    <ScrollView
                        horizontal
                        showsHorizontalScrollIndicator={false}
                        contentContainerStyle={styles.tabsScroll}
                    >
                        {tabs.map((tab, idx) => {
                            const active = tab.id === activeTab.id;
                            const qtyCount = tab.cart.reduce((s, c) => s + c.quantity, 0);
                            return (
                                <TouchableOpacity
                                    key={tab.id}
                                    style={[styles.draftTab, active && styles.draftTabActive]}
                                    onPress={() => {
                                        haptic('selection');
                                        setActiveTabId(tab.id);
                                    }}
                                >
                                    <Text
                                        style={[
                                            styles.draftTabText,
                                            active && styles.draftTabTextActive,
                                        ]}
                                    >
                                        {tab.editingInvoiceId ? 'Edit' : `Order ${idx + 1}`}
                                    </Text>
                                    {qtyCount > 0 && (
                                        <View
                                            style={[
                                                styles.draftBadge,
                                                active && styles.draftBadgeActive,
                                            ]}
                                        >
                                            <Text
                                                style={[
                                                    styles.draftBadgeText,
                                                    active && styles.draftBadgeTextActive,
                                                ]}
                                            >
                                                {qtyCount}
                                            </Text>
                                        </View>
                                    )}
                                    {tabs.length > 1 && (
                                        <TouchableOpacity
                                            onPress={() => {
                                                const next = tabs.filter((t) => t.id !== tab.id);
                                                setTabs(next);
                                                if (active) setActiveTabId(next[next.length - 1].id);
                                            }}
                                            hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
                                        >
                                            <Text
                                                style={[
                                                    styles.tabCloseX,
                                                    active && { color: Colors.white },
                                                ]}
                                            >
                                                ×
                                            </Text>
                                        </TouchableOpacity>
                                    )}
                                </TouchableOpacity>
                            );
                        })}
                        <TouchableOpacity
                            style={styles.newTabBtn}
                            onPress={() => {
                                haptic('selection');
                                const next = createEmptyTab();
                                setTabs((prev) => [...prev, next]);
                                setActiveTabId(next.id);
                            }}
                        >
                            <Text style={styles.newTabBtnText}>+ Tab</Text>
                        </TouchableOpacity>
                    </ScrollView>
                </View>

                {/* ── Customer CRM & Search Controls ──────────────────────── */}
                <View style={styles.controlsBox}>
                    <View style={styles.customerRow}>
                        <TextInput
                            style={[
                                styles.custInput,
                                { flex: 1.1 },
                                activeTab.customer && styles.custInputMatched,
                            ]}
                            placeholder="Phone (Walk-in if blank)"
                            placeholderTextColor={Colors.textMuted}
                            keyboardType="phone-pad"
                            maxLength={10}
                            value={activeTab.customerPhone}
                            onChangeText={handlePhoneChange}
                        />
                        <TextInput
                            style={[styles.custInput, { flex: 1 }]}
                            placeholder="Customer Name"
                            placeholderTextColor={Colors.textMuted}
                            maxLength={100}
                            value={activeTab.customerName}
                            onChangeText={(txt) =>
                                updateActiveTab({
                                    customerName: capitalizeWords(txt),
                                    customer: null,
                                })
                            }
                        />
                    </View>

                    {/* Customer Autocomplete Dropdown */}
                    {showSugg && suggestions.length > 0 && !activeTab.customer && (
                        <View style={styles.suggBox}>
                            {suggestions.map((s) => (
                                <TouchableOpacity
                                    key={s.id || s._id || s.phone}
                                    style={styles.suggRow}
                                    onPress={() => handleSelectSuggestion(s)}
                                >
                                    <Text style={styles.suggName}>{s.name}</Text>
                                    <Text style={styles.suggPhone}>{s.phone}</Text>
                                </TouchableOpacity>
                            ))}
                        </View>
                    )}

                    {/* Matched CRM Customer Strip */}
                    {activeTab.customer && (
                        <View style={styles.crmBanner}>
                            <View style={styles.crmLeft}>
                                <Text style={styles.crmTier}>
                                    {activeTab.customer.tier || 'BRONZE'}
                                </Text>
                                <Text style={styles.crmPts}>
                                    {activeTab.customer.loyaltyPoints ?? 0} pts ·{' '}
                                    {activeTab.customer.totalVisits ?? 1} visits
                                </Text>
                            </View>
                            {capabilities.legacyMode && activeTab.tierDiscountPct > 0 && (
                                <TouchableOpacity
                                    style={[
                                        styles.tierToggle,
                                        activeTab.applyTierDiscount && styles.tierToggleActive,
                                    ]}
                                    onPress={() =>
                                        updateActiveTab({
                                            applyTierDiscount: !activeTab.applyTierDiscount,
                                        })
                                    }
                                >
                                    <Text
                                        style={[
                                            styles.tierToggleText,
                                            activeTab.applyTierDiscount && { color: Colors.white },
                                        ]}
                                    >
                                        {activeTab.applyTierDiscount ? '✓ ' : ''}
                                        {activeTab.tierDiscountPct}% Tier Off
                                    </Text>
                                </TouchableOpacity>
                            )}
                        </View>
                    )}

                    {/* Search + Barcode Scan + View Toggle */}
                    <View style={styles.searchRow}>
                        <TextInput
                            style={styles.searchInput}
                            placeholder={
                                catalogTab === 'MENU'
                                    ? 'Search dish or scan barcode…'
                                    : 'Search retail item, SKU or barcode…'
                            }
                            placeholderTextColor={Colors.textMuted}
                            value={searchQuery}
                            onChangeText={setSearchQuery}
                            returnKeyType="search"
                            onSubmitEditing={() => {
                                const trimmed = searchQuery.trim();
                                if (!trimmed) return;
                                const lower = trimmed.toLowerCase();
                                const exactLocal =
                                    retailItems.some(
                                        (r) =>
                                            r.barcode?.trim().toLowerCase() === lower ||
                                            r.sku?.trim().toLowerCase() === lower,
                                    ) ||
                                    menuItems.some(
                                        (m) =>
                                            m.isAvailable &&
                                            (m.barcode?.trim().toLowerCase() === lower ||
                                                m.shortCode?.trim().toLowerCase() === lower),
                                    );
                                const looksLikeBarcode = /^\d{6,}$/.test(trimmed);
                                if (exactLocal || looksLikeBarcode) {
                                    void handleBarcodeScan(trimmed, false);
                                    setSearchQuery('');
                                }
                            }}
                        />
                        <TouchableOpacity
                            style={styles.scanIconBtn}
                            onPress={() => {
                                haptic('selection');
                                setShowBarcodeScanner(true);
                            }}
                            activeOpacity={0.75}
                            accessibilityLabel="Scan item barcode"
                        >
                            <AppIcon
                                name="scan"
                                size={18}
                                color={AppleColors.blueVibrant}
                                strokeWidth={2.2}
                            />
                        </TouchableOpacity>
                        <View style={styles.viewSwitch}>
                            <TouchableOpacity
                                style={[
                                    styles.viewBtn,
                                    viewMode === 'speed' && styles.viewBtnActive,
                                ]}
                                onPress={() => setViewMode('speed')}
                            >
                                <Text
                                    style={[
                                        styles.viewBtnText,
                                        viewMode === 'speed' && styles.viewBtnTextActive,
                                    ]}
                                >
                                    List
                                </Text>
                            </TouchableOpacity>
                            <TouchableOpacity
                                style={[
                                    styles.viewBtn,
                                    viewMode === 'cards' && styles.viewBtnActive,
                                ]}
                                onPress={() => setViewMode('cards')}
                            >
                                <Text
                                    style={[
                                        styles.viewBtnText,
                                        viewMode === 'cards' && styles.viewBtnTextActive,
                                    ]}
                                >
                                    Grid
                                </Text>
                            </TouchableOpacity>
                        </View>
                    </View>

                    {/* Barcode Scan Feedback Banner */}
                    {scanFeedback ? (
                        <View
                            style={[
                                styles.scanBanner,
                                scanFeedback.ok ? styles.scanBannerOk : styles.scanBannerErr,
                            ]}
                        >
                            <Text
                                style={[
                                    styles.scanBannerText,
                                    { color: scanFeedback.ok ? '#166534' : '#991B1B' },
                                ]}
                                numberOfLines={2}
                            >
                                {scanFeedback.text}
                            </Text>
                        </View>
                    ) : null}

                    {/* Category & Retail Pills */}
                    <ScrollView
                        horizontal
                        showsHorizontalScrollIndicator={false}
                        contentContainerStyle={styles.catScroll}
                    >
                        <TouchableOpacity
                            style={[
                                styles.catPill,
                                catalogTab === 'BILL' && styles.billPillActive,
                                catalogTab !== 'BILL' &&
                                    totalItemsCount > 0 &&
                                    styles.billPillHasItems,
                            ]}
                            onPress={() => {
                                haptic('selection');
                                setCatalogTab('BILL');
                            }}
                        >
                            <Text
                                style={[
                                    styles.catPillText,
                                    totalItemsCount > 0 && styles.billPillTextHasItems,
                                    catalogTab === 'BILL' && styles.catPillTextActive,
                                ]}
                            >
                                In Bill ({totalItemsCount})
                            </Text>
                        </TouchableOpacity>

                        <TouchableOpacity
                            style={[
                                styles.catPill,
                                catalogTab === 'MENU' && !selectedCatId && styles.catPillActive,
                            ]}
                            onPress={() => {
                                setCatalogTab('MENU');
                                setSelectedCatId(null);
                            }}
                        >
                            <Text
                                style={[
                                    styles.catPillText,
                                    catalogTab === 'MENU' &&
                                        !selectedCatId &&
                                        styles.catPillTextActive,
                                ]}
                            >
                                All Menu ({menuItems.filter((i) => i.isAvailable).length})
                            </Text>
                        </TouchableOpacity>

                        {categories.map((cat) => {
                            const active = catalogTab === 'MENU' && selectedCatId === cat.id;
                            return (
                                <TouchableOpacity
                                    key={cat.id}
                                    style={[styles.catPill, active && styles.catPillActive]}
                                    onPress={() => {
                                        setCatalogTab('MENU');
                                        setSelectedCatId(cat.id);
                                    }}
                                >
                                    <Text
                                        style={[
                                            styles.catPillText,
                                            active && styles.catPillTextActive,
                                        ]}
                                    >
                                        {cat.name}
                                    </Text>
                                </TouchableOpacity>
                            );
                        })}

                        <TouchableOpacity
                            style={[
                                styles.catPill,
                                styles.retailPill,
                                catalogTab === 'RETAIL' && styles.retailPillActive,
                            ]}
                            onPress={() => {
                                setCatalogTab('RETAIL');
                                setSelectedCatId(null);
                            }}
                        >
                            <Text
                                style={[
                                    styles.retailPillText,
                                    catalogTab === 'RETAIL' && { color: Colors.white },
                                ]}
                            >
                                Retail ({retailItems.length})
                            </Text>
                        </TouchableOpacity>
                    </ScrollView>
                </View>

                {/* ── Catalog List / Grid / Bill Items ─────────────────────── */}
                {catalogTab === 'BILL' ? (
                    <FlatList
                        data={cart.filter((c) => {
                            const q = searchQuery.trim().toLowerCase();
                            return !q || c.name.toLowerCase().includes(q);
                        })}
                        keyExtractor={(item) => item.key}
                        contentContainerStyle={[
                            styles.catalogList,
                            { paddingBottom: totalItemsCount > 0 ? 110 : 32 },
                        ]}
                        ListHeaderComponent={
                            cart.length > 0 ? (
                                <View style={styles.billSectionHeader}>
                                    <Text style={styles.billSectionTitle}>
                                        Items in {activeTab.editingInvoiceId ? 'Invoice' : 'Current Bill'}
                                    </Text>
                                    <TouchableOpacity onPress={() => setShowCustomModal(true)}>
                                        <Text style={styles.billSectionAction}>+ Custom Item</Text>
                                    </TouchableOpacity>
                                </View>
                            ) : null
                        }
                        ListEmptyComponent={
                            <View style={styles.emptyBox}>
                                <Text style={styles.emptyText}>No items added to this bill yet.</Text>
                                <TouchableOpacity
                                    style={styles.emptyActionBtn}
                                    onPress={() => setShowCustomModal(true)}
                                >
                                    <Text style={styles.emptyActionText}>+ Add Custom Item</Text>
                                </TouchableOpacity>
                            </View>
                        }
                        renderItem={({ item }) => (
                            <View style={styles.speedRow}>
                                <View style={{ flex: 1, marginRight: 10 }}>
                                    <View style={styles.billItemTitleRow}>
                                        <View
                                            style={[
                                                styles.kindTag,
                                                item.isCustom
                                                    ? styles.kindTagCustom
                                                    : item.type === 'retail'
                                                      ? styles.kindTagRetail
                                                      : styles.kindTagMenu,
                                            ]}
                                        >
                                            <Text
                                                style={[
                                                    styles.kindTagText,
                                                    item.isCustom
                                                        ? { color: Colors.saffronDark }
                                                        : item.type === 'retail'
                                                          ? { color: '#1D4ED8' }
                                                          : { color: Colors.textSecondary },
                                                ]}
                                            >
                                                {item.isCustom
                                                    ? 'CUSTOM'
                                                    : item.type === 'retail'
                                                      ? 'RETAIL'
                                                      : 'MENU'}
                                            </Text>
                                        </View>
                                        <Text style={styles.itemName} numberOfLines={1}>
                                            {item.name}
                                            {item.variantName ? ` (${item.variantName})` : ''}
                                        </Text>
                                    </View>
                                    <View style={styles.itemMetaRow}>
                                        <Text style={styles.itemPrice}>
                                            {inrFormat(item.price)} × {item.quantity} ={' '}
                                            {inrFormat(item.price * item.quantity)}
                                        </Text>
                                        <Text style={styles.gstTag}>{item.gstSlab}% GST</Text>
                                    </View>
                                </View>

                                <View style={styles.stepper}>
                                    <TouchableOpacity
                                        style={styles.stepBtn}
                                        onPress={() => updateCartQty(item.key, -1)}
                                    >
                                        <Text style={styles.stepBtnText}>−</Text>
                                    </TouchableOpacity>
                                    <Text style={styles.stepQty}>{item.quantity}</Text>
                                    <TouchableOpacity
                                        style={styles.stepBtn}
                                        onPress={() => updateCartQty(item.key, 1)}
                                    >
                                        <Text style={styles.stepBtnText}>+</Text>
                                    </TouchableOpacity>
                                </View>
                            </View>
                        )}
                    />
                ) : catalogTab === 'MENU' ? (
                    <FlatList
                        key={`menu-${viewMode}`}
                        data={filteredMenu}
                        numColumns={viewMode === 'cards' ? 2 : 1}
                        keyExtractor={(item) => item.id}
                        columnWrapperStyle={
                            viewMode === 'cards' ? { gap: Spacing.sm } : undefined
                        }
                        contentContainerStyle={[
                            styles.catalogList,
                            { paddingBottom: totalItemsCount > 0 ? 110 : 32 },
                        ]}
                        ListEmptyComponent={
                            <View style={styles.emptySmartWrap}>
                                {menuLoading ? (
                                    <View style={styles.emptyBox}>
                                        <ActivityIndicator color={Colors.saffron} />
                                    </View>
                                ) : (
                                    <>
                                        <View style={styles.emptyNoticeCard}>
                                            <Text style={styles.emptyText}>
                                                {searchQuery.trim()
                                                    ? 'No matching dishes found.'
                                                    : 'No menu dishes available for this outlet.'}
                                            </Text>
                                            <View style={styles.emptyBtnsRow}>
                                                <TouchableOpacity
                                                    style={styles.emptyActionBtn}
                                                    onPress={() => setShowCustomModal(true)}
                                                >
                                                    <Text style={styles.emptyActionText}>
                                                        + Add Custom Item
                                                    </Text>
                                                </TouchableOpacity>
                                                <TouchableOpacity
                                                    style={styles.emptySecondaryBtn}
                                                    onPress={() => {
                                                        fetchMenu();
                                                        fetchRetail();
                                                    }}
                                                >
                                                    <Text style={styles.emptySecondaryText}>
                                                        Refresh
                                                    </Text>
                                                </TouchableOpacity>
                                            </View>
                                        </View>

                                        {cart.length > 0 && (
                                            <View style={styles.inlineBillBox}>
                                                <View style={styles.billSectionHeader}>
                                                    <Text style={styles.billSectionTitle}>
                                                        Current Bill Items ({totalItemsCount})
                                                    </Text>
                                                    <TouchableOpacity
                                                        onPress={() => setCatalogTab('BILL')}
                                                    >
                                                        <Text style={styles.billSectionAction}>
                                                            Full View →
                                                        </Text>
                                                    </TouchableOpacity>
                                                </View>
                                                {cart.map((c) => (
                                                    <View key={c.key} style={styles.speedRow}>
                                                        <View style={{ flex: 1, marginRight: 10 }}>
                                                            <Text
                                                                style={styles.itemName}
                                                                numberOfLines={1}
                                                            >
                                                                {c.name}
                                                                {c.variantName
                                                                    ? ` (${c.variantName})`
                                                                    : ''}
                                                            </Text>
                                                            <View style={styles.itemMetaRow}>
                                                                <Text style={styles.itemPrice}>
                                                                    {inrFormat(c.price)} ×{' '}
                                                                    {c.quantity} ={' '}
                                                                    {inrFormat(
                                                                        c.price * c.quantity,
                                                                    )}
                                                                </Text>
                                                                <Text style={styles.gstTag}>
                                                                    {c.gstSlab}% GST
                                                                </Text>
                                                            </View>
                                                        </View>
                                                        <View style={styles.stepper}>
                                                            <TouchableOpacity
                                                                style={styles.stepBtn}
                                                                onPress={() =>
                                                                    updateCartQty(c.key, -1)
                                                                }
                                                            >
                                                                <Text style={styles.stepBtnText}>
                                                                    −
                                                                </Text>
                                                            </TouchableOpacity>
                                                            <Text style={styles.stepQty}>
                                                                {c.quantity}
                                                            </Text>
                                                            <TouchableOpacity
                                                                style={styles.stepBtn}
                                                                onPress={() =>
                                                                    updateCartQty(c.key, 1)
                                                                }
                                                            >
                                                                <Text style={styles.stepBtnText}>
                                                                    +
                                                                </Text>
                                                            </TouchableOpacity>
                                                        </View>
                                                    </View>
                                                ))}
                                            </View>
                                        )}
                                    </>
                                )}
                            </View>
                        }
                        renderItem={({ item }) => {
                            const variants = item.variants || [];
                            const firstVar = variants[0];
                            const basePrice = Number(
                                firstVar?.specialPriceINR || firstVar?.priceINR || 0,
                            );
                            const regularPrice = Number(firstVar?.priceINR || 0);
                            const hasSpecial =
                                Boolean(firstVar?.specialPriceINR) &&
                                Number(firstVar?.specialPriceINR) < regularPrice;
                            const qtyInCart = getMenuCartQty(item.id);
                            const singleKey = `menu:${item.id}:${
                                firstVar?.name && firstVar.name !== 'Regular'
                                    ? firstVar.name
                                    : 'Regular'
                            }`;
                            const singleQty =
                                cart.find((c) => c.key === singleKey)?.quantity || 0;

                            if (viewMode === 'cards') {
                                return (
                                    <TouchableOpacity
                                        style={[
                                            styles.gridCard,
                                            qtyInCart > 0 && styles.gridCardSelected,
                                        ]}
                                        activeOpacity={0.8}
                                        onPress={() =>
                                            variants.length > 1
                                                ? setVariantItem(item)
                                                : addMenuToCart(item, 0)
                                        }
                                    >
                                        <View style={styles.gridTop}>
                                            <View
                                                style={[
                                                    styles.vegBox,
                                                    {
                                                        borderColor: item.isVeg
                                                            ? Colors.vegGreen
                                                            : Colors.nonVegRed,
                                                    },
                                                ]}
                                            >
                                                <View
                                                    style={[
                                                        styles.vegDot,
                                                        {
                                                            backgroundColor: item.isVeg
                                                                ? Colors.vegGreen
                                                                : Colors.nonVegRed,
                                                        },
                                                    ]}
                                                />
                                            </View>
                                            {qtyInCart > 0 && (
                                                <View style={styles.gridQtyBadge}>
                                                    <Text style={styles.gridQtyText}>
                                                        {qtyInCart}
                                                    </Text>
                                                </View>
                                            )}
                                        </View>
                                        <Text style={styles.gridName} numberOfLines={2}>
                                            {item.name}
                                        </Text>
                                        <View style={styles.gridPriceRow}>
                                            <Text style={styles.gridPrice}>
                                                {inrFormat(basePrice)}
                                            </Text>
                                            <Text style={styles.gstTag}>
                                                {item.gstSlab ?? 0}% GST
                                            </Text>
                                        </View>
                                        {variants.length > 1 && (
                                            <Text style={styles.variantHint}>
                                                {variants.length} variants
                                            </Text>
                                        )}
                                    </TouchableOpacity>
                                );
                            }

                            return (
                                <TouchableOpacity
                                    style={styles.speedRow}
                                    activeOpacity={0.75}
                                    onPress={() =>
                                        variants.length > 1
                                            ? setVariantItem(item)
                                            : addMenuToCart(item, 0)
                                    }
                                >
                                    <View style={styles.speedLeft}>
                                        <View
                                            style={[
                                                styles.vegBox,
                                                {
                                                    borderColor: item.isVeg
                                                        ? Colors.vegGreen
                                                        : Colors.nonVegRed,
                                                },
                                            ]}
                                        >
                                            <View
                                                style={[
                                                    styles.vegDot,
                                                    {
                                                        backgroundColor: item.isVeg
                                                            ? Colors.vegGreen
                                                            : Colors.nonVegRed,
                                                    },
                                                ]}
                                            />
                                        </View>
                                        <View style={{ flex: 1 }}>
                                            <Text style={styles.itemName} numberOfLines={1}>
                                                {item.name}
                                            </Text>
                                            <View style={styles.itemMetaRow}>
                                                {hasSpecial && (
                                                    <Text style={styles.strikePrice}>
                                                        {inrFormat(regularPrice)}
                                                    </Text>
                                                )}
                                                <Text style={styles.itemPrice}>
                                                    {inrFormat(basePrice)}
                                                </Text>
                                                <Text style={styles.gstTag}>
                                                    {item.gstSlab ?? 0}% GST
                                                </Text>
                                                {variants.length > 1 && (
                                                    <Text style={styles.variantHint}>
                                                        · {variants.length} sizes
                                                    </Text>
                                                )}
                                            </View>
                                        </View>
                                    </View>

                                    {variants.length > 1 ? (
                                        <TouchableOpacity
                                            style={styles.chooseBtn}
                                            onPress={() => setVariantItem(item)}
                                        >
                                            <Text style={styles.chooseBtnText}>
                                                {qtyInCart > 0 ? `(${qtyInCart}) +` : 'Sizes'}
                                            </Text>
                                        </TouchableOpacity>
                                    ) : singleQty > 0 ? (
                                        <View style={styles.stepper}>
                                            <TouchableOpacity
                                                style={styles.stepBtn}
                                                onPress={() => updateCartQty(singleKey, -1)}
                                            >
                                                <Text style={styles.stepBtnText}>−</Text>
                                            </TouchableOpacity>
                                            <Text style={styles.stepQty}>{singleQty}</Text>
                                            <TouchableOpacity
                                                style={styles.stepBtn}
                                                onPress={() => updateCartQty(singleKey, 1)}
                                            >
                                                <Text style={styles.stepBtnText}>+</Text>
                                            </TouchableOpacity>
                                        </View>
                                    ) : (
                                        <TouchableOpacity
                                            style={styles.addBtn}
                                            onPress={() => addMenuToCart(item, 0)}
                                        >
                                            <Text style={styles.addBtnText}>+ Add</Text>
                                        </TouchableOpacity>
                                    )}
                                </TouchableOpacity>
                            );
                        }}
                    />
                ) : (
                    <FlatList
                        data={filteredRetail}
                        keyExtractor={(item) => item.id}
                        contentContainerStyle={[
                            styles.catalogList,
                            { paddingBottom: totalItemsCount > 0 ? 110 : 32 },
                        ]}
                        ListEmptyComponent={
                            <View style={styles.emptySmartWrap}>
                                {retailLoading ? (
                                    <View style={styles.emptyBox}>
                                        <ActivityIndicator color={Colors.saffron} />
                                    </View>
                                ) : (
                                    <View style={styles.emptyNoticeCard}>
                                        <Text style={styles.emptyText}>
                                            No retail items configured.
                                        </Text>
                                        <View style={styles.emptyBtnsRow}>
                                            <TouchableOpacity
                                                style={styles.emptyActionBtn}
                                                onPress={() => setShowCustomModal(true)}
                                            >
                                                <Text style={styles.emptyActionText}>
                                                    + Add Custom Item
                                                </Text>
                                            </TouchableOpacity>
                                            {cart.length > 0 && (
                                                <TouchableOpacity
                                                    style={styles.emptySecondaryBtn}
                                                    onPress={() => setCatalogTab('BILL')}
                                                >
                                                    <Text style={styles.emptySecondaryText}>
                                                        View Bill ({totalItemsCount})
                                                    </Text>
                                                </TouchableOpacity>
                                            )}
                                        </View>
                                    </View>
                                )}
                            </View>
                        }
                        renderItem={({ item }) => {
                            const key = `retail:${item.id}`;
                            const inCartQty = cart.find((c) => c.key === key)?.quantity || 0;
                            const outOfStock = (item.stock ?? 0) <= 0;
                            return (
                                <View style={styles.speedRow}>
                                    <View style={styles.speedLeft}>
                                        <View style={{ flex: 1 }}>
                                            <Text style={styles.itemName} numberOfLines={1}>
                                                {item.name}
                                            </Text>
                                            <View style={styles.itemMetaRow}>
                                                <Text style={styles.itemPrice}>
                                                    {inrFormat(Number(item.priceINR) || 0)}
                                                </Text>
                                                <Text style={styles.gstTag}>
                                                    {item.gstSlab ?? 0}% GST
                                                </Text>
                                                <Text
                                                    style={[
                                                        styles.stockTxt,
                                                        outOfStock && { color: Colors.error },
                                                    ]}
                                                >
                                                    {item.stock} {item.unit || 'pcs'} left
                                                </Text>
                                            </View>
                                        </View>
                                    </View>

                                    {inCartQty > 0 ? (
                                        <View style={styles.stepper}>
                                            <TouchableOpacity
                                                style={styles.stepBtn}
                                                onPress={() => updateCartQty(key, -1)}
                                            >
                                                <Text style={styles.stepBtnText}>−</Text>
                                            </TouchableOpacity>
                                            <Text style={styles.stepQty}>{inCartQty}</Text>
                                            <TouchableOpacity
                                                style={styles.stepBtn}
                                                onPress={() => updateCartQty(key, 1)}
                                            >
                                                <Text style={styles.stepBtnText}>+</Text>
                                            </TouchableOpacity>
                                        </View>
                                    ) : (
                                        <TouchableOpacity
                                            style={[
                                                styles.addBtn,
                                                outOfStock && styles.addBtnDisabled,
                                            ]}
                                            disabled={outOfStock}
                                            onPress={() => addRetailToCart(item)}
                                        >
                                            <Text
                                                style={[
                                                    styles.addBtnText,
                                                    outOfStock && { color: Colors.textMuted },
                                                ]}
                                            >
                                                {outOfStock ? 'Out' : '+ Add'}
                                            </Text>
                                        </TouchableOpacity>
                                    )}
                                </View>
                            );
                        }}
                    />
                )}

                {/* ── Floating Checkout Bar ───────────────────────────────── */}
                {totalItemsCount > 0 && (
                    <View
                        style={[
                            styles.cartFooter,
                            { bottom: Math.max(insets.bottom, Spacing.md) },
                        ]}
                    >
                        <View style={styles.cartBar}>
                            <TouchableOpacity
                                style={styles.cartBarLeftTap}
                                onPress={() => {
                                    haptic('selection');
                                    setCatalogTab(catalogTab === 'BILL' ? 'MENU' : 'BILL');
                                }}
                                activeOpacity={0.8}
                            >
                                <Text style={styles.cartBarSub}>
                                    {totalItemsCount}{' '}
                                    {totalItemsCount === 1 ? 'item' : 'items'} ·{' '}
                                    <Text style={styles.cartBarViewLink}>
                                        {catalogTab === 'BILL' ? 'Browse Menu' : 'View Items ▾'}
                                    </Text>
                                </Text>
                                <Text style={styles.cartBarTotal}>
                                    {inrFormat(payableTotal)}
                                </Text>
                            </TouchableOpacity>
                            <TouchableOpacity
                                style={styles.cartBarBtn}
                                onPress={() => {
                                    haptic('impactLight');
                                    setShowCheckoutSheet(true);
                                }}
                                activeOpacity={0.9}
                            >
                                <Text style={styles.cartBarBtnText}>
                                    {activeTab.editingInvoiceId
                                        ? 'Review Edit →'
                                        : 'Create Invoice →'}
                                </Text>
                            </TouchableOpacity>
                        </View>
                    </View>
                )}

                {/* ── Variant Picker Modal ────────────────────────────────── */}
                <Modal
                    visible={Boolean(variantItem)}
                    transparent
                    animationType="fade"
                    onRequestClose={() => setVariantItem(null)}
                >
                    <View style={styles.centerOverlay}>
                        <TouchableOpacity
                            style={styles.modalBackdrop}
                            activeOpacity={1}
                            onPress={() => setVariantItem(null)}
                        />
                        <View style={styles.dialogCard}>
                            <Text style={styles.dialogTitle}>{variantItem?.name}</Text>
                            <Text style={styles.dialogSub}>Select portion / variant</Text>
                            {(variantItem?.variants || []).map((v, idx) => {
                                const effective = Number(v.specialPriceINR || v.priceINR) || 0;
                                return (
                                    <TouchableOpacity
                                        key={`${v.name}-${idx}`}
                                        style={styles.variantRow}
                                        onPress={() => {
                                            if (variantItem) addMenuToCart(variantItem, idx);
                                            setVariantItem(null);
                                        }}
                                    >
                                        <Text style={styles.variantName}>{v.name}</Text>
                                        <View style={{ flexDirection: 'row', gap: 6 }}>
                                            {v.specialPriceINR && v.specialPriceINR < v.priceINR ? (
                                                <Text style={styles.strikePrice}>
                                                    {inrFormat(v.priceINR)}
                                                </Text>
                                            ) : null}
                                            <Text style={styles.variantPrice}>
                                                {inrFormat(effective)}
                                            </Text>
                                        </View>
                                    </TouchableOpacity>
                                );
                            })}
                        </View>
                    </View>
                </Modal>

                {/* ── Custom Item Modal ───────────────────────────────────── */}
                <Modal
                    visible={showCustomModal}
                    transparent
                    animationType="fade"
                    onRequestClose={() => setShowCustomModal(false)}
                >
                    <KeyboardAvoidingView
                        style={styles.centerOverlay}
                        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
                    >
                        <TouchableOpacity
                            style={styles.modalBackdrop}
                            activeOpacity={1}
                            onPress={() => setShowCustomModal(false)}
                        />
                        <View style={styles.dialogCard}>
                            <Text style={styles.dialogTitle}>Add Custom Item</Text>
                            <Text style={styles.dialogSub}>
                                Ad-hoc item included in invoice & GST breakup
                            </Text>
                            <TextInput
                                style={styles.dialogInput}
                                placeholder="Item name (e.g. Custom Catering)"
                                placeholderTextColor={Colors.textMuted}
                                maxLength={200}
                                value={customName}
                                onChangeText={setCustomName}
                            />
                            <TextInput
                                style={styles.dialogInput}
                                placeholder={`Price (${getMobileCurrencySymbol().trim()})`}
                                placeholderTextColor={Colors.textMuted}
                                keyboardType="decimal-pad"
                                value={customPrice}
                                onChangeText={setCustomPrice}
                            />
                            <Text style={styles.fieldLabel}>{getMobileTaxConfig().taxLabel || 'Tax'} Rate</Text>
                            <View style={styles.slabRow}>
                                {([0, 5, 12, 18] as const).map((slab) => (
                                    <TouchableOpacity
                                        key={slab}
                                        style={[
                                            styles.slabBtn,
                                            customGst === slab && styles.slabBtnActive,
                                        ]}
                                        onPress={() => setCustomGst(slab)}
                                    >
                                        <Text
                                            style={[
                                                styles.slabText,
                                                customGst === slab && styles.slabTextActive,
                                            ]}
                                        >
                                            {slab}%
                                        </Text>
                                    </TouchableOpacity>
                                ))}
                            </View>
                            <View style={styles.dialogActions}>
                                <TouchableOpacity
                                    style={styles.dialogCancel}
                                    onPress={() => setShowCustomModal(false)}
                                >
                                    <Text style={styles.dialogCancelText}>Cancel</Text>
                                </TouchableOpacity>
                                <TouchableOpacity
                                    style={styles.dialogSave}
                                    onPress={handleAddCustomItem}
                                >
                                    <Text style={styles.dialogSaveText}>Add to Bill</Text>
                                </TouchableOpacity>
                            </View>
                        </View>
                    </KeyboardAvoidingView>
                </Modal>

                {/* ── Checkout & Payment Sheet Modal ──────────────────────── */}
                <Modal
                    visible={showCheckoutSheet}
                    transparent
                    animationType="slide"
                    onRequestClose={() => setShowCheckoutSheet(false)}
                >
                    <KeyboardAvoidingView
                        style={styles.sheetOverlay}
                        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
                    >
                        <TouchableOpacity
                            style={styles.modalBackdrop}
                            activeOpacity={1}
                            onPress={() => setShowCheckoutSheet(false)}
                        />
                        <View
                            style={[
                                styles.sheet,
                                { paddingBottom: Math.max(insets.bottom, Spacing.xl) },
                            ]}
                        >
                            <View style={styles.handle} />
                            <View style={styles.sheetHeader}>
                                <Text style={styles.sheetTitle}>
                                    {activeTab.editingInvoiceId
                                        ? 'Update Invoice'
                                        : 'Invoice & Payment'}
                                </Text>
                                <TouchableOpacity
                                    onPress={() => {
                                        updateActiveTab({ cart: [], pendingOrderId: null });
                                        setShowCheckoutSheet(false);
                                    }}
                                >
                                    <Text style={styles.clearText}>Clear</Text>
                                </TouchableOpacity>
                            </View>

                            <ScrollView
                                showsVerticalScrollIndicator={false}
                                contentContainerStyle={styles.sheetScrollContent}
                                keyboardShouldPersistTaps="handled"
                            >
                                {/* Line Items */}
                                {cart.map((entry) => (
                                    <View key={entry.key} style={styles.cartRow}>
                                        <View style={{ flex: 1, marginRight: Spacing.sm }}>
                                            <Text style={styles.cartItemName} numberOfLines={1}>
                                                {entry.name}
                                                {entry.variantName ? ` (${entry.variantName})` : ''}
                                            </Text>
                                            <Text style={styles.cartItemMeta}>
                                                {formatMoney(entry.price)} × {entry.quantity} ·{' '}
                                                {entry.gstSlab}% {getMobileTaxConfig().taxLabel || 'Tax'}
                                            </Text>
                                        </View>
                                        <View style={styles.stepperSmall}>
                                            <TouchableOpacity
                                                style={styles.stepBtnSm}
                                                onPress={() => updateCartQty(entry.key, -1)}
                                            >
                                                <Text style={styles.stepBtnSmText}>−</Text>
                                            </TouchableOpacity>
                                            <Text style={styles.stepQtySm}>{entry.quantity}</Text>
                                            <TouchableOpacity
                                                style={styles.stepBtnSm}
                                                onPress={() => updateCartQty(entry.key, 1)}
                                            >
                                                <Text style={styles.stepBtnSmText}>+</Text>
                                            </TouchableOpacity>
                                        </View>
                                        <Text style={styles.cartLineTotal}>
                                            {inrFormat(entry.price * entry.quantity)}
                                        </Text>
                                    </View>
                                ))}

                                {/* Optional DOB for Loyalty / Birthday */}
                                <View style={styles.dobRow}>
                                    <Text style={styles.fieldLabel}>Customer DOB (Optional)</Text>
                                    <TextInput
                                        style={styles.dobInput}
                                        placeholder="DD/MM/YYYY"
                                        placeholderTextColor={Colors.textMuted}
                                        keyboardType="number-pad"
                                        maxLength={10}
                                        value={activeTab.customerDob}
                                        onChangeText={(txt) => {
                                            const d = txt.replace(/\D/g, '').slice(0, 8);
                                            let f = '';
                                            if (d.length > 0) f += d.slice(0, 2);
                                            if (d.length > 2) f += '/' + d.slice(2, 4);
                                            if (d.length > 4) f += '/' + d.slice(4, 8);
                                            updateActiveTab({ customerDob: f });
                                        }}
                                    />
                                </View>

                                {/* Discount Section */}
                                <View style={styles.sectionBox}>
                                    <TouchableOpacity
                                        style={styles.sectionToggle}
                                        onPress={() =>
                                            updateActiveTab({
                                                showDiscount: !activeTab.showDiscount,
                                            })
                                        }
                                    >
                                        <Text style={styles.fieldLabel}>
                                            Discount{' '}
                                            {manualDiscountFlat > 0
                                                ? `(−${inrFormat(manualDiscountFlat)})`
                                                : ''}
                                        </Text>
                                        <Text style={styles.toggleLink}>
                                            {activeTab.showDiscount ? 'Hide' : '+ Apply'}
                                        </Text>
                                    </TouchableOpacity>

                                    {activeTab.showDiscount &&
                                        (canApplyDiscount ? (
                                            <View style={styles.discountRow}>
                                                <View style={styles.dcTypeSwitch}>
                                                    {(['PERCENT', 'FLAT'] as const).map((dt) => (
                                                        <TouchableOpacity
                                                            key={dt}
                                                            style={[
                                                                styles.dcTypeBtn,
                                                                activeTab.discountType === dt &&
                                                                    styles.dcTypeBtnActive,
                                                            ]}
                                                            onPress={() =>
                                                                updateActiveTab({
                                                                    discountType: dt,
                                                                })
                                                            }
                                                        >
                                                            <Text
                                                                style={[
                                                                    styles.dcTypeText,
                                                                    activeTab.discountType === dt &&
                                                                        styles.dcTypeTextActive,
                                                                ]}
                                                            >
                                                                {dt === 'PERCENT' ? '% Off' : `${getMobileCurrencySymbol().trim()} Flat`}
                                                            </Text>
                                                        </TouchableOpacity>
                                                    ))}
                                                </View>
                                                <TextInput
                                                    style={styles.dcInput}
                                                    placeholder={
                                                        activeTab.discountType === 'PERCENT'
                                                            ? '0–100'
                                                            : `Amount (${getMobileCurrencySymbol().trim()})`
                                                    }
                                                    placeholderTextColor={Colors.textMuted}
                                                    keyboardType="decimal-pad"
                                                    value={activeTab.discountVal}
                                                    onChangeText={(val) =>
                                                        updateActiveTab({ discountVal: val })
                                                    }
                                                />
                                            </View>
                                        ) : (
                                            <Text style={styles.permHint}>
                                                Discount permission (APPLY_DISCOUNT) not enabled for
                                                your role.
                                            </Text>
                                        ))}
                                </View>

                                {/* Server-Authoritative Loyalty, Offers, Stamps, Wallet, Consent & NBO Panels */}
                                {capabilities.status === 'UNKNOWN' && !activeTab.editingInvoiceId && (
                                    <Text style={[styles.permHint, { color: Colors.warning, marginBottom: 6 }]}>
                                        Offers unavailable, retrying
                                    </Text>
                                )}
                                {!capabilities.legacyMode && !activeTab.editingInvoiceId && (
                                    <View>
                                        {billOffers.state.paymentStatusMessage && (
                                            <Text style={[styles.permHint, { color: Colors.info, marginBottom: 4 }]}>
                                                {billOffers.state.paymentStatusMessage}
                                            </Text>
                                        )}
                                        {capabilities.flags.loyaltyEnabled && serverPreview?.customer && (
                                            <LoyaltyPanel
                                                preview={serverPreview}
                                                redeemPointsInput={billOffers.state.redeemPointsInput}
                                                applyTierDiscount={billOffers.state.applyTierDiscount}
                                                referralCode={billOffers.state.referralCode}
                                                pointsOtpToken={billOffers.state.pointsOtpToken}
                                                pointsOtpVerifiedPoints={billOffers.state.pointsOtpVerifiedPoints}
                                                isLoading={billOffers.state.previewLoading}
                                                disabled={submitting}
                                                offerError={billOffers.state.offerError}
                                                onChangeRedeemPoints={billOffers.setRedeemPoints}
                                                onToggleTierDiscount={billOffers.setApplyTierDiscount}
                                                onChangeReferralCode={billOffers.setReferralCode}
                                                onPointsOtpVerified={billOffers.setPointsOtp}
                                            />
                                        )}
                                        {(capabilities.flags.couponsEnabled || capabilities.flags.rewardsEnabled) && (
                                            <OffersPanel
                                                preview={serverPreview}
                                                couponsEnabled={capabilities.flags.couponsEnabled}
                                                rewardsEnabled={capabilities.flags.rewardsEnabled}
                                                appliedCouponCodeInput={billOffers.state.couponCode}
                                                appliedVoucherCodeInput={billOffers.state.voucherCode}
                                                exclusivityMessage={billOffers.state.exclusivityMessage}
                                                offerError={billOffers.state.offerError}
                                                customerPhone={billOffers.state.customerPhone || activeTab.customerPhone}
                                                disabled={submitting}
                                                onApplyCoupon={billOffers.applyCouponCode}
                                                onApplyVoucher={billOffers.applyVoucherCode}
                                                onRemoveAutoCoupon={billOffers.removeAutoCoupon}
                                                onAddFreeItem={(freeItem) => {
                                                    const match = menuItems.find(
                                                        (m) => m.id === freeItem.menuItemId || m.name === freeItem.name,
                                                    );
                                                    if (match) addMenuToCart(match, 0);
                                                }}
                                                onRefreshPreview={billOffers.refreshNow}
                                            />
                                        )}
                                        {capabilities.flags.stampsEnabled && (
                                            <StampsLine stamps={serverPreview?.stampsPreview} />
                                        )}
                                        {capabilities.flags.walletEnabled && (
                                            <WalletPanel
                                                wallet={serverPreview?.wallet}
                                                customerPhone={billOffers.state.customerPhone || activeTab.customerPhone}
                                                walletAmountInput={billOffers.state.walletAmountInput}
                                                walletOtpToken={billOffers.state.walletOtpToken}
                                                walletOtpVerifiedAmountINR={billOffers.state.walletOtpVerifiedAmountINR}
                                                grandTotalINR={payableTotal}
                                                disabled={submitting}
                                                onChangeWalletAmount={billOffers.setWalletAmount}
                                                onWalletOtpVerified={billOffers.setWalletOtp}
                                            />
                                        )}
                                        <ConsentCapture
                                            enabled={capabilities.flags.consentCaptureEnabled}
                                            isNewCustomer={!serverPreview?.customer || (serverPreview.customer.totalVisits ?? 0) === 0}
                                            value={billOffers.state.consent}
                                            disabled={submitting}
                                            onChange={billOffers.setConsent}
                                        />
                                        <SuggestionChips
                                            suggestions={serverPreview?.suggestions}
                                            customerId={serverPreview?.customer?._id || serverPreview?.customer?.id}
                                            canIssueVoucher={canIssueManualVoucher}
                                            onApplyCouponCode={billOffers.applyCouponCode}
                                            onVoucherIssued={(code) => {
                                                billOffers.applyVoucherCode(code);
                                                billOffers.refreshNow();
                                            }}
                                        />
                                    </View>
                                )}

                                {/* Totals & Tax Breakdown */}
                                <View style={styles.totalsCard}>
                                    <View style={styles.totalRow}>
                                        <Text style={styles.totalSubLabel}>
                                            Subtotal ({getMobileTaxConfig().pricingMode === 'EXCLUSIVE' ? 'Excl.' : 'Incl.'} {formatMoney(totalGST)} {getMobileTaxConfig().taxLabel || 'Tax'})
                                        </Text>
                                        <Text style={styles.totalSubVal}>
                                            {formatMoney(subtotal)}
                                        </Text>
                                    </View>
                                    {gstBreakup
                                        .filter((g) => g.slab > 0)
                                        .map((g) => (
                                            <View key={g.slab} style={styles.totalRow}>
                                                <Text style={styles.gstDetailTxt}>
                                                    {getMobileTaxConfig().mode === 'INDIA_GST'
                                                        ? `GST ${g.slab}% (CGST ${formatMoney(g.cgst)} + SGST ${formatMoney(g.sgst)})`
                                                        : `${getMobileTaxConfig().taxLabel || 'Tax'} ${g.slab}% (${formatMoney(g.cgst + g.sgst)})`}
                                                </Text>
                                                <Text style={styles.gstDetailTxt}>
                                                    Taxable {formatMoney(g.taxableAmount)}
                                                </Text>
                                            </View>
                                        ))}
                                    {totalDiscountFlat > 0 && (
                                        <View style={styles.totalRow}>
                                            <Text style={[styles.totalSubLabel, { color: Colors.success }]}>
                                                Discount
                                            </Text>
                                            <Text style={[styles.totalSubVal, { color: Colors.success }]}>
                                                −{formatMoney(totalDiscountFlat)}
                                            </Text>
                                        </View>
                                    )}
                                    {roundOff !== 0 && (
                                        <View style={styles.totalRow}>
                                            <Text style={styles.gstDetailTxt}>Round-off</Text>
                                            <Text style={styles.gstDetailTxt}>
                                                {roundOff >= 0 ? '+' : ''}{formatMoney(roundOff)}
                                            </Text>
                                        </View>
                                    )}
                                    <View style={styles.grandRow}>
                                        <Text style={styles.grandLabel}>Payable Total</Text>
                                        <Text style={styles.grandVal}>
                                            {formatMoney(payableTotal)}
                                        </Text>
                                    </View>
                                </View>

                                {/* Send to Kitchen Toggle (persisted forever per device & user) */}
                                {!activeTab.editingInvoiceId && (
                                    <View style={styles.waRow}>
                                        <View style={{ flex: 1, paddingRight: 10 }}>
                                            <View style={styles.kdsLabelRow}>
                                                <Text style={styles.waLabel}>Send to Kitchen (KDS)</Text>
                                                <View
                                                    style={[
                                                        styles.kdsStateBadge,
                                                        sendToKitchen
                                                            ? styles.kdsStateBadgeOn
                                                            : styles.kdsStateBadgeOff,
                                                    ]}
                                                >
                                                    <Text
                                                        style={[
                                                            styles.kdsStateTxt,
                                                            sendToKitchen
                                                                ? styles.kdsStateTxtOn
                                                                : styles.kdsStateTxtOff,
                                                        ]}
                                                    >
                                                        {sendToKitchen ? 'ON' : 'OFF'}
                                                    </Text>
                                                </View>
                                            </View>
                                            <Text style={styles.kdsSubLabel}>
                                                {sendToKitchen
                                                    ? 'Direct invoices will push KOT to kitchen display'
                                                    : 'Direct invoices skip kitchen display'}
                                            </Text>
                                        </View>
                                        <Switch
                                            value={sendToKitchen}
                                            onValueChange={handleToggleSendToKitchen}
                                            trackColor={{
                                                false: Colors.gray300,
                                                true: Colors.saffron,
                                            }}
                                            style={styles.waSwitch}
                                        />
                                    </View>
                                )}

                                {/* WhatsApp Receipt Toggle */}
                                <View style={styles.waRow}>
                                    <Text style={styles.waLabel}>Send WhatsApp Receipt</Text>
                                    <Switch
                                        value={activeTab.sendWhatsApp}
                                        onValueChange={(v) =>
                                            updateActiveTab({ sendWhatsApp: v })
                                        }
                                        trackColor={{
                                            false: Colors.gray300,
                                            true: Colors.success,
                                        }}
                                        style={styles.waSwitch}
                                    />
                                </View>

                                {/* Print Invoice via Paired Web Counter Printer */}
                                <PrintViaWebToggle
                                    disabled={submitting}
                                    onPairPress={() => setLocalPrintSheetOpen(true)}
                                />

                                {/* 5 Payment Modes */}
                                <Text style={[styles.fieldLabel, { marginTop: Spacing.sm }]}>
                                    Payment Mode
                                </Text>
                                <View style={styles.payGrid}>
                                    {(
                                        ['CASH', 'UPI', 'CARD', 'SPLIT', 'ADVANCE'] as PosPaymentMode[]
                                    ).map((mode) => {
                                        const active = activeTab.paymentMode === mode;
                                        return (
                                            <TouchableOpacity
                                                key={mode}
                                                style={[
                                                    styles.payBtn,
                                                    active && styles.payBtnActive,
                                                ]}
                                                onPress={() => handleSelectPaymentMode(mode)}
                                            >
                                                <Text
                                                    style={[
                                                        styles.payBtnText,
                                                        active && styles.payBtnTextActive,
                                                    ]}
                                                >
                                                    {mode === 'ADVANCE' ? 'Bal' : mode}
                                                </Text>
                                            </TouchableOpacity>
                                        );
                                    })}
                                </View>

                                {/* Cash Tendered & Change Calculator */}
                                {activeTab.paymentMode === 'CASH' && (
                                    <View style={styles.cashBox}>
                                        <TextInput
                                            style={styles.cashInput}
                                            placeholder={`Cash Received (Default ${inrFormat(payableTotal)})`}
                                            placeholderTextColor={Colors.textMuted}
                                            keyboardType="decimal-pad"
                                            value={activeTab.cashReceived}
                                            onChangeText={(v) =>
                                                updateActiveTab({ cashReceived: v })
                                            }
                                        />
                                        {cashChange > 0 && (
                                            <Text style={styles.changeText}>
                                                Change due: {inrFormat(cashChange)}
                                            </Text>
                                        )}
                                    </View>
                                )}

                                {/* Split Payment Builder */}
                                {activeTab.paymentMode === 'SPLIT' && (
                                    <View style={styles.splitBox}>
                                        {activeTab.splits.map((sp, i) => (
                                            <View key={i} style={styles.splitRow}>
                                                <View style={styles.splitModes}>
                                                    {(['CASH', 'UPI', 'CARD', 'ADVANCE'] as SplitMode[]).map(
                                                        (sm) => (
                                                            <TouchableOpacity
                                                                key={sm}
                                                                style={[
                                                                    styles.splitModeChip,
                                                                    sp.mode === sm &&
                                                                        styles.splitModeChipActive,
                                                                ]}
                                                                onPress={() =>
                                                                    updateActiveTab({
                                                                        splits: activeTab.splits.map(
                                                                            (row, idx) =>
                                                                                idx === i
                                                                                    ? {
                                                                                          ...row,
                                                                                          mode: sm,
                                                                                      }
                                                                                    : row,
                                                                        ),
                                                                    })
                                                                }
                                                            >
                                                                <Text
                                                                    style={[
                                                                        styles.splitModeTxt,
                                                                        sp.mode === sm && {
                                                                            color: Colors.white,
                                                                        },
                                                                    ]}
                                                                >
                                                                    {sm === 'ADVANCE' ? 'Bal' : sm}
                                                                </Text>
                                                            </TouchableOpacity>
                                                        ),
                                                    )}
                                                </View>
                                                <TextInput
                                                    style={styles.splitAmtInput}
                                                    keyboardType="numeric"
                                                    placeholder={`${getMobileCurrencySymbol().trim()}0`}
                                                    value={sp.amountINR ? String(sp.amountINR) : ''}
                                                    onChangeText={(txt) =>
                                                        updateActiveTab({
                                                            splits: activeTab.splits.map(
                                                                (row, idx) =>
                                                                    idx === i
                                                                        ? {
                                                                              ...row,
                                                                              amountINR:
                                                                                  Number(txt) || 0,
                                                                          }
                                                                        : row,
                                                            ),
                                                        })
                                                    }
                                                />
                                                {activeTab.splits.length > 1 && (
                                                    <TouchableOpacity
                                                        onPress={() =>
                                                            updateActiveTab({
                                                                splits: activeTab.splits.filter(
                                                                    (_, idx) => idx !== i,
                                                                ),
                                                            })
                                                        }
                                                    >
                                                        <Text style={styles.removeSplit}>×</Text>
                                                    </TouchableOpacity>
                                                )}
                                            </View>
                                        ))}
                                        <View style={styles.splitFoot}>
                                            <TouchableOpacity
                                                onPress={() =>
                                                    updateActiveTab({
                                                        splits: [
                                                            ...activeTab.splits,
                                                            {
                                                                mode: 'UPI',
                                                                amountINR: Math.max(
                                                                    0,
                                                                    payableTotal - splitsTotal,
                                                                ),
                                                            },
                                                        ],
                                                    })
                                                }
                                            >
                                                <Text style={styles.addSplitLink}>
                                                    + Add Split (Fill Rest)
                                                </Text>
                                            </TouchableOpacity>
                                            <Text
                                                style={[
                                                    styles.splitStatus,
                                                    {
                                                        color: splitInvalid
                                                            ? Colors.error
                                                            : Colors.success,
                                                    },
                                                ]}
                                            >
                                                {inrFormat(splitsTotal)} / {inrFormat(payableTotal)}
                                            </Text>
                                        </View>
                                    </View>
                                )}
                            </ScrollView>

                            {/* Checkout Action Buttons */}
                            <View style={styles.actionsRow}>
                                {!activeTab.editingInvoiceId && (
                                    <TouchableOpacity
                                        style={styles.kotOnlyBtn}
                                        onPress={() => submitInvoice(false)}
                                        disabled={submitting}
                                    >
                                        <Text style={styles.kotOnlyText}>KOT Only</Text>
                                    </TouchableOpacity>
                                )}
                                <TouchableOpacity
                                    style={[
                                        styles.settleBtn,
                                        (submitting || splitInvalid) && { opacity: 0.5 },
                                    ]}
                                    onPress={() => submitInvoice(true)}
                                    disabled={submitting || splitInvalid}
                                >
                                    {submitting ? (
                                        <ActivityIndicator color={Colors.white} />
                                    ) : (
                                        <Text style={styles.settleBtnText}>
                                            {activeTab.editingInvoiceId
                                                ? `Update Invoice · ${inrFormat(payableTotal)}`
                                                : `Create Invoice · ${inrFormat(payableTotal)}`}
                                        </Text>
                                    )}
                                </TouchableOpacity>
                            </View>
                        </View>
                    </KeyboardAvoidingView>
                </Modal>

                {/* ── Post-Creation Invoice Receipt Modal ─────────────────── */}
                <Modal
                    visible={Boolean(receiptInvoice)}
                    animationType="slide"
                    presentationStyle="pageSheet"
                    onRequestClose={() => setReceiptInvoice(null)}
                >
                    {receiptInvoice && (
                        <View style={[styles.receiptRoot, { paddingTop: Spacing.xl }]}>
                            <View style={styles.receiptHeader}>
                                <View style={styles.successBadge}>
                                    <Text style={styles.successCheck}>✓</Text>
                                </View>
                                <Text style={styles.receiptHeading}>Invoice Created</Text>
                                <Text style={styles.receiptSubHeading}>
                                    {receiptInvoice.invoiceNumber} · Synced across Web & KDS
                                </Text>
                                {(printingViaWeb || printNotice) && (
                                    <View
                                        style={[
                                            styles.printNoticePill,
                                            printingViaWeb
                                                ? styles.printNoticeInfo
                                                : printNotice?.success
                                                  ? styles.printNoticeOk
                                                  : styles.printNoticeErr,
                                        ]}
                                    >
                                        <Text
                                            style={[
                                                styles.printNoticeText,
                                                printingViaWeb
                                                    ? { color: Colors.textSecondary }
                                                    : printNotice?.success
                                                      ? { color: '#166534' }
                                                      : { color: Colors.error },
                                            ]}
                                            numberOfLines={2}
                                        >
                                            {printingViaWeb
                                                ? 'Sending invoice to paired counter printer…'
                                                : printNotice?.success
                                                  ? `Printed on ${printNotice.printerName || 'Counter Printer'}`
                                                  : printNotice?.errorMessage || 'Remote print failed'}
                                        </Text>
                                    </View>
                                )}
                            </View>

                            <ScrollView contentContainerStyle={styles.receiptBody}>
                                <View style={styles.receiptPaper}>
                                    <Text style={styles.restName}>
                                        {restaurantPrintInfo?.name || 'BhojanTech'}
                                    </Text>
                                    {restaurantPrintInfo?.address ? (
                                        <Text style={styles.restMeta}>
                                            {restaurantPrintInfo.address}
                                        </Text>
                                    ) : null}
                                    {restaurantPrintInfo?.gstin ? (
                                        <Text style={styles.restMeta}>
                                            GSTIN: {restaurantPrintInfo.gstin}
                                        </Text>
                                    ) : null}

                                    <View style={styles.paperDivider} />

                                    <View style={styles.metaPair}>
                                        <Text style={styles.metaKey}>Invoice</Text>
                                        <Text style={styles.metaVal}>
                                            {receiptInvoice.invoiceNumber}
                                        </Text>
                                    </View>
                                    <View style={styles.metaPair}>
                                        <Text style={styles.metaKey}>Customer</Text>
                                        <Text style={styles.metaVal}>
                                            {receiptInvoice.customerName || 'Walk-in Customer'}
                                            {receiptInvoice.customerPhone &&
                                            receiptInvoice.customerPhone !== '9999999999'
                                                ? ` (${receiptInvoice.customerPhone})`
                                                : ''}
                                        </Text>
                                    </View>
                                    <View style={styles.metaPair}>
                                        <Text style={styles.metaKey}>Payment</Text>
                                        <Text style={styles.metaVal}>
                                            {receiptInvoice.paymentMode}
                                        </Text>
                                    </View>

                                    <View style={styles.paperDivider} />

                                    {(receiptInvoice.lineItems || []).map((li, i) => (
                                        <View key={i} style={styles.paperLine}>
                                            <Text style={[styles.paperItemName, { flex: 1 }]}>
                                                {li.name}
                                                {li.variantName ? ` (${li.variantName})` : ''} ×{' '}
                                                {li.quantity}
                                            </Text>
                                            <Text style={styles.paperItemAmt}>
                                                {inrFormat(li.lineTotal)}
                                            </Text>
                                        </View>
                                    ))}

                                    <View style={styles.paperDivider} />

                                    <View style={styles.metaPair}>
                                        <Text style={styles.metaKey}>Subtotal</Text>
                                        <Text style={styles.metaVal}>
                                            {formatMoney(receiptInvoice.subtotalINR || 0)}
                                        </Text>
                                    </View>
                                    {receiptInvoice.discount?.flatAmount ? (
                                        <View style={styles.metaPair}>
                                            <Text style={[styles.metaKey, { color: Colors.success }]}>
                                                Discount
                                            </Text>
                                            <Text style={[styles.metaVal, { color: Colors.success }]}>
                                                −{formatMoney(receiptInvoice.discount.flatAmount)}
                                            </Text>
                                        </View>
                                    ) : null}
                                    <View style={styles.metaPair}>
                                        <Text style={styles.metaKey}>
                                            {getMobileTaxConfig().taxLabel || 'Tax'} ({getMobileTaxConfig().pricingMode === 'EXCLUSIVE' ? 'Exclusive' : 'Inclusive'})
                                        </Text>
                                        <Text style={styles.metaVal}>
                                            {formatMoney(receiptInvoice.totalGSTINR || 0)}
                                        </Text>
                                    </View>
                                    <View style={[styles.metaPair, { marginTop: 6 }]}>
                                        <Text style={styles.paperGrandLabel}>Grand Total</Text>
                                        <Text style={styles.paperGrandVal}>
                                            {formatMoney(receiptInvoice.grandTotalINR)}
                                        </Text>
                                    </View>
                                    {receiptInvoice.totalInWords ? (
                                        <Text style={styles.wordsTxt}>
                                            {receiptInvoice.totalInWords}
                                        </Text>
                                    ) : null}
                                </View>
                            </ScrollView>

                            <View
                                style={[
                                    styles.receiptActions,
                                    { paddingBottom: Math.max(insets.bottom, Spacing.lg) },
                                ]}
                            >
                                <View style={styles.receiptActionRow}>
                                    <TouchableOpacity
                                        style={[
                                            styles.receiptSecBtn,
                                            styles.receiptPrintBtn,
                                        ]}
                                        onPress={handleManualWebPrint}
                                        disabled={printingViaWeb}
                                    >
                                        <Text style={styles.receiptPrintText}>
                                            {printingViaWeb ? 'Printing…' : 'Print'}
                                        </Text>
                                    </TouchableOpacity>
                                    <TouchableOpacity
                                        style={styles.receiptSecBtn}
                                        onPress={handleShareReceipt}
                                    >
                                        <Text style={styles.receiptSecText}>Share</Text>
                                    </TouchableOpacity>
                                    <TouchableOpacity
                                        style={styles.receiptSecBtn}
                                        onPress={handleResendWhatsApp}
                                        disabled={resendingWA}
                                    >
                                        <Text style={styles.receiptSecText}>
                                            {resendingWA ? 'Sending…' : 'WhatsApp'}
                                        </Text>
                                    </TouchableOpacity>
                                    <TouchableOpacity
                                        style={styles.receiptSecBtn}
                                        onPress={() => handleEditFromReceipt(receiptInvoice)}
                                    >
                                        <Text style={styles.receiptSecText}>Edit Bill</Text>
                                    </TouchableOpacity>
                                </View>
                                <TouchableOpacity
                                    style={styles.receiptDoneBtn}
                                    onPress={() => {
                                        setPrintNotice(null);
                                        setReceiptInvoice(null);
                                    }}
                                >
                                    <Text style={styles.receiptDoneText}>Done · New Bill</Text>
                                </TouchableOpacity>
                            </View>

                            <PrinterBridgeOverlay
                                visible={localPrintSheetOpen}
                                onClose={() => setLocalPrintSheetOpen(false)}
                            />
                        </View>
                    )}
                </Modal>

                <PrinterBridgeOverlay
                    visible={localPrintSheetOpen && !receiptInvoice}
                    onClose={() => setLocalPrintSheetOpen(false)}
                />

                {showBarcodeScanner && (
                    <View style={styles.scannerOverlay}>
                        <QRScanner
                            continuous
                            allowSimulate={false}
                            title="Scan Item Barcode"
                            subtitle="Scan product barcodes entered in Web Retail or Menu"
                            feedback={scanFeedback}
                            onScan={(code) => {
                                void handleBarcodeScan(code, true);
                            }}
                            onClose={() => setShowBarcodeScanner(false)}
                        />
                    </View>
                )}
            </View>
        </Modal>
    );
}

// ─── Styles ──────────────────────────────────────────────────────────────────

const HAIRLINE = 'rgba(17, 24, 39, 0.07)';

const styles = StyleSheet.create({
    root: { flex: 1, backgroundColor: '#F6F6F4' },
    header: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        backgroundColor: Colors.white,
        paddingHorizontal: Spacing.lg,
        paddingVertical: 12,
        borderBottomWidth: 1,
        borderBottomColor: HAIRLINE,
    },
    closeBtn: { paddingVertical: 4, paddingRight: 8 },
    closeBtnText: { fontSize: 15, fontWeight: '600', color: Colors.textSecondary },
    headerCenter: { alignItems: 'center' },
    headerRight: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    headerTitle: { fontSize: 17, fontWeight: '800', color: Colors.textPrimary, letterSpacing: -0.3 },
    headerSub: { fontSize: 10, fontWeight: '600', color: Colors.textMuted },
    customBtn: {
        backgroundColor: '#FFF7ED',
        borderWidth: 1,
        borderColor: Colors.saffron + '40',
        paddingHorizontal: 11,
        paddingVertical: 6,
        borderRadius: Radius.full,
    },
    customBtnText: { fontSize: 12, fontWeight: '700', color: Colors.saffronDark },

    tabsStrip: {
        backgroundColor: Colors.white,
        borderBottomWidth: 1,
        borderBottomColor: HAIRLINE,
    },
    tabsScroll: { paddingHorizontal: Spacing.lg, paddingVertical: 8, gap: 8, alignItems: 'center' },
    draftTab: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        backgroundColor: '#F3F4F6',
        paddingHorizontal: 12,
        paddingVertical: 6,
        borderRadius: Radius.full,
    },
    draftTabActive: { backgroundColor: '#161618' },
    draftTabText: { fontSize: 12, fontWeight: '700', color: Colors.textSecondary },
    draftTabTextActive: { color: Colors.white },
    draftBadge: {
        backgroundColor: '#161618',
        borderRadius: 9,
        minWidth: 18,
        height: 18,
        paddingHorizontal: 5,
        justifyContent: 'center',
        alignItems: 'center',
    },
    draftBadgeActive: { backgroundColor: Colors.saffron },
    draftBadgeText: { color: Colors.white, fontSize: 10, fontWeight: '800' },
    draftBadgeTextActive: { color: Colors.white },
    tabCloseX: { fontSize: 16, fontWeight: '700', color: Colors.textMuted, marginLeft: 2 },
    newTabBtn: {
        borderWidth: 1,
        borderStyle: 'dashed',
        borderColor: Colors.gray300,
        paddingHorizontal: 11,
        paddingVertical: 5,
        borderRadius: Radius.full,
    },
    newTabBtnText: { fontSize: 12, fontWeight: '700', color: Colors.textSecondary },

    controlsBox: {
        backgroundColor: Colors.white,
        paddingHorizontal: Spacing.lg,
        paddingTop: Spacing.sm,
        paddingBottom: Spacing.sm,
        borderBottomWidth: 1,
        borderBottomColor: HAIRLINE,
        gap: 8,
    },
    customerRow: { flexDirection: 'row', gap: 8 },
    custInput: {
        backgroundColor: '#F8FAFC',
        borderWidth: 1,
        borderColor: HAIRLINE,
        borderRadius: Radius.md,
        paddingHorizontal: 11,
        paddingVertical: 9,
        fontSize: 13,
        color: Colors.textPrimary,
        fontWeight: '500',
    },
    custInputMatched: { borderColor: Colors.success, backgroundColor: '#ECFDF5' },
    suggBox: {
        backgroundColor: Colors.white,
        borderRadius: Radius.md,
        borderWidth: 1,
        borderColor: HAIRLINE,
        ...Shadows.card,
    },
    suggRow: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        paddingHorizontal: 12,
        paddingVertical: 9,
        borderBottomWidth: 1,
        borderBottomColor: HAIRLINE,
    },
    suggName: { fontSize: 13, fontWeight: '600', color: Colors.textPrimary },
    suggPhone: { fontSize: 12, fontWeight: '500', color: Colors.textMuted, fontVariant: ['tabular-nums'] },
    crmBanner: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
        backgroundColor: '#ECFDF5',
        borderRadius: Radius.md,
        paddingHorizontal: 10,
        paddingVertical: 6,
    },
    crmLeft: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    crmTier: {
        fontSize: 10,
        fontWeight: '800',
        color: '#065F46',
        backgroundColor: '#A7F3D0',
        paddingHorizontal: 6,
        paddingVertical: 2,
        borderRadius: 4,
    },
    crmPts: { fontSize: 12, fontWeight: '600', color: '#065F46' },
    tierToggle: {
        backgroundColor: Colors.white,
        borderWidth: 1,
        borderColor: '#10B981',
        paddingHorizontal: 8,
        paddingVertical: 3,
        borderRadius: Radius.full,
    },
    tierToggleActive: { backgroundColor: '#059669' },
    tierToggleText: { fontSize: 11, fontWeight: '700', color: '#065F46' },

    searchRow: { flexDirection: 'row', gap: 8, alignItems: 'center' },
    searchInput: {
        flex: 1,
        backgroundColor: '#F3F4F6',
        borderRadius: Radius.md,
        paddingHorizontal: 12,
        paddingVertical: 9,
        fontSize: 13,
        color: Colors.textPrimary,
    },
    scanIconBtn: {
        width: 38,
        height: 38,
        borderRadius: 12,
        backgroundColor: AppleColors.skyBg,
        borderWidth: 1,
        borderColor: AppleColors.blueVibrant + '28',
        alignItems: 'center',
        justifyContent: 'center',
        ...AppleShadows.circleBtn,
    },
    scanBanner: {
        borderRadius: AppleRadius.squircleSm,
        paddingHorizontal: 11,
        paddingVertical: 7,
        borderWidth: 1,
    },
    scanBannerOk: {
        backgroundColor: '#F0FDF4',
        borderColor: '#BBF7D0',
    },
    scanBannerErr: {
        backgroundColor: '#FEF2F2',
        borderColor: '#FECACA',
    },
    scanBannerText: {
        fontSize: 12,
        fontWeight: '700',
    },
    scannerOverlay: {
        ...StyleSheet.absoluteFillObject,
        zIndex: 1200,
        elevation: 50,
        backgroundColor: '#000',
    },
    viewSwitch: {
        flexDirection: 'row',
        backgroundColor: '#F3F4F6',
        borderRadius: Radius.md,
        padding: 3,
    },
    viewBtn: { paddingHorizontal: 10, paddingVertical: 5, borderRadius: 7 },
    viewBtnActive: { backgroundColor: Colors.white, ...Shadows.sm },
    viewBtnText: { fontSize: 11, fontWeight: '600', color: Colors.textSecondary },
    viewBtnTextActive: { color: Colors.textPrimary, fontWeight: '700' },

    catScroll: { gap: 6, paddingBottom: 2 },
    catPill: {
        backgroundColor: '#F3F4F6',
        paddingHorizontal: 12,
        paddingVertical: 6,
        borderRadius: Radius.full,
    },
    catPillActive: { backgroundColor: '#161618' },
    catPillText: { fontSize: 12, fontWeight: '600', color: Colors.textSecondary },
    catPillTextActive: { color: Colors.white },
    retailPill: { backgroundColor: '#EFF6FF', borderWidth: 1, borderColor: '#BFDBFE' },
    retailPillActive: { backgroundColor: '#2563EB', borderColor: '#2563EB' },
    retailPillText: { fontSize: 12, fontWeight: '700', color: '#1D4ED8' },
    billPillHasItems: { backgroundColor: '#FFF7ED', borderWidth: 1, borderColor: Colors.saffron + '55' },
    billPillActive: { backgroundColor: Colors.saffron },
    billPillTextHasItems: { color: Colors.saffronDark, fontWeight: '700' },

    billSectionHeader: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
        marginBottom: 4,
    },
    billSectionTitle: { fontSize: 13, fontWeight: '800', color: Colors.textPrimary },
    billSectionAction: { fontSize: 12, fontWeight: '700', color: Colors.saffronDark },
    billItemTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
    kindTag: { paddingHorizontal: 6, paddingVertical: 2, borderRadius: 4 },
    kindTagCustom: { backgroundColor: '#FFF7ED' },
    kindTagRetail: { backgroundColor: '#EFF6FF' },
    kindTagMenu: { backgroundColor: '#F3F4F6' },
    kindTagText: { fontSize: 9, fontWeight: '800', letterSpacing: 0.4 },
    emptySmartWrap: { gap: Spacing.md },
    emptyNoticeCard: {
        backgroundColor: Colors.white,
        borderRadius: 16,
        padding: Spacing.xl,
        alignItems: 'center',
        borderWidth: 1,
        borderColor: HAIRLINE,
    },
    emptyBtnsRow: { flexDirection: 'row', gap: 10, marginTop: Spacing.md },
    emptyActionBtn: {
        backgroundColor: '#FFF7ED',
        borderWidth: 1,
        borderColor: Colors.saffron + '45',
        paddingHorizontal: 14,
        paddingVertical: 8,
        borderRadius: Radius.full,
    },
    emptyActionText: { fontSize: 12, fontWeight: '700', color: Colors.saffronDark },
    emptySecondaryBtn: {
        backgroundColor: '#F3F4F6',
        paddingHorizontal: 14,
        paddingVertical: 8,
        borderRadius: Radius.full,
    },
    emptySecondaryText: { fontSize: 12, fontWeight: '700', color: Colors.textPrimary },
    inlineBillBox: { gap: Spacing.sm },
    cartBarLeftTap: { flex: 1, marginRight: 10 },
    cartBarViewLink: { color: Colors.saffronLight, fontWeight: '700' },

    catalogList: { padding: Spacing.lg, gap: Spacing.sm },
    speedRow: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        backgroundColor: Colors.white,
        borderRadius: 14,
        padding: Spacing.md,
        borderWidth: 1,
        borderColor: HAIRLINE,
    },
    speedLeft: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10, marginRight: 10 },
    vegBox: {
        width: 14,
        height: 14,
        borderRadius: 3,
        borderWidth: 1.5,
        justifyContent: 'center',
        alignItems: 'center',
    },
    vegDot: { width: 6.5, height: 6.5, borderRadius: 3.5 },
    itemName: { fontSize: 14, fontWeight: '700', color: Colors.textPrimary },
    itemMetaRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 2 },
    itemPrice: { fontSize: 13, fontWeight: '700', color: Colors.textPrimary, fontVariant: ['tabular-nums'] },
    strikePrice: { fontSize: 11, color: Colors.textMuted, textDecorationLine: 'line-through' },
    gstTag: {
        fontSize: 10,
        fontWeight: '600',
        color: Colors.textMuted,
        backgroundColor: '#F3F4F6',
        paddingHorizontal: 5,
        paddingVertical: 1,
        borderRadius: 4,
    },
    variantHint: { fontSize: 11, fontWeight: '600', color: Colors.saffronDark },
    stockTxt: { fontSize: 11, fontWeight: '600', color: Colors.success },

    gridCard: {
        flex: 1,
        backgroundColor: Colors.white,
        borderRadius: 16,
        padding: Spacing.md,
        borderWidth: 1,
        borderColor: HAIRLINE,
        marginBottom: Spacing.sm,
    },
    gridCardSelected: { borderColor: Colors.saffron, backgroundColor: '#FFFDFB' },
    gridTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 },
    gridQtyBadge: {
        backgroundColor: Colors.saffron,
        borderRadius: 10,
        minWidth: 20,
        height: 20,
        paddingHorizontal: 5,
        justifyContent: 'center',
        alignItems: 'center',
    },
    gridQtyText: { color: Colors.white, fontSize: 11, fontWeight: '800' },
    gridName: { fontSize: 13, fontWeight: '700', color: Colors.textPrimary, minHeight: 34 },
    gridPriceRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: 6 },
    gridPrice: { fontSize: 14, fontWeight: '800', color: Colors.textPrimary, fontVariant: ['tabular-nums'] },

    addBtn: {
        backgroundColor: '#FFF7ED',
        borderWidth: 1,
        borderColor: Colors.saffron + '45',
        paddingHorizontal: 14,
        paddingVertical: 7,
        borderRadius: 10,
    },
    addBtnDisabled: { backgroundColor: '#F3F4F6', borderColor: HAIRLINE },
    addBtnText: { fontSize: 13, fontWeight: '700', color: Colors.saffronDark },
    chooseBtn: {
        backgroundColor: '#F3F4F6',
        paddingHorizontal: 12,
        paddingVertical: 7,
        borderRadius: 10,
    },
    chooseBtnText: { fontSize: 12, fontWeight: '700', color: Colors.textPrimary },
    stepper: {
        flexDirection: 'row',
        alignItems: 'center',
        backgroundColor: '#161618',
        borderRadius: 10,
        paddingHorizontal: 4,
        paddingVertical: 2,
        gap: 8,
    },
    stepBtn: { width: 26, height: 26, justifyContent: 'center', alignItems: 'center' },
    stepBtnText: { color: Colors.white, fontSize: 17, fontWeight: '700' },
    stepQty: { color: Colors.white, fontSize: 13, fontWeight: '800', fontVariant: ['tabular-nums'] },

    emptyBox: { paddingVertical: 70, alignItems: 'center' },
    emptyText: { fontSize: 14, fontWeight: '600', color: Colors.textMuted },

    cartFooter: { position: 'absolute', left: Spacing.lg, right: Spacing.lg },
    cartBar: {
        backgroundColor: '#161618',
        borderRadius: 18,
        paddingHorizontal: Spacing.lg,
        paddingVertical: 13,
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
        ...Shadows.float,
    },
    cartBarSub: { fontSize: 11, fontWeight: '600', color: '#A1A1AA' },
    cartBarTotal: { fontSize: 20, fontWeight: '800', color: Colors.white, fontVariant: ['tabular-nums'] },
    cartBarBtn: {
        backgroundColor: Colors.saffron,
        paddingHorizontal: 16,
        paddingVertical: 9,
        borderRadius: 12,
    },
    cartBarBtnText: { color: Colors.white, fontSize: 13, fontWeight: '800' },

    // Dialogs & Sheets
    centerOverlay: { flex: 1, justifyContent: 'center', padding: Spacing.xl },
    sheetOverlay: { flex: 1, justifyContent: 'flex-end' },
    modalBackdrop: { ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(0,0,0,0.45)' },
    dialogCard: {
        backgroundColor: Colors.white,
        borderRadius: 20,
        padding: Spacing.xl,
        ...Shadows.float,
    },
    dialogTitle: { fontSize: 18, fontWeight: '800', color: Colors.textPrimary },
    dialogSub: { fontSize: 12, color: Colors.textMuted, marginTop: 2, marginBottom: Spacing.md },
    variantRow: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
        padding: 13,
        borderRadius: 12,
        backgroundColor: '#F8FAFC',
        marginBottom: 8,
        borderWidth: 1,
        borderColor: HAIRLINE,
    },
    variantName: { fontSize: 14, fontWeight: '700', color: Colors.textPrimary },
    variantPrice: { fontSize: 14, fontWeight: '800', color: Colors.saffronDark, fontVariant: ['tabular-nums'] },
    dialogInput: {
        backgroundColor: '#F8FAFC',
        borderWidth: 1,
        borderColor: HAIRLINE,
        borderRadius: Radius.md,
        paddingHorizontal: 12,
        paddingVertical: 10,
        fontSize: 14,
        color: Colors.textPrimary,
        marginBottom: 10,
    },
    slabRow: { flexDirection: 'row', gap: 8, marginTop: 6, marginBottom: Spacing.lg },
    slabBtn: {
        flex: 1,
        paddingVertical: 8,
        borderRadius: 10,
        backgroundColor: '#F3F4F6',
        alignItems: 'center',
    },
    slabBtnActive: { backgroundColor: '#161618' },
    slabText: { fontSize: 13, fontWeight: '700', color: Colors.textSecondary },
    slabTextActive: { color: Colors.white },
    dialogActions: { flexDirection: 'row', gap: 10 },
    dialogCancel: {
        flex: 1,
        paddingVertical: 12,
        borderRadius: 12,
        backgroundColor: '#F3F4F6',
        alignItems: 'center',
    },
    dialogCancelText: { fontSize: 14, fontWeight: '700', color: Colors.textSecondary },
    dialogSave: {
        flex: 1.5,
        paddingVertical: 12,
        borderRadius: 12,
        backgroundColor: Colors.saffron,
        alignItems: 'center',
    },
    dialogSaveText: { fontSize: 14, fontWeight: '800', color: Colors.white },

    sheet: {
        backgroundColor: Colors.white,
        borderTopLeftRadius: 24,
        borderTopRightRadius: 24,
        paddingHorizontal: Spacing.xl,
        paddingTop: Spacing.sm,
        maxHeight: '90%',
        ...Shadows.float,
    },
    sheetScrollContent: {
        paddingHorizontal: 2,
        paddingBottom: 14,
    },
    handle: {
        width: 38,
        height: 4,
        borderRadius: 2,
        backgroundColor: Colors.gray300,
        alignSelf: 'center',
        marginBottom: Spacing.md,
    },
    sheetHeader: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
        marginBottom: Spacing.md,
    },
    sheetTitle: { fontSize: 19, fontWeight: '800', color: Colors.textPrimary },
    clearText: { fontSize: 13, fontWeight: '700', color: Colors.error },
    cartRow: {
        flexDirection: 'row',
        alignItems: 'center',
        paddingVertical: 10,
        borderBottomWidth: 1,
        borderBottomColor: HAIRLINE,
    },
    cartItemName: { fontSize: 13, fontWeight: '700', color: Colors.textPrimary },
    cartItemMeta: { fontSize: 11, color: Colors.textMuted, marginTop: 2 },
    stepperSmall: {
        flexDirection: 'row',
        alignItems: 'center',
        backgroundColor: '#F3F4F6',
        borderRadius: 8,
        paddingHorizontal: 3,
        gap: 6,
    },
    stepBtnSm: { width: 24, height: 24, justifyContent: 'center', alignItems: 'center' },
    stepBtnSmText: { fontSize: 16, fontWeight: '700', color: Colors.textPrimary },
    stepQtySm: { fontSize: 12, fontWeight: '800', color: Colors.textPrimary },
    cartLineTotal: {
        width: 64,
        textAlign: 'right',
        fontSize: 13,
        fontWeight: '800',
        color: Colors.textPrimary,
        fontVariant: ['tabular-nums'],
    },
    dobRow: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
        paddingVertical: 11,
        gap: 10,
        borderTopWidth: 1,
        borderTopColor: HAIRLINE,
    },
    dobInput: {
        width: 128,
        height: 38,
        backgroundColor: '#F8FAFC',
        borderWidth: 1,
        borderColor: HAIRLINE,
        borderRadius: 10,
        paddingHorizontal: 10,
        fontSize: 13,
        fontWeight: '600',
        color: Colors.textPrimary,
        textAlign: 'center',
        fontVariant: ['tabular-nums'],
    },
    fieldLabel: { fontSize: 12, fontWeight: '700', color: Colors.textSecondary },
    sectionBox: { paddingVertical: 11, borderTopWidth: 1, borderTopColor: HAIRLINE },
    sectionToggle: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
    toggleLink: { fontSize: 12, fontWeight: '700', color: Colors.saffronDark },
    discountRow: { flexDirection: 'row', gap: 8, marginTop: 10, alignItems: 'center' },
    dcTypeSwitch: { flexDirection: 'row', backgroundColor: '#F3F4F6', borderRadius: 10, padding: 3 },
    dcTypeBtn: { paddingHorizontal: 10, paddingVertical: 6, borderRadius: 7 },
    dcTypeBtnActive: { backgroundColor: Colors.white, ...Shadows.sm },
    dcTypeText: { fontSize: 11, fontWeight: '600', color: Colors.textSecondary },
    dcTypeTextActive: { color: Colors.textPrimary, fontWeight: '700' },
    dcInput: {
        flex: 1,
        height: 38,
        backgroundColor: '#F8FAFC',
        borderWidth: 1,
        borderColor: HAIRLINE,
        borderRadius: 10,
        paddingHorizontal: 12,
        fontSize: 13,
        color: Colors.textPrimary,
    },
    loyaltyHeader: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
        marginBottom: 8,
    },
    loyaltyAvail: {
        fontSize: 11,
        fontWeight: '700',
        color: Colors.success,
        fontVariant: ['tabular-nums'],
    },
    loyaltyInputRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
    },
    loyaltyInput: {
        flex: 1,
        height: 40,
        backgroundColor: '#F8FAFC',
        borderWidth: 1,
        borderColor: HAIRLINE,
        borderRadius: 10,
        paddingHorizontal: 12,
        fontSize: 13,
        color: Colors.textPrimary,
    },
    maxPtsBtn: {
        height: 40,
        paddingHorizontal: 14,
        borderRadius: 10,
        backgroundColor: '#ECFDF5',
        borderWidth: 1,
        borderColor: '#A7F3D0',
        justifyContent: 'center',
        alignItems: 'center',
    },
    maxPtsText: {
        fontSize: 12,
        fontWeight: '700',
        color: '#065F46',
    },
    permHint: { fontSize: 11, color: Colors.error, marginTop: 6 },

    totalsCard: {
        backgroundColor: '#FAFAF9',
        borderRadius: 14,
        paddingHorizontal: 14,
        paddingVertical: 12,
        borderWidth: 1,
        borderColor: HAIRLINE,
        marginTop: 6,
        marginBottom: Spacing.sm,
        gap: 5,
    },
    totalRow: { flexDirection: 'row', justifyContent: 'space-between' },
    totalSubLabel: { fontSize: 13, color: Colors.textSecondary, fontWeight: '500' },
    totalSubVal: { fontSize: 13, color: Colors.textPrimary, fontWeight: '700', fontVariant: ['tabular-nums'] },
    gstDetailTxt: { fontSize: 11, color: Colors.textMuted, fontVariant: ['tabular-nums'] },
    grandRow: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'baseline',
        borderTopWidth: 1,
        borderTopColor: HAIRLINE,
        paddingTop: 9,
        marginTop: 4,
    },
    grandLabel: { fontSize: 15, fontWeight: '800', color: Colors.textPrimary },
    grandVal: { fontSize: 20, fontWeight: '800', color: Colors.textPrimary, fontVariant: ['tabular-nums'] },

    waRow: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
        paddingVertical: 8,
        paddingRight: 4,
    },
    waSwitch: {
        transform: [{ scaleX: 0.9 }, { scaleY: 0.9 }],
    },
    waLabel: { fontSize: 13, fontWeight: '600', color: Colors.textPrimary },
    kdsLabelRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
    kdsSubLabel: { fontSize: 11, color: Colors.textMuted, marginTop: 2 },
    kdsStateBadge: {
        paddingHorizontal: 6,
        paddingVertical: 1.5,
        borderRadius: 6,
    },
    kdsStateBadgeOn: { backgroundColor: '#FFF7ED' },
    kdsStateBadgeOff: { backgroundColor: '#F3F4F6' },
    kdsStateTxt: { fontSize: 10, fontWeight: '800' },
    kdsStateTxtOn: { color: Colors.saffronDark },
    kdsStateTxtOff: { color: Colors.textMuted },

    payGrid: { flexDirection: 'row', gap: 6, marginTop: 6, marginBottom: Spacing.sm },
    payBtn: {
        flex: 1,
        paddingVertical: 9,
        borderRadius: 10,
        backgroundColor: '#F3F4F6',
        alignItems: 'center',
    },
    payBtnActive: { backgroundColor: '#161618' },
    payBtnText: { fontSize: 12, fontWeight: '700', color: Colors.textSecondary },
    payBtnTextActive: { color: Colors.white },

    cashBox: { marginBottom: Spacing.sm },
    cashInput: {
        height: 40,
        backgroundColor: '#F8FAFC',
        borderWidth: 1,
        borderColor: HAIRLINE,
        borderRadius: 10,
        paddingHorizontal: 12,
        fontSize: 13,
        color: Colors.textPrimary,
    },
    changeText: { fontSize: 12, fontWeight: '700', color: Colors.success, marginTop: 4 },

    splitBox: {
        backgroundColor: '#FFFBEB',
        borderWidth: 1,
        borderColor: '#FDE68A',
        borderRadius: 12,
        padding: 10,
        gap: 8,
        marginBottom: Spacing.sm,
    },
    splitRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
    splitModes: { flexDirection: 'row', gap: 4 },
    splitModeChip: { backgroundColor: Colors.white, paddingHorizontal: 7, paddingVertical: 5, borderRadius: 6 },
    splitModeChipActive: { backgroundColor: '#161618' },
    splitModeTxt: { fontSize: 10, fontWeight: '700', color: Colors.textSecondary },
    splitAmtInput: {
        flex: 1,
        backgroundColor: Colors.white,
        borderWidth: 1,
        borderColor: HAIRLINE,
        borderRadius: 6,
        paddingHorizontal: 8,
        paddingVertical: 5,
        fontSize: 12,
        fontWeight: '700',
        textAlign: 'right',
    },
    removeSplit: { fontSize: 18, fontWeight: '700', color: Colors.error, paddingHorizontal: 4 },
    splitFoot: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
    addSplitLink: { fontSize: 12, fontWeight: '700', color: Colors.saffronDark },
    splitStatus: { fontSize: 12, fontWeight: '800', fontVariant: ['tabular-nums'] },

    actionsRow: {
        flexDirection: 'row',
        gap: 10,
        paddingTop: 12,
        marginTop: 4,
        borderTopWidth: 1,
        borderTopColor: HAIRLINE,
    },
    kotOnlyBtn: {
        flex: 0.9,
        backgroundColor: '#F3F4F6',
        borderRadius: 14,
        paddingVertical: 14,
        alignItems: 'center',
    },
    kotOnlyText: { fontSize: 14, fontWeight: '700', color: Colors.textPrimary },
    settleBtn: {
        flex: 2,
        backgroundColor: Colors.saffron,
        borderRadius: 14,
        paddingVertical: 14,
        alignItems: 'center',
    },
    settleBtnText: { fontSize: 15, fontWeight: '800', color: Colors.white, fontVariant: ['tabular-nums'] },

    // Post-creation Invoice Receipt
    receiptRoot: { flex: 1, backgroundColor: '#F6F6F4' },
    receiptHeader: { alignItems: 'center', paddingBottom: Spacing.md },
    successBadge: {
        width: 48,
        height: 48,
        borderRadius: 24,
        backgroundColor: '#DCFCE7',
        justifyContent: 'center',
        alignItems: 'center',
        marginBottom: 8,
    },
    successCheck: { fontSize: 24, fontWeight: '800', color: Colors.success },
    receiptHeading: { fontSize: 20, fontWeight: '800', color: Colors.textPrimary },
    receiptSubHeading: { fontSize: 12, color: Colors.textMuted, marginTop: 2 },
    receiptBody: { paddingHorizontal: Spacing.lg, paddingBottom: Spacing.xl },
    receiptPaper: {
        backgroundColor: Colors.white,
        borderRadius: 18,
        padding: Spacing.xl,
        borderWidth: 1,
        borderColor: HAIRLINE,
        ...Shadows.sm,
    },
    restName: { fontSize: 17, fontWeight: '800', color: Colors.textPrimary, textAlign: 'center' },
    restMeta: { fontSize: 11, color: Colors.textMuted, textAlign: 'center', marginTop: 2 },
    paperDivider: {
        height: 1,
        borderTopWidth: 1,
        borderStyle: 'dashed',
        borderColor: Colors.gray300,
        marginVertical: 12,
    },
    metaPair: { flexDirection: 'row', justifyContent: 'space-between', marginVertical: 2 },
    metaKey: { fontSize: 12, color: Colors.textSecondary },
    metaVal: { fontSize: 12, fontWeight: '700', color: Colors.textPrimary, fontVariant: ['tabular-nums'] },
    paperLine: { flexDirection: 'row', justifyContent: 'space-between', marginVertical: 4 },
    paperItemName: { fontSize: 13, fontWeight: '600', color: Colors.textPrimary },
    paperItemAmt: { fontSize: 13, fontWeight: '700', color: Colors.textPrimary, fontVariant: ['tabular-nums'] },
    paperGrandLabel: { fontSize: 15, fontWeight: '800', color: Colors.textPrimary },
    paperGrandVal: { fontSize: 18, fontWeight: '800', color: Colors.textPrimary, fontVariant: ['tabular-nums'] },
    wordsTxt: { fontSize: 11, color: Colors.textMuted, fontStyle: 'italic', marginTop: 6 },

    receiptActions: {
        paddingHorizontal: Spacing.lg,
        paddingTop: Spacing.md,
        backgroundColor: Colors.white,
        borderTopWidth: 1,
        borderTopColor: HAIRLINE,
        gap: 10,
    },
    receiptActionRow: { flexDirection: 'row', gap: 8 },
    receiptSecBtn: {
        flex: 1,
        backgroundColor: '#F3F4F6',
        borderRadius: 12,
        paddingVertical: 11,
        alignItems: 'center',
    },
    receiptSecText: { fontSize: 13, fontWeight: '700', color: Colors.textPrimary },
    receiptPrintBtn: {
        backgroundColor: Colors.maroon,
    },
    receiptPrintText: { fontSize: 13, fontWeight: '700', color: Colors.white },
    printNoticePill: {
        marginTop: 8,
        paddingHorizontal: 12,
        paddingVertical: 5,
        borderRadius: Radius.full,
        borderWidth: 1,
        maxWidth: '90%',
    },
    printNoticeInfo: {
        backgroundColor: Colors.gray100,
        borderColor: Colors.borderLight,
    },
    printNoticeOk: {
        backgroundColor: '#F0FDF4',
        borderColor: '#BBF7D0',
    },
    printNoticeErr: {
        backgroundColor: '#FEF2F2',
        borderColor: '#FECACA',
    },
    printNoticeText: { fontSize: 11, fontWeight: '700', textAlign: 'center' },
    receiptDoneBtn: {
        backgroundColor: '#161618',
        borderRadius: 14,
        paddingVertical: 14,
        alignItems: 'center',
    },
    receiptDoneText: { fontSize: 15, fontWeight: '800', color: Colors.white },
});
