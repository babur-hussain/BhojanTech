import React, { useState } from 'react';
import {
    Alert,
    FlatList,
    StyleSheet,
    Text,
    TextInput,
    TouchableOpacity,
    View,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { useNavigation, useRoute } from '@react-navigation/native';
import ReactNativeHapticFeedback from 'react-native-haptic-feedback';
import { Spacing } from '../../constants/theme';
import { AppleColors, AppleRadius, AppleShadows } from '../../constants/appleTheme';
import { BackCircleButton } from '../../components/BackCircleButton';
import { AppIcon } from '../../components/AppIcon';
import { useOrders } from '../../hooks/useOrders';
import { useTablesStore } from '../../store/tablesStore';
import { OrderItem } from '../../types';
import { inrFormat } from '../../utils/formatters';

export default function OrderSummaryScreen() {
    const route = useRoute<any>();
    const navigation = useNavigation<any>();
    const insets = useSafeAreaInsets();
    const {
        tableId,
        tableNumber,
        orderId: existingOrderId,
        cart: initialCart,
        guestCount: initialGuestCount,
        customerName: initialCustomerName,
        customerPhone: initialCustomerPhone,
    } = route.params;

    const [cart, setCart] = useState<OrderItem[]>(initialCart || []);
    const [guestCount, setGuestCount] = useState<number>(initialGuestCount || 2);
    const [customerName, setCustomerName] = useState<string>(initialCustomerName || '');
    const [customerPhone, setCustomerPhone] = useState<string>(initialCustomerPhone || '');
    const { createOrder, addItemsToOrder, sendKOT, isSubmitting } = useOrders();

    const total = cart.reduce((s, c) => s + c.priceAtOrderTime * c.quantity, 0);

    const navigateToTableOrder = (resolvedOrderId: string) => {
        const routes = navigation.getState()?.routes || [];
        const hasTableOrder = routes.some((r: any) => r.name === 'TableOrder');
        if (hasTableOrder) {
            navigation.navigate('TableOrder', {
                tableId,
                tableNumber,
                orderId: resolvedOrderId,
            });
            return;
        }
        navigation.popToTop();
        navigation.navigate('TableOrder', {
            tableId,
            tableNumber,
            orderId: resolvedOrderId,
        });
    };

    const handleSendKOT = async () => {
        if (cart.length === 0) return;
        try {
            const payloadItems = cart.map((c) => ({
                menuItemId: c.menuItemId,
                name: c.name,
                variantName: c.variantName,
                quantity: c.quantity,
                priceAtOrderTime: c.priceAtOrderTime,
                notes: c.notes,
            }));

            const opts = {
                sendToKitchen: true,
                guestCount,
                customerName: customerName.trim() || undefined,
                customerPhone: customerPhone.trim() || undefined,
            };

            const order = existingOrderId
                ? await addItemsToOrder(existingOrderId, payloadItems, opts)
                : await createOrder(tableId, payloadItems, opts);

            // Backend creates the KOT atomically when sendToKitchen: true.
            // Only fallback to /kot if any returned item is unexpectedly still unsent.
            const unsentIds = (order.items || [])
                .filter((i: any) => i.sentToKitchen === false)
                .map((i: any) => i.id || i._id)
                .filter(Boolean);

            if (unsentIds.length > 0) {
                await sendKOT(order.id, unsentIds);
            }

            ReactNativeHapticFeedback.trigger('notificationSuccess');
            navigateToTableOrder(order.id);
        } catch (err: any) {
            if (err?.status === 409 || err?.status === 403 || err?.code === 'TABLE_LOCKED_BY_OTHER_WAITER') {
                useTablesStore.getState().fetchTables().catch(() => {});
            }
            Alert.alert('Error', err?.message || 'Could not send KOT');
        }
    };

    const updateQty = (id: string, delta: number) => {
        ReactNativeHapticFeedback.trigger('selection');
        setCart((prev) =>
            prev.map((c) => (c.id === id ? { ...c, quantity: Math.max(1, c.quantity + delta) } : c)),
        );
    };

    const removeItem = (id: string) => {
        ReactNativeHapticFeedback.trigger('impactLight');
        setCart((prev) => prev.filter((c) => c.id !== id));
    };

    return (
        <SafeAreaView style={styles.container} edges={['top']}>
            <View style={styles.header}>
                <BackCircleButton onPress={() => navigation.goBack()} />
                <View style={{ flex: 1 }}>
                    <Text style={styles.title}>Review Order</Text>
                    <Text style={styles.subtitle}>Table {tableNumber}</Text>
                </View>
                <View style={styles.tableBadge}>
                    <Text style={styles.tableBadgeText}>T{tableNumber}</Text>
                </View>
            </View>

            <FlatList
                data={cart}
                keyExtractor={(item) => item.id}
                contentContainerStyle={styles.listContent}
                ListHeaderComponent={
                    <View style={styles.metaCard}>
                        <View style={styles.paxRow}>
                            <View style={styles.paxLeft}>
                                <View style={styles.paxIcon}>
                                    <AppIcon
                                        name="customers"
                                        size={16}
                                        color={AppleColors.blueVibrant}
                                        strokeWidth={2.1}
                                    />
                                </View>
                                <Text style={styles.paxLabel}>Guests (Pax)</Text>
                            </View>
                            <View style={styles.stepper}>
                                <TouchableOpacity
                                    style={styles.stepBtn}
                                    onPress={() => setGuestCount((g) => Math.max(1, g - 1))}
                                >
                                    <AppIcon
                                        name="minus"
                                        size={13}
                                        color={AppleColors.label}
                                        strokeWidth={2.4}
                                    />
                                </TouchableOpacity>
                                <Text style={styles.stepVal}>{guestCount}</Text>
                                <TouchableOpacity
                                    style={styles.stepBtn}
                                    onPress={() => setGuestCount((g) => Math.min(30, g + 1))}
                                >
                                    <AppIcon
                                        name="plus"
                                        size={13}
                                        color={AppleColors.label}
                                        strokeWidth={2.4}
                                    />
                                </TouchableOpacity>
                            </View>
                        </View>

                        <View style={styles.guestInputs}>
                            <TextInput
                                style={[styles.guestInput, { flex: 1 }]}
                                value={customerName}
                                onChangeText={setCustomerName}
                                placeholder="Guest name (optional)"
                                placeholderTextColor={AppleColors.labelTertiary}
                            />
                            <TextInput
                                style={[styles.guestInput, { flex: 1 }]}
                                value={customerPhone}
                                onChangeText={setCustomerPhone}
                                placeholder="Phone (optional)"
                                placeholderTextColor={AppleColors.labelTertiary}
                                keyboardType="phone-pad"
                            />
                        </View>
                    </View>
                }
                renderItem={({ item }) => (
                    <View style={styles.itemRow}>
                        <View style={styles.itemInfo}>
                            <Text style={styles.itemName}>{item.name}</Text>
                            {item.variantName ? (
                                <Text style={styles.variant}>{item.variantName}</Text>
                            ) : null}
                            {item.notes ? (
                                <View style={styles.noteRow}>
                                    <AppIcon
                                        name="note"
                                        size={12}
                                        color={AppleColors.peachInk}
                                        strokeWidth={2}
                                    />
                                    <Text style={styles.notes}>{item.notes}</Text>
                                </View>
                            ) : null}
                            <Text style={styles.price}>
                                {inrFormat(item.priceAtOrderTime * item.quantity)}
                            </Text>
                        </View>
                        <View style={styles.qtyControl}>
                            <TouchableOpacity
                                style={styles.qtyBtn}
                                onPress={() => updateQty(item.id, -1)}
                            >
                                <AppIcon
                                    name="minus"
                                    size={13}
                                    color={AppleColors.label}
                                    strokeWidth={2.4}
                                />
                            </TouchableOpacity>
                            <Text style={styles.qty}>{item.quantity}</Text>
                            <TouchableOpacity
                                style={styles.qtyBtn}
                                onPress={() => updateQty(item.id, 1)}
                            >
                                <AppIcon
                                    name="plus"
                                    size={13}
                                    color={AppleColors.label}
                                    strokeWidth={2.4}
                                />
                            </TouchableOpacity>
                        </View>
                        <TouchableOpacity
                            onPress={() => removeItem(item.id)}
                            style={styles.removeBtn}
                        >
                            <AppIcon
                                name="trash"
                                size={15}
                                color={AppleColors.red}
                                strokeWidth={2.1}
                            />
                        </TouchableOpacity>
                    </View>
                )}
            />

            <View style={[styles.footer, { paddingBottom: Math.max(insets.bottom, 16) }]}>
                <View style={styles.totalRow}>
                    <Text style={styles.totalLabel}>
                        Subtotal ({cart.reduce((s, c) => s + c.quantity, 0)} items)
                    </Text>
                    <Text style={styles.totalValue}>{inrFormat(total)}</Text>
                </View>
                <TouchableOpacity
                    style={[
                        styles.kotBtn,
                        (isSubmitting || cart.length === 0) && styles.kotBtnDisabled,
                    ]}
                    onPress={handleSendKOT}
                    disabled={isSubmitting || cart.length === 0}
                    activeOpacity={0.86}
                >
                    <AppIcon name="send" size={17} color="#FFFFFF" strokeWidth={2.2} />
                    <Text style={styles.kotBtnText}>
                        {isSubmitting ? 'Sending KOT...' : 'Send KOT to Kitchen'}
                    </Text>
                </TouchableOpacity>
            </View>
        </SafeAreaView>
    );
}

const styles = StyleSheet.create({
    container: { flex: 1, backgroundColor: AppleColors.canvas },
    header: {
        flexDirection: 'row',
        alignItems: 'center',
        paddingHorizontal: Spacing.lg,
        paddingVertical: 10,
        gap: 12,
    },
    title: {
        fontSize: 20,
        fontWeight: '800',
        color: AppleColors.label,
        letterSpacing: -0.4,
    },
    subtitle: { fontSize: 12, color: AppleColors.labelSecondary, marginTop: 1 },
    tableBadge: {
        backgroundColor: AppleColors.skyBg,
        borderRadius: AppleRadius.pill,
        paddingHorizontal: 11,
        paddingVertical: 5,
    },
    tableBadgeText: { fontSize: 12, fontWeight: '800', color: AppleColors.blueVibrant },
    listContent: { padding: Spacing.lg, paddingBottom: 28 },
    metaCard: {
        backgroundColor: AppleColors.surface,
        borderRadius: AppleRadius.card,
        padding: 14,
        marginBottom: 14,
        borderWidth: 1,
        borderColor: AppleColors.borderSoft,
        gap: 12,
        ...AppleShadows.card,
    },
    paxRow: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
    },
    paxLeft: { flexDirection: 'row', alignItems: 'center', gap: 9 },
    paxIcon: {
        width: 32,
        height: 32,
        borderRadius: 10,
        backgroundColor: AppleColors.skyBg,
        alignItems: 'center',
        justifyContent: 'center',
    },
    paxLabel: { fontSize: 14, fontWeight: '700', color: AppleColors.label },
    stepper: {
        flexDirection: 'row',
        alignItems: 'center',
        backgroundColor: AppleColors.surfaceSecondary,
        borderRadius: AppleRadius.pill,
        padding: 3,
    },
    stepBtn: {
        width: 30,
        height: 30,
        borderRadius: 15,
        backgroundColor: AppleColors.surface,
        alignItems: 'center',
        justifyContent: 'center',
    },
    stepVal: {
        fontSize: 15,
        fontWeight: '800',
        color: AppleColors.label,
        minWidth: 28,
        textAlign: 'center',
        fontVariant: ['tabular-nums'],
    },
    guestInputs: { flexDirection: 'row', gap: 8 },
    guestInput: {
        backgroundColor: AppleColors.surfaceSecondary,
        borderRadius: AppleRadius.squircleSm,
        paddingHorizontal: 11,
        paddingVertical: 9,
        fontSize: 13,
        color: AppleColors.label,
    },
    itemRow: {
        flexDirection: 'row',
        alignItems: 'center',
        backgroundColor: AppleColors.surface,
        borderRadius: AppleRadius.card,
        padding: 14,
        marginBottom: 10,
        borderWidth: 1,
        borderColor: AppleColors.borderSoft,
        ...AppleShadows.card,
    },
    itemInfo: { flex: 1, paddingRight: 8 },
    itemName: { fontSize: 15, fontWeight: '700', color: AppleColors.label },
    variant: { fontSize: 12, color: AppleColors.labelTertiary, marginTop: 1 },
    noteRow: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 3 },
    notes: { fontSize: 12, color: AppleColors.peachInk },
    price: {
        fontSize: 14,
        color: AppleColors.label,
        fontWeight: '800',
        marginTop: 5,
        fontVariant: ['tabular-nums'],
    },
    qtyControl: {
        flexDirection: 'row',
        alignItems: 'center',
        backgroundColor: AppleColors.surfaceSecondary,
        borderRadius: AppleRadius.pill,
        padding: 3,
        marginRight: 8,
    },
    qtyBtn: {
        width: 28,
        height: 28,
        borderRadius: 14,
        backgroundColor: AppleColors.surface,
        justifyContent: 'center',
        alignItems: 'center',
    },
    qty: {
        fontSize: 14,
        fontWeight: '800',
        marginHorizontal: 8,
        color: AppleColors.label,
        fontVariant: ['tabular-nums'],
    },
    removeBtn: {
        width: 34,
        height: 34,
        borderRadius: 17,
        backgroundColor: AppleColors.roseBg,
        alignItems: 'center',
        justifyContent: 'center',
    },
    footer: {
        backgroundColor: AppleColors.surface,
        borderTopWidth: StyleSheet.hairlineWidth,
        borderTopColor: AppleColors.hairline,
        paddingHorizontal: Spacing.xl,
        paddingTop: 14,
        ...AppleShadows.sheet,
    },
    totalRow: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
        marginBottom: 12,
    },
    totalLabel: { fontSize: 14, fontWeight: '600', color: AppleColors.labelSecondary },
    totalValue: {
        fontSize: 22,
        fontWeight: '800',
        color: AppleColors.label,
        fontVariant: ['tabular-nums'],
    },
    kotBtn: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 8,
        backgroundColor: AppleColors.blueVibrant,
        borderRadius: AppleRadius.squircle,
        paddingVertical: 15,
        ...AppleShadows.heroBlue,
    },
    kotBtnDisabled: { opacity: 0.55 },
    kotBtnText: { color: '#FFFFFF', fontSize: 16, fontWeight: '700' },
});
