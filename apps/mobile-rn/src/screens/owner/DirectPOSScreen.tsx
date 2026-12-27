import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
    ActivityIndicator,
    Alert,
    FlatList,
    KeyboardAvoidingView,
    Modal,
    Platform,
    RefreshControl,
    ScrollView,
    StyleSheet,
    Switch,
    Text,
    TextInput,
    TouchableOpacity,
    View,
} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import ReactNativeHapticFeedback from 'react-native-haptic-feedback';
import { Endpoints } from '../../constants/api';
import { Colors, FontSize, Radius, Shadows, Spacing } from '../../constants/theme';
import { api } from '../../services/api';
import { useAuthStore } from '../../store/authStore';
import { useBranchStore } from '../../store/branchStore';
import { useMenuStore } from '../../store/menuStore';
import { usePrintBridgeStore } from '../../store/printBridgeStore';
import { PrinterBridgeOverlay, PrintViaWebToggle } from '../../components/PrinterBridgeControl';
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
    useBillOffers,
    useCanAny,
    useCapabilities,
} from '../../loyalty';
import { MenuItem } from '../../types';
import { inrFormat } from '../../utils/formatters';

interface RetailItem {
    _id: string;
    name: string;
    category?: string;
    priceINR: number;
    stock: number;
    unit?: string;
    gstSlab?: number;
    isActive?: boolean;
}

interface CartEntry {
    key: string;
    kind: 'MENU' | 'RETAIL';
    itemId: string;
    name: string;
    variantName?: string;
    priceINR: number;
    quantity: number;
    maxStock?: number;
}

type CatalogTab = 'MENU' | 'RETAIL';
type PaymentMode = 'CASH' | 'UPI' | 'CARD';

export default function DirectPOSScreen() {
    const user = useAuthStore((s) => s.user);
    const selectedBranchId = useBranchStore((s) => s.selectedBranchId);
    const { categories, items: menuItems, fetchMenu, isLoading: menuLoading } = useMenuStore();

    const kitchenPrefKey = `@bhojantech/pos_send_to_kitchen_${user?.id || 'default'}`;
    const [sendToKitchen, setSendToKitchen] = useState<boolean>(() =>
        Boolean(user?.posSendToKitchen),
    );
    const sendToKitchenRef = useRef(sendToKitchen);
    const userTouchedKitchenRef = useRef(false);
    const idempotencyKeyRef = useRef<string>(
        `dpos_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`,
    );

    useEffect(() => {
        sendToKitchenRef.current = sendToKitchen;
    }, [sendToKitchen]);

    useEffect(() => {
        let active = true;
        (async () => {
            try {
                const stored = await AsyncStorage.getItem(kitchenPrefKey);
                if (active && stored !== null && !userTouchedKitchenRef.current) {
                    const next = stored === 'true';
                    sendToKitchenRef.current = next;
                    setSendToKitchen(next);
                }
            } catch { /* ignore */ }
            try {
                const prefs = await api<{ posSendToKitchen?: boolean }>(
                    Endpoints.AUTH_PREFERENCES,
                );
                if (
                    active &&
                    !userTouchedKitchenRef.current &&
                    typeof prefs?.posSendToKitchen === 'boolean'
                ) {
                    sendToKitchenRef.current = prefs.posSendToKitchen;
                    setSendToKitchen(prefs.posSendToKitchen);
                    await AsyncStorage.setItem(kitchenPrefKey, String(prefs.posSendToKitchen));
                    useAuthStore
                        .getState()
                        .updateUserPreferences({ posSendToKitchen: prefs.posSendToKitchen });
                }
            } catch { /* offline */ }
        })();
        return () => {
            active = false;
        };
    }, [kitchenPrefKey]);

    const handleToggleSendToKitchen = useCallback(
        async (next: boolean) => {
            ReactNativeHapticFeedback.trigger('selection');
            userTouchedKitchenRef.current = true;
            sendToKitchenRef.current = next;
            setSendToKitchen(next);
            try {
                await AsyncStorage.setItem(kitchenPrefKey, String(next));
            } catch { /* ignore */ }
            useAuthStore.getState().updateUserPreferences({ posSendToKitchen: next });
            api(Endpoints.AUTH_PREFERENCES, {
                method: 'PUT',
                body: { posSendToKitchen: next },
            }).catch(() => { /* offline */ });
        },
        [kitchenPrefKey],
    );

    const [catalogTab, setCatalogTab] = useState<CatalogTab>('MENU');
    const [selectedCatId, setSelectedCatId] = useState<string | null>(null);
    const [searchQuery, setSearchQuery] = useState('');
    const [retailItems, setRetailItems] = useState<RetailItem[]>([]);
    const [retailLoading, setRetailLoading] = useState(false);
    const [refreshing, setRefreshing] = useState(false);

    const [cart, setCart] = useState<Record<string, CartEntry>>({});
    const [checkoutVisible, setCheckoutVisible] = useState(false);
    const [localPairOpen, setLocalPairOpen] = useState(false);
    const [customerName, setCustomerName] = useState('');
    const [customerPhone, setCustomerPhone] = useState('');
    const [paymentMode, setPaymentMode] = useState<PaymentMode>('UPI');
    const [submitting, setSubmitting] = useState(false);

    const fetchRetail = useCallback(async () => {
        setRetailLoading(true);
        try {
            const res = await api<RetailItem[]>(Endpoints.RETAIL_ITEMS);
            setRetailItems(Array.isArray(res) ? res.filter((r) => r.isActive !== false) : []);
        } catch {
            // Leave current retail items on transient error
        } finally {
            setRetailLoading(false);
        }
    }, []);

    useEffect(() => {
        fetchMenu();
        fetchRetail();
    }, [selectedBranchId, fetchMenu, fetchRetail]);

    const onRefresh = async () => {
        setRefreshing(true);
        await Promise.all([fetchMenu(), fetchRetail()]);
        setRefreshing(false);
    };

    const filteredMenu = useMemo(() => {
        const q = searchQuery.trim().toLowerCase();
        return menuItems.filter((item) => {
            if (!item.isAvailable) return false;
            if (selectedCatId && item.categoryId !== selectedCatId) return false;
            if (q && !item.name.toLowerCase().includes(q)) return false;
            return true;
        });
    }, [menuItems, selectedCatId, searchQuery]);

    const filteredRetail = useMemo(() => {
        const q = searchQuery.trim().toLowerCase();
        return retailItems.filter((item) => {
            if (q && !item.name.toLowerCase().includes(q)) return false;
            return true;
        });
    }, [retailItems, searchQuery]);

    const cartList = useMemo(() => Object.values(cart), [cart]);
    const cartCount = useMemo(() => cartList.reduce((s, c) => s + c.quantity, 0), [cartList]);
    const cartTotal = useMemo(
        () => cartList.reduce((s, c) => s + c.priceINR * c.quantity, 0),
        [cartList],
    );

    const capabilities = useCapabilities();
    const canIssueVoucher = useCanAny([Permission.LOYALTY_MANAGE, Permission.SETTINGS_MANAGE]);
    const billContext = useMemo(
        () => ({
            mode: 'DIRECT' as const,
            items: cartList.map((c) => ({
                ...(c.kind === 'MENU' ? { menuItemId: c.itemId } : { retailItemId: c.itemId }),
                name: c.name,
                priceINR: c.priceINR,
                quantity: c.quantity,
                variantName: c.variantName,
            })),
            orderType: 'TAKEAWAY' as const,
            paymentMode,
            enabled: checkoutVisible && !capabilities.legacyMode && cartList.length > 0,
        }),
        [cartList, paymentMode, checkoutVisible, capabilities.legacyMode],
    );
    const billOffers = useBillOffers('direct_pos', billContext);
    const serverPreview = !capabilities.legacyMode ? billOffers.preview : null;
    const effectiveTotal =
        typeof serverPreview?.grandTotalINR === 'number' ? serverPreview.grandTotalINR : cartTotal;

    useEffect(() => {
        if (serverPreview?.customer?.name && !customerName.trim()) {
            setCustomerName(serverPreview.customer.name);
        }
    }, [serverPreview?.customer?.name, customerName]);

    const addMenuToCart = (item: MenuItem, variantIdx = 0) => {
        const variant = item.variants?.[variantIdx] || item.variants?.[0];
        const priceINR = Number(variant?.priceINR) || 0;
        const key = `menu:${item.id}:${variant?.name || 'Regular'}`;
        ReactNativeHapticFeedback.trigger('selection');
        setCart((prev) => {
            const existing = prev[key];
            return {
                ...prev,
                [key]: existing
                    ? { ...existing, quantity: existing.quantity + 1 }
                    : {
                          key,
                          kind: 'MENU',
                          itemId: item.id,
                          name: item.name,
                          variantName: variant?.name,
                          priceINR,
                          quantity: 1,
                      },
            };
        });
    };

    const addRetailToCart = (item: RetailItem) => {
        if ((item.stock ?? 0) <= 0) {
            Alert.alert('Out of Stock', `${item.name} currently has 0 stock.`);
            return;
        }
        const key = `retail:${item._id}`;
        const existing = cart[key];
        if (existing && existing.quantity >= item.stock) {
            Alert.alert('Stock Limit', `Only ${item.stock} ${item.unit || 'pcs'} available.`);
            return;
        }
        ReactNativeHapticFeedback.trigger('selection');
        setCart((prev) => ({
            ...prev,
            [key]: existing
                ? { ...existing, quantity: existing.quantity + 1 }
                : {
                      key,
                      kind: 'RETAIL',
                      itemId: item._id,
                      name: item.name,
                      priceINR: Number(item.priceINR) || 0,
                      quantity: 1,
                      maxStock: item.stock,
                  },
        }));
    };

    const updateQty = (key: string, delta: number) => {
        ReactNativeHapticFeedback.trigger('impactLight');
        setCart((prev) => {
            const existing = prev[key];
            if (!existing) return prev;
            const nextQty = existing.quantity + delta;
            if (nextQty <= 0) {
                const copy = { ...prev };
                delete copy[key];
                return copy;
            }
            if (existing.maxStock !== undefined && nextQty > existing.maxStock) {
                Alert.alert('Stock Limit', `Max ${existing.maxStock} in stock.`);
                return prev;
            }
            return { ...prev, [key]: { ...existing, quantity: nextQty } };
        });
    };

    const submitOrder = async (settleNow: boolean) => {
        if (cartList.length === 0) return;
        if (settleNow && (!customerName.trim() || !customerPhone.trim())) {
            Alert.alert(
                'Customer Details Needed',
                'Enter customer name and phone number to generate a GST bill, or tap "Send Only" to push to kitchen without settling.',
            );
            return;
        }
        setSubmitting(true);
        try {
            const menuPayload = cartList
                .filter((c) => c.kind === 'MENU')
                .map((c) => ({
                    menuItemId: c.itemId,
                    name: c.name,
                    variantName: c.variantName,
                    quantity: c.quantity,
                    priceAtOrderTime: c.priceINR,
                }));

            const retailPayload = cartList
                .filter((c) => c.kind === 'RETAIL')
                .map((c) => ({
                    _id: c.itemId,
                    name: c.name,
                    quantity: c.quantity,
                    priceAtOrderTime: c.priceINR,
                }));

            const pbState = usePrintBridgeStore.getState();
            const branchesList = useBranchStore.getState().branches;
            const branchParam =
                selectedBranchId && selectedBranchId !== 'all'
                    ? selectedBranchId
                    : pbState.printViaWebEnabled &&
                        pbState.paired &&
                        pbState.branchId &&
                        branchesList.some((b) => b.id === pbState.branchId)
                      ? pbState.branchId
                      : undefined;

            let createdInvoiceId: string | null = null;
            let createdInvoiceNum: string | null = null;

            if (settleNow) {
                if (billOffers.isPreviewEnabled) {
                    await billOffers.ensureFreshPreview();
                }
                const directItems = [
                    ...menuPayload,
                    ...retailPayload.map((r) => ({
                        retailItemId: r._id,
                        isRetailItem: true,
                        name: r.name,
                        quantity: r.quantity,
                        priceAtOrderTime: r.priceAtOrderTime,
                    })),
                ];
                const offersIntent = capabilities.legacyMode ? {} : billOffers.buildSettlementIntent();
                const settleRes = await billOffers.runPaymentWithIdempotency((idempotencyKey) =>
                    settleDirectBill(
                        {
                            ...offersIntent,
                            orderType: 'TAKEAWAY',
                            items: directItems,
                            paymentMode,
                            amountPaidINR: effectiveTotal,
                            customerName: customerName.trim(),
                            customerPhone: customerPhone.trim(),
                            sendToKitchen: Boolean(sendToKitchenRef.current),
                            ...(branchParam ? { branchId: branchParam } : {}),
                        },
                        idempotencyKey,
                    ),
                );
                createdInvoiceId = settleRes?.invoice?._id || settleRes?.invoice?.id || null;
                createdInvoiceNum = settleRes?.invoice?.invoiceNumber || null;
                clearBillOffersTab('direct_pos');
            } else {
                await api(Endpoints.ORDER_TAKEAWAY, {
                    method: 'POST',
                    body: {
                        items: menuPayload,
                        retailItems: retailPayload.map((r) => ({
                            _id: r._id,
                            quantity: r.quantity,
                        })),
                        sendToKitchen: true,
                        idempotencyKey: idempotencyKeyRef.current,
                        customerName: customerName.trim() || undefined,
                        customerPhone: customerPhone.trim() || undefined,
                        ...(branchParam ? { branchId: branchParam } : {}),
                    },
                });
            }

            idempotencyKeyRef.current = `dpos_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;

            ReactNativeHapticFeedback.trigger('notificationSuccess');
            setCart({});
            setCustomerName('');
            setCustomerPhone('');
            setCheckoutVisible(false);
            fetchRetail();

            if (settleNow && createdInvoiceId) {
                const pb = usePrintBridgeStore.getState();
                if (pb.printViaWebEnabled && pb.paired) {
                    const printRes = await pb.printInvoiceViaWeb(createdInvoiceId);
                    if (printRes.success) {
                        Alert.alert(
                            'Bill Settled & Printed',
                            `Invoice ${createdInvoiceNum || ''} paid via ${paymentMode} and sent to ${printRes.printerName || 'Counter Printer'}.`.trim(),
                        );
                    } else {
                        Alert.alert(
                            'Bill Settled (Print Failed)',
                            `${printRes.errorMessage || 'Could not print on paired web printer.'}`,
                            [
                                {
                                    text: 'Retry Print',
                                    onPress: () => pb.printInvoiceViaWeb(createdInvoiceId!),
                                },
                                { text: 'OK' },
                            ],
                        );
                    }
                } else {
                    Alert.alert(
                        'Bill Settled',
                        `Invoice ${createdInvoiceNum || ''} created & paid via ${paymentMode}.`.trim(),
                        pb.paired
                            ? [
                                  {
                                      text: 'Print via Web',
                                      onPress: () => pb.printInvoiceViaWeb(createdInvoiceId!),
                                  },
                                  { text: 'Done' },
                              ]
                            : [
                                  {
                                      text: 'Pair Printer',
                                      onPress: () => pb.openPairModal(),
                                  },
                                  { text: 'Done' },
                              ],
                    );
                }
            } else {
                Alert.alert(
                    settleNow ? 'Bill Settled' : 'Takeaway Sent',
                    settleNow
                        ? `Counter order created & paid via ${paymentMode}.`
                        : 'Takeaway order created and sent to kitchen.',
                );
            }
        } catch (err: any) {
            Alert.alert('Order Failed', friendlyErrorMessage(err, 'Could not process counter order'));
        } finally {
            setSubmitting(false);
        }
    };

    return (
        <View style={styles.container}>
            {/* Top Search & Segmented Control */}
            <View style={styles.topPanel}>
                <View style={styles.segment}>
                    {(['MENU', 'RETAIL'] as CatalogTab[]).map((tab) => (
                        <TouchableOpacity
                            key={tab}
                            style={[styles.segmentBtn, catalogTab === tab && styles.segmentBtnActive]}
                            onPress={() => setCatalogTab(tab)}
                        >
                            <Text
                                style={[
                                    styles.segmentText,
                                    catalogTab === tab && styles.segmentTextActive,
                                ]}
                            >
                                {tab === 'MENU' ? '🍽️ Kitchen Menu' : '🛍️ Retail Counter'}
                            </Text>
                        </TouchableOpacity>
                    ))}
                </View>

                <TextInput
                    style={styles.searchInput}
                    placeholder={
                        catalogTab === 'MENU'
                            ? 'Search dishes...'
                            : 'Search packaged retail items...'
                    }
                    placeholderTextColor={Colors.textMuted}
                    value={searchQuery}
                    onChangeText={setSearchQuery}
                />

                {catalogTab === 'MENU' && categories.length > 0 && (
                    <ScrollView
                        horizontal
                        showsHorizontalScrollIndicator={false}
                        contentContainerStyle={styles.catScroll}
                    >
                        <TouchableOpacity
                            style={[styles.catChip, !selectedCatId && styles.catChipActive]}
                            onPress={() => setSelectedCatId(null)}
                        >
                            <Text style={[styles.catText, !selectedCatId && styles.catTextActive]}>
                                All
                            </Text>
                        </TouchableOpacity>
                        {categories.map((cat) => (
                            <TouchableOpacity
                                key={cat.id}
                                style={[
                                    styles.catChip,
                                    selectedCatId === cat.id && styles.catChipActive,
                                ]}
                                onPress={() => setSelectedCatId(cat.id)}
                            >
                                <Text
                                    style={[
                                        styles.catText,
                                        selectedCatId === cat.id && styles.catTextActive,
                                    ]}
                                >
                                    {cat.name}
                                </Text>
                            </TouchableOpacity>
                        ))}
                    </ScrollView>
                )}
            </View>

            {/* Catalog List */}
            {catalogTab === 'MENU' ? (
                <FlatList
                    data={filteredMenu}
                    keyExtractor={(item) => item.id}
                    removeClippedSubviews
                    initialNumToRender={12}
                    maxToRenderPerBatch={10}
                    windowSize={7}
                    contentContainerStyle={[styles.list, cartCount > 0 && { paddingBottom: 110 }]}
                    refreshControl={
                        <RefreshControl
                            refreshing={refreshing || menuLoading}
                            onRefresh={onRefresh}
                            tintColor={Colors.saffron}
                        />
                    }
                    ListEmptyComponent={
                        <View style={styles.emptyBox}>
                            <Text style={styles.emptyEmoji}>🍽️</Text>
                            <Text style={styles.emptyText}>No available dishes found</Text>
                        </View>
                    }
                    renderItem={({ item }) => {
                        const basePrice = Number(item.variants?.[0]?.priceINR) || 0;
                        const firstKey = `menu:${item.id}:${item.variants?.[0]?.name || 'Regular'}`;
                        const inCartQty = cart[firstKey]?.quantity || 0;
                        return (
                            <View style={styles.itemCard}>
                                <View style={styles.itemLeft}>
                                    <View style={styles.titleRow}>
                                        <View
                                            style={[
                                                styles.vegDot,
                                                {
                                                    borderColor: item.isVeg
                                                        ? Colors.vegGreen
                                                        : Colors.nonVegRed,
                                                },
                                            ]}
                                        >
                                            <View
                                                style={[
                                                    styles.vegInner,
                                                    {
                                                        backgroundColor: item.isVeg
                                                            ? Colors.vegGreen
                                                            : Colors.nonVegRed,
                                                    },
                                                ]}
                                            />
                                        </View>
                                        <Text style={styles.itemName} numberOfLines={1}>
                                            {item.name}
                                        </Text>
                                    </View>
                                    <Text style={styles.itemPrice}>
                                        {inrFormat(basePrice)}
                                        {item.variants?.[0]?.name && item.variants.length > 1
                                            ? ` · ${item.variants[0].name}`
                                            : ''}
                                    </Text>
                                </View>

                                {inCartQty > 0 ? (
                                    <View style={styles.stepper}>
                                        <TouchableOpacity
                                            style={styles.stepBtn}
                                            onPress={() => updateQty(firstKey, -1)}
                                        >
                                            <Text style={styles.stepBtnText}>−</Text>
                                        </TouchableOpacity>
                                        <Text style={styles.stepQty}>{inCartQty}</Text>
                                        <TouchableOpacity
                                            style={styles.stepBtn}
                                            onPress={() => updateQty(firstKey, 1)}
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
                            </View>
                        );
                    }}
                />
            ) : (
                <FlatList
                    data={filteredRetail}
                    keyExtractor={(item) => item._id}
                    removeClippedSubviews
                    initialNumToRender={12}
                    maxToRenderPerBatch={10}
                    windowSize={7}
                    contentContainerStyle={[styles.list, cartCount > 0 && { paddingBottom: 110 }]}
                    refreshControl={
                        <RefreshControl
                            refreshing={refreshing || retailLoading}
                            onRefresh={onRefresh}
                            tintColor={Colors.saffron}
                        />
                    }
                    ListEmptyComponent={
                        <View style={styles.emptyBox}>
                            <Text style={styles.emptyEmoji}>🛍️</Text>
                            <Text style={styles.emptyText}>No retail items configured</Text>
                        </View>
                    }
                    renderItem={({ item }) => {
                        const key = `retail:${item._id}`;
                        const inCartQty = cart[key]?.quantity || 0;
                        return (
                            <View style={styles.itemCard}>
                                <View style={styles.itemLeft}>
                                    <Text style={styles.itemName} numberOfLines={1}>
                                        {item.name}
                                    </Text>
                                    <Text style={styles.itemPrice}>
                                        {inrFormat(Number(item.priceINR) || 0)} · Stock: {item.stock}{' '}
                                        {item.unit || 'pcs'}
                                    </Text>
                                </View>
                                {inCartQty > 0 ? (
                                    <View style={styles.stepper}>
                                        <TouchableOpacity
                                            style={styles.stepBtn}
                                            onPress={() => updateQty(key, -1)}
                                        >
                                            <Text style={styles.stepBtnText}>−</Text>
                                        </TouchableOpacity>
                                        <Text style={styles.stepQty}>{inCartQty}</Text>
                                        <TouchableOpacity
                                            style={styles.stepBtn}
                                            onPress={() => updateQty(key, 1)}
                                        >
                                            <Text style={styles.stepBtnText}>+</Text>
                                        </TouchableOpacity>
                                    </View>
                                ) : (
                                    <TouchableOpacity
                                        style={[
                                            styles.addBtn,
                                            (item.stock ?? 0) <= 0 && styles.addBtnDisabled,
                                        ]}
                                        onPress={() => addRetailToCart(item)}
                                    >
                                        <Text style={styles.addBtnText}>
                                            {(item.stock ?? 0) <= 0 ? 'Out' : '+ Add'}
                                        </Text>
                                    </TouchableOpacity>
                                )}
                            </View>
                        );
                    }}
                />
            )}

            {/* Floating Cart Bar */}
            {cartCount > 0 && (
                <View style={styles.cartFooter}>
                    <TouchableOpacity
                        style={styles.cartBar}
                        onPress={() => setCheckoutVisible(true)}
                        activeOpacity={0.9}
                    >
                        <View>
                            <Text style={styles.cartBarCount}>
                                {cartCount} {cartCount === 1 ? 'item' : 'items'} in counter cart
                            </Text>
                            <Text style={styles.cartBarTotal}>{inrFormat(cartTotal)}</Text>
                        </View>
                        <View style={styles.cartBarCta}>
                            <Text style={styles.cartBarCtaText}>Checkout ›</Text>
                        </View>
                    </TouchableOpacity>
                </View>
            )}

            {/* Checkout Sheet Modal */}
            <Modal
                visible={checkoutVisible}
                transparent
                animationType="slide"
                onRequestClose={() => setCheckoutVisible(false)}
            >
                <KeyboardAvoidingView
                    style={styles.modalOverlay}
                    behavior={Platform.OS === 'ios' ? 'padding' : undefined}
                >
                    <TouchableOpacity
                        style={styles.modalBackdrop}
                        activeOpacity={1}
                        onPress={() => setCheckoutVisible(false)}
                    />
                    <View style={styles.sheet}>
                        <View style={styles.handle} />
                        <View style={styles.sheetHeader}>
                            <Text style={styles.sheetTitle}>Counter Checkout</Text>
                            <TouchableOpacity onPress={() => setCart({})}>
                                <Text style={styles.clearLink}>Clear Cart</Text>
                            </TouchableOpacity>
                        </View>

                        <ScrollView style={styles.cartScroll}>
                            {cartList.map((entry) => (
                                <View key={entry.key} style={styles.cartRow}>
                                    <View style={{ flex: 1 }}>
                                        <Text style={styles.cartRowName}>{entry.name}</Text>
                                        <Text style={styles.cartRowMeta}>
                                            {inrFormat(entry.priceINR)} × {entry.quantity}
                                        </Text>
                                    </View>
                                    <View style={styles.stepper}>
                                        <TouchableOpacity
                                            style={styles.stepBtn}
                                            onPress={() => updateQty(entry.key, -1)}
                                        >
                                            <Text style={styles.stepBtnText}>−</Text>
                                        </TouchableOpacity>
                                        <Text style={styles.stepQty}>{entry.quantity}</Text>
                                        <TouchableOpacity
                                            style={styles.stepBtn}
                                            onPress={() => updateQty(entry.key, 1)}
                                        >
                                            <Text style={styles.stepBtnText}>+</Text>
                                        </TouchableOpacity>
                                    </View>
                                </View>
                            ))}

                            <Text style={styles.fieldLabel}>Customer (Optional)</Text>
                            <View style={styles.inputRow}>
                                <TextInput
                                    style={[styles.input, { flex: 1 }]}
                                    placeholder="Name"
                                    placeholderTextColor={Colors.textMuted}
                                    value={customerName}
                                    onChangeText={setCustomerName}
                                />
                                <TextInput
                                    style={[styles.input, { flex: 1 }]}
                                    placeholder="Phone"
                                    placeholderTextColor={Colors.textMuted}
                                    keyboardType="phone-pad"
                                    maxLength={10}
                                    value={customerPhone}
                                    onChangeText={(txt) => {
                                        const clean = txt.replace(/\D/g, '').slice(0, 10);
                                        setCustomerPhone(clean);
                                        billOffers.setCustomer(clean, customerName);
                                    }}
                                />
                            </View>

                            {capabilities.status === 'UNKNOWN' && (
                                <Text style={{ color: Colors.warning, fontSize: FontSize.xs, marginTop: Spacing.xs }}>
                                    Offers unavailable, retrying
                                </Text>
                            )}
                            {!capabilities.legacyMode && (
                                <View>
                                    {billOffers.state.paymentStatusMessage && (
                                        <Text style={{ color: Colors.info, fontSize: FontSize.xs, marginTop: Spacing.xs }}>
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
                                            customerPhone={billOffers.state.customerPhone || customerPhone}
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
                                            customerPhone={billOffers.state.customerPhone || customerPhone}
                                            walletAmountInput={billOffers.state.walletAmountInput}
                                            walletOtpToken={billOffers.state.walletOtpToken}
                                            walletOtpVerifiedAmountINR={billOffers.state.walletOtpVerifiedAmountINR}
                                            grandTotalINR={effectiveTotal}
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
                                        canIssueVoucher={canIssueVoucher}
                                        onApplyCouponCode={billOffers.applyCouponCode}
                                        onVoucherIssued={(code) => {
                                            billOffers.applyVoucherCode(code);
                                            billOffers.refreshNow();
                                        }}
                                    />
                                </View>
                            )}

                            <Text style={styles.fieldLabel}>Payment Mode</Text>
                            <View style={styles.payRow}>
                                {(['UPI', 'CASH', 'CARD'] as PaymentMode[]).map((m) => (
                                    <TouchableOpacity
                                        key={m}
                                        style={[
                                            styles.payChip,
                                            paymentMode === m && styles.payChipActive,
                                        ]}
                                        onPress={() => setPaymentMode(m)}
                                    >
                                        <Text
                                            style={[
                                                styles.payChipText,
                                                paymentMode === m && styles.payChipTextActive,
                                            ]}
                                        >
                                            {m}
                                        </Text>
                                    </TouchableOpacity>
                                ))}
                            </View>
                        </ScrollView>

                        <View style={styles.kdsRow}>
                            <View style={{ flex: 1, paddingRight: Spacing.sm }}>
                                <Text style={styles.kdsLabel}>
                                    Send to Kitchen (KDS) · {sendToKitchen ? 'ON' : 'OFF'}
                                </Text>
                                <Text style={styles.kdsSub}>
                                    {sendToKitchen
                                        ? 'Settled bills will also push KOT to kitchen display'
                                        : 'Settled bills skip kitchen display'}
                                </Text>
                            </View>
                            <Switch
                                value={sendToKitchen}
                                onValueChange={handleToggleSendToKitchen}
                                trackColor={{ false: Colors.gray300, true: Colors.saffron }}
                            />
                        </View>

                        <PrintViaWebToggle
                            disabled={submitting}
                            onPairPress={() => setLocalPairOpen(true)}
                        />

                        <View style={styles.totalBar}>
                            <View>
                                <Text style={styles.totalLabel}>Total Payable</Text>
                                {serverPreview?.pipeline && serverPreview.pipeline.totalDiscountINR > 0 && (
                                    <Text style={{ fontSize: FontSize.xs, color: Colors.vegGreen }}>
                                        Offers applied: -{inrFormat(serverPreview.pipeline.totalDiscountINR)}
                                    </Text>
                                )}
                            </View>
                            <Text style={styles.totalValue}>{inrFormat(effectiveTotal)}</Text>
                        </View>

                        <View style={styles.actionsRow}>
                            <TouchableOpacity
                                style={styles.secondaryBtn}
                                onPress={() => submitOrder(false)}
                                disabled={submitting}
                            >
                                <Text style={styles.secondaryBtnText}>Send Only</Text>
                            </TouchableOpacity>
                            <TouchableOpacity
                                style={styles.primaryBtn}
                                onPress={() => submitOrder(true)}
                                disabled={submitting}
                            >
                                {submitting ? (
                                    <ActivityIndicator color={Colors.white} />
                                ) : (
                                    <Text style={styles.primaryBtnText}>
                                        Settle {inrFormat(effectiveTotal)}
                                    </Text>
                                )}
                            </TouchableOpacity>
                        </View>
                    </View>

                    <PrinterBridgeOverlay
                        visible={localPairOpen}
                        onClose={() => setLocalPairOpen(false)}
                    />
                </KeyboardAvoidingView>
            </Modal>
        </View>
    );
}

const styles = StyleSheet.create({
    container: { flex: 1, backgroundColor: Colors.cream },
    topPanel: {
        backgroundColor: Colors.white,
        paddingHorizontal: Spacing.lg,
        paddingTop: Spacing.md,
        paddingBottom: Spacing.sm,
        borderBottomWidth: StyleSheet.hairlineWidth,
        borderBottomColor: Colors.borderLight,
        gap: Spacing.sm,
    },
    segment: {
        flexDirection: 'row',
        backgroundColor: Colors.gray100,
        borderRadius: Radius.lg,
        padding: 3,
    },
    segmentBtn: {
        flex: 1,
        paddingVertical: Spacing.sm,
        alignItems: 'center',
        borderRadius: Radius.md,
    },
    segmentBtnActive: { backgroundColor: Colors.white, ...Shadows.sm },
    segmentText: { fontSize: FontSize.sm, fontWeight: '600', color: Colors.textSecondary },
    segmentTextActive: { color: Colors.textPrimary, fontWeight: '700' },
    searchInput: {
        backgroundColor: Colors.gray100,
        borderRadius: Radius.lg,
        paddingHorizontal: Spacing.md,
        paddingVertical: 10,
        fontSize: FontSize.sm,
        color: Colors.textPrimary,
    },
    catScroll: { gap: Spacing.xs, paddingBottom: 4 },
    catChip: {
        paddingHorizontal: 14,
        paddingVertical: 7,
        borderRadius: Radius.full,
        backgroundColor: Colors.gray100,
    },
    catChipActive: { backgroundColor: Colors.maroon },
    catText: { fontSize: FontSize.xs, fontWeight: '600', color: Colors.textSecondary },
    catTextActive: { color: Colors.white },
    list: { padding: Spacing.lg, gap: Spacing.sm },
    itemCard: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        backgroundColor: Colors.white,
        borderRadius: Radius.xl,
        padding: Spacing.lg,
        borderWidth: 1,
        borderColor: Colors.borderLight,
        ...Shadows.sm,
    },
    itemLeft: { flex: 1, marginRight: Spacing.md },
    titleRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
    vegDot: {
        width: 14,
        height: 14,
        borderRadius: 3,
        borderWidth: 1.5,
        alignItems: 'center',
        justifyContent: 'center',
    },
    vegInner: { width: 7, height: 7, borderRadius: 4 },
    itemName: { fontSize: FontSize.base, fontWeight: '700', color: Colors.textPrimary, flex: 1 },
    itemPrice: {
        fontSize: FontSize.sm,
        color: Colors.textSecondary,
        fontWeight: '600',
        marginTop: 4,
        fontVariant: ['tabular-nums'],
    },
    addBtn: {
        backgroundColor: Colors.saffronSoft,
        borderRadius: Radius.lg,
        paddingHorizontal: Spacing.lg,
        paddingVertical: Spacing.sm,
        borderWidth: 1,
        borderColor: Colors.saffron + '40',
    },
    addBtnDisabled: { backgroundColor: Colors.gray100, borderColor: Colors.gray200 },
    addBtnText: { color: Colors.saffronDark, fontWeight: '700', fontSize: FontSize.sm },
    stepper: {
        flexDirection: 'row',
        alignItems: 'center',
        backgroundColor: Colors.maroon,
        borderRadius: Radius.lg,
        paddingHorizontal: 4,
        paddingVertical: 3,
        gap: Spacing.sm,
    },
    stepBtn: { width: 28, height: 28, alignItems: 'center', justifyContent: 'center' },
    stepBtnText: { color: Colors.white, fontSize: 18, fontWeight: '700' },
    stepQty: {
        color: Colors.white,
        fontWeight: '800',
        fontSize: FontSize.sm,
        minWidth: 18,
        textAlign: 'center',
        fontVariant: ['tabular-nums'],
    },
    cartFooter: {
        position: 'absolute',
        left: Spacing.lg,
        right: Spacing.lg,
        bottom: Spacing.lg,
    },
    cartBar: {
        backgroundColor: Colors.maroon,
        borderRadius: Radius.xl,
        paddingHorizontal: Spacing.xl,
        paddingVertical: Spacing.md,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        ...Shadows.float,
    },
    cartBarCount: { color: 'rgba(255,255,255,0.75)', fontSize: FontSize.xs, fontWeight: '600' },
    cartBarTotal: {
        color: Colors.white,
        fontSize: FontSize.lg,
        fontWeight: '800',
        fontVariant: ['tabular-nums'],
    },
    cartBarCta: {
        backgroundColor: Colors.saffron,
        borderRadius: Radius.lg,
        paddingHorizontal: Spacing.lg,
        paddingVertical: Spacing.sm,
    },
    cartBarCtaText: { color: Colors.white, fontWeight: '800', fontSize: FontSize.sm },
    emptyBox: { alignItems: 'center', paddingVertical: 80 },
    emptyEmoji: { fontSize: 42, marginBottom: Spacing.sm },
    emptyText: { fontSize: FontSize.base, color: Colors.textSecondary, fontWeight: '600' },
    modalOverlay: { flex: 1, justifyContent: 'flex-end' },
    modalBackdrop: { ...StyleSheet.absoluteFillObject, backgroundColor: Colors.overlay },
    sheet: {
        backgroundColor: Colors.white,
        borderTopLeftRadius: Radius.xxl,
        borderTopRightRadius: Radius.xxl,
        paddingHorizontal: Spacing.xl,
        paddingTop: Spacing.sm,
        paddingBottom: Spacing.xxxl,
        maxHeight: '85%',
        ...Shadows.float,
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
    sheetTitle: { fontSize: FontSize.xl, fontWeight: '800', color: Colors.textPrimary },
    clearLink: { fontSize: FontSize.sm, fontWeight: '700', color: Colors.error },
    cartScroll: { maxHeight: 340 },
    cartRow: {
        flexDirection: 'row',
        alignItems: 'center',
        paddingVertical: Spacing.sm,
        borderBottomWidth: StyleSheet.hairlineWidth,
        borderBottomColor: Colors.borderLight,
    },
    cartRowName: { fontSize: FontSize.base, fontWeight: '700', color: Colors.textPrimary },
    cartRowMeta: { fontSize: FontSize.xs, color: Colors.textSecondary, marginTop: 2 },
    fieldLabel: {
        fontSize: FontSize.xs,
        fontWeight: '700',
        color: Colors.textSecondary,
        textTransform: 'uppercase',
        marginTop: Spacing.lg,
        marginBottom: Spacing.xs,
    },
    inputRow: { flexDirection: 'row', gap: Spacing.sm },
    input: {
        backgroundColor: Colors.gray100,
        borderRadius: Radius.lg,
        paddingHorizontal: Spacing.md,
        paddingVertical: 11,
        fontSize: FontSize.sm,
        color: Colors.textPrimary,
    },
    payRow: { flexDirection: 'row', gap: Spacing.sm },
    payChip: {
        flex: 1,
        paddingVertical: Spacing.md,
        borderRadius: Radius.lg,
        backgroundColor: Colors.gray100,
        alignItems: 'center',
    },
    payChipActive: { backgroundColor: Colors.maroon },
    payChipText: { fontSize: FontSize.sm, fontWeight: '700', color: Colors.textSecondary },
    payChipTextActive: { color: Colors.white },
    kdsRow: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        paddingTop: Spacing.md,
        marginTop: Spacing.sm,
        borderTopWidth: StyleSheet.hairlineWidth,
        borderTopColor: Colors.borderLight,
    },
    kdsLabel: { fontSize: FontSize.sm, fontWeight: '700', color: Colors.textPrimary },
    kdsSub: { fontSize: FontSize.xs, color: Colors.textSecondary, marginTop: 2 },
    totalBar: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
        paddingVertical: Spacing.md,
        borderTopWidth: StyleSheet.hairlineWidth,
        borderTopColor: Colors.borderLight,
        marginTop: Spacing.md,
    },
    totalLabel: { fontSize: FontSize.base, fontWeight: '600', color: Colors.textSecondary },
    totalValue: {
        fontSize: FontSize.xxl,
        fontWeight: '800',
        color: Colors.textPrimary,
        fontVariant: ['tabular-nums'],
    },
    actionsRow: { flexDirection: 'row', gap: Spacing.sm },
    secondaryBtn: {
        flex: 1,
        backgroundColor: Colors.gray100,
        borderRadius: Radius.lg,
        paddingVertical: Spacing.lg,
        alignItems: 'center',
    },
    secondaryBtnText: { fontSize: FontSize.base, fontWeight: '700', color: Colors.textPrimary },
    primaryBtn: {
        flex: 2,
        backgroundColor: Colors.saffron,
        borderRadius: Radius.lg,
        paddingVertical: Spacing.lg,
        alignItems: 'center',
    },
    primaryBtnText: { fontSize: FontSize.base, fontWeight: '800', color: Colors.white },
});
