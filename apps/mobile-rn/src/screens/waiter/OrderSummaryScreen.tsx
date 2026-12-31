import React, { useState } from 'react';
import { View, Text, FlatList, TouchableOpacity, StyleSheet, Alert } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useNavigation, useRoute } from '@react-navigation/native';
import { Colors, Spacing, FontSize, Radius, Shadows } from '../../constants/theme';
import { AppleColors } from '../../constants/appleTheme';
import { BackCircleButton } from '../../components/BackCircleButton';
import { useOrders } from '../../hooks/useOrders';
import { OrderItem } from '../../types';
import { inrFormat } from '../../utils/formatters';
import ReactNativeHapticFeedback from 'react-native-haptic-feedback';

export default function OrderSummaryScreen() {
    const route = useRoute<any>();
    const navigation = useNavigation<any>();
    const { tableId, tableNumber, orderId: existingOrderId, cart: initialCart } = route.params;
    const [cart, setCart] = useState<OrderItem[]>(initialCart || []);
    const { createOrder, addItemsToOrder, sendKOT, isSubmitting } = useOrders();

    const total = cart.reduce((s, c) => s + c.priceAtOrderTime * c.quantity, 0);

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

            let order;
            if (existingOrderId) {
                order = await addItemsToOrder(existingOrderId, payloadItems);
            } else {
                order = await createOrder(tableId, payloadItems);
            }

            const unsentIds = (order.items || [])
                .filter((i: any) => !i.sentToKitchen)
                .map((i: any) => i.id || i._id);

            if (unsentIds.length > 0) {
                await sendKOT(order.id, unsentIds);
            }

            ReactNativeHapticFeedback.trigger('notificationSuccess');
            Alert.alert('KOT Sent', `Table ${tableNumber} order sent to the kitchen.`, [
                { text: 'Done', onPress: () => navigation.popToTop() },
            ]);
        } catch (err: any) {
            Alert.alert('Error', err?.message || 'Could not send KOT');
        }
    };

    const updateQty = (id: string, delta: number) => {
        setCart((prev) =>
            prev.map((c) => (c.id === id ? { ...c, quantity: Math.max(1, c.quantity + delta) } : c)),
        );
    };

    const removeItem = (id: string) => {
        setCart((prev) => prev.filter((c) => c.id !== id));
    };

    return (
        <SafeAreaView style={styles.container} edges={['top']}>
            <View style={styles.header}>
                <BackCircleButton onPress={() => navigation.goBack()} />
                <Text style={styles.title}>Review — Table {tableNumber}</Text>
            </View>

            <FlatList
                data={cart}
                keyExtractor={(item) => item.id}
                contentContainerStyle={{ padding: Spacing.lg }}
                renderItem={({ item }) => (
                    <View style={styles.itemRow}>
                        <View style={styles.itemInfo}>
                            <Text style={styles.itemName}>{item.name}</Text>
                            {item.variantName ? <Text style={styles.variant}>{item.variantName}</Text> : null}
                            {item.notes ? <Text style={styles.notes}>📝 {item.notes}</Text> : null}
                            <Text style={styles.price}>{inrFormat(item.priceAtOrderTime * item.quantity)}</Text>
                        </View>
                        <View style={styles.qtyControl}>
                            <TouchableOpacity style={styles.qtyBtn} onPress={() => updateQty(item.id, -1)}>
                                <Text style={styles.qtyBtnText}>−</Text>
                            </TouchableOpacity>
                            <Text style={styles.qty}>{item.quantity}</Text>
                            <TouchableOpacity style={styles.qtyBtn} onPress={() => updateQty(item.id, 1)}>
                                <Text style={styles.qtyBtnText}>+</Text>
                            </TouchableOpacity>
                        </View>
                        <TouchableOpacity onPress={() => removeItem(item.id)} style={styles.removeBtn}>
                            <Text style={styles.remove}>✕</Text>
                        </TouchableOpacity>
                    </View>
                )}
            />

            <View style={styles.footer}>
                <View style={styles.totalRow}>
                    <Text style={styles.totalLabel}>Order Subtotal</Text>
                    <Text style={styles.totalValue}>{inrFormat(total)}</Text>
                </View>
                <TouchableOpacity
                    style={[styles.kotBtn, (isSubmitting || cart.length === 0) && styles.kotBtnDisabled]}
                    onPress={handleSendKOT}
                    disabled={isSubmitting || cart.length === 0}
                >
                    <Text style={styles.kotBtnText}>
                        {isSubmitting ? 'Sending KOT...' : 'Send to Kitchen (KOT)'}
                    </Text>
                </TouchableOpacity>
            </View>
        </SafeAreaView>
    );
}

const styles = StyleSheet.create({
    container: { flex: 1, backgroundColor: AppleColors.canvas },
    header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: Spacing.lg, paddingVertical: Spacing.md, gap: 12 },
    back: { fontSize: FontSize.md, color: Colors.saffronDark, fontWeight: '600', marginRight: Spacing.md },
    title: { fontSize: 19, fontWeight: '800', color: AppleColors.label, letterSpacing: -0.4 },
    itemRow: {
        flexDirection: 'row',
        alignItems: 'center',
        backgroundColor: Colors.white,
        borderRadius: Radius.xl,
        padding: Spacing.lg,
        marginBottom: Spacing.sm,
        borderWidth: 1,
        borderColor: Colors.borderLight,
        ...Shadows.card,
    },
    itemInfo: { flex: 1, paddingRight: Spacing.sm },
    itemName: { fontSize: FontSize.base, fontWeight: '700', color: Colors.textPrimary },
    variant: { fontSize: FontSize.xs, color: Colors.textMuted, marginTop: 1 },
    notes: { fontSize: FontSize.xs, color: Colors.saffronDark, marginTop: 2 },
    price: { fontSize: FontSize.sm, color: Colors.maroon, fontWeight: '800', marginTop: 4, fontVariant: ['tabular-nums'] },
    qtyControl: { flexDirection: 'row', alignItems: 'center', backgroundColor: Colors.cream, borderRadius: Radius.full, padding: 3, marginRight: Spacing.sm },
    qtyBtn: { width: 28, height: 28, borderRadius: 14, backgroundColor: Colors.white, justifyContent: 'center', alignItems: 'center' },
    qtyBtnText: { fontSize: FontSize.md, fontWeight: '700', color: Colors.textPrimary },
    qty: { fontSize: FontSize.base, fontWeight: '800', marginHorizontal: Spacing.sm, color: Colors.textPrimary, fontVariant: ['tabular-nums'] },
    removeBtn: { padding: 4 },
    remove: { fontSize: FontSize.md, color: Colors.error, fontWeight: '700' },
    footer: { backgroundColor: Colors.white, borderTopWidth: 1, borderTopColor: Colors.borderLight, paddingHorizontal: Spacing.xxl, paddingVertical: Spacing.lg },
    totalRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: Spacing.md },
    totalLabel: { fontSize: FontSize.base, fontWeight: '600', color: Colors.textSecondary },
    totalValue: { fontSize: FontSize.xl, fontWeight: '800', color: Colors.maroon, fontVariant: ['tabular-nums'] },
    kotBtn: { backgroundColor: Colors.maroon, borderRadius: Radius.lg, paddingVertical: Spacing.lg, alignItems: 'center', ...Shadows.sm },
    kotBtnDisabled: { opacity: 0.6 },
    kotBtnText: { color: Colors.white, fontSize: FontSize.md, fontWeight: '700' },
});
