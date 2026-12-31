import React, { useEffect, useMemo, useState } from 'react';
import {
    FlatList,
    StyleSheet,
    Text,
    TextInput,
    TouchableOpacity,
    View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useNavigation, useRoute } from '@react-navigation/native';
import ReactNativeHapticFeedback from 'react-native-haptic-feedback';
import Animated, { SlideInDown, SlideOutDown } from 'react-native-reanimated';
import { Colors, Spacing } from '../../constants/theme';
import { AppleColors, AppleRadius, AppleShadows } from '../../constants/appleTheme';
import { BackCircleButton } from '../../components/BackCircleButton';
import { AppIcon } from '../../components/AppIcon';
import MenuItemCard from '../../components/MenuItemCard';
import ItemBottomSheet from '../../components/ItemBottomSheet';
import { useMenuStore } from '../../store/menuStore';
import { useOrdersStore } from '../../store/ordersStore';
import { useAuthStore } from '../../store/authStore';
import { Permission, hasPermission, useCapabilities } from '../../loyalty';
import { ItemVariant, MenuItem, OrderItem } from '../../types';
import { inrFormat } from '../../utils/formatters';

export default function OrderScreen() {
    const route = useRoute<any>();
    const navigation = useNavigation<any>();
    const {
        tableId,
        tableNumber,
        orderId: existingOrderId,
        guestCount,
        customerName,
        customerPhone,
    } = route.params;

    const user = useAuthStore((s) => s.user);
    const capabilities = useCapabilities();
    const canSettleBill = hasPermission(Permission.INVOICE_CREATE, user, capabilities.permissions);

    const { categories, items, fetchMenu } = useMenuStore();
    const existingOrder = useOrdersStore((s) =>
        existingOrderId ? s.orders.find((o) => o.id === existingOrderId) : undefined,
    );

    const [selectedCatId, setSelectedCatId] = useState<string | null>(null);
    const [searchQuery, setSearchQuery] = useState('');
    const [vegOnly, setVegOnly] = useState(false);
    const [cart, setCart] = useState<OrderItem[]>([]);
    const [selectedItemForSheet, setSelectedItemForSheet] = useState<MenuItem | null>(null);

    useEffect(() => {
        fetchMenu();
    }, [fetchMenu]);

    const filteredItems = useMemo(() => {
        const q = searchQuery.trim().toLowerCase();
        return items.filter((i) => {
            if (!i.isAvailable) return false;
            if (selectedCatId && i.categoryId !== selectedCatId) return false;
            if (vegOnly && !i.isVeg) return false;
            if (
                q &&
                !i.name.toLowerCase().includes(q) &&
                !(i.hindiName || '').toLowerCase().includes(q)
            ) {
                return false;
            }
            return true;
        });
    }, [selectedCatId, items, searchQuery, vegOnly]);

    const addCartLine = (item: MenuItem, variant: ItemVariant, quantity: number, notes: string) => {
        ReactNativeHapticFeedback.trigger('impactLight');
        setCart((prev) => {
            const existing = prev.find(
                (c) =>
                    c.menuItemId === item.id &&
                    c.variantName === variant.name &&
                    (c.notes || '') === (notes || ''),
            );
            if (existing) {
                return prev.map((c) =>
                    c.id === existing.id ? { ...c, quantity: c.quantity + quantity } : c,
                );
            }
            return [
                ...prev,
                {
                    id: `${Date.now()}_${Math.random().toString(36).slice(2)}`,
                    menuItemId: item.id,
                    name: item.name,
                    variantName: variant.name,
                    quantity,
                    priceAtOrderTime: variant.priceINR,
                    notes: notes || undefined,
                    sentToKitchen: false,
                },
            ];
        });
    };

    const handleItemPress = (item: MenuItem) => {
        ReactNativeHapticFeedback.trigger('selection');
        setSelectedItemForSheet(item);
    };

    const handleQuickAdd = (item: MenuItem) => {
        if ((item.variants?.length || 0) > 1) {
            setSelectedItemForSheet(item);
            return;
        }
        const defaultVariant = item.variants?.[0] || { name: 'Regular', priceINR: 0 };
        addCartLine(item, defaultVariant, 1, '');
    };

    const handleAddItemFromSheet = (variant: ItemVariant, quantity: number, notes: string) => {
        if (!selectedItemForSheet) return;
        addCartLine(selectedItemForSheet, variant, quantity, notes);
    };

    const cartTotal = useMemo(
        () => cart.reduce((sum, c) => sum + c.priceAtOrderTime * c.quantity, 0),
        [cart],
    );

    const resolvedGuestCount = guestCount ?? existingOrder?.guestCount;

    const handleProceed = () => {
        if (cart.length === 0) return;
        navigation.navigate('OrderSummary', {
            tableId,
            tableNumber,
            orderId: existingOrderId || null,
            cart,
            guestCount: resolvedGuestCount,
            customerName: customerName || existingOrder?.customerName,
            customerPhone: customerPhone || existingOrder?.customerPhone,
        });
    };

    return (
        <SafeAreaView style={styles.container} edges={['top']}>
            <View style={styles.header}>
                <BackCircleButton onPress={() => navigation.goBack()} />
                <View style={{ flex: 1 }}>
                    <View style={styles.titleRow}>
                        <Text style={styles.title}>Table {tableNumber}</Text>
                        {resolvedGuestCount ? (
                            <View style={styles.guestBadge}>
                                <AppIcon
                                    name="customers"
                                    size={11}
                                    color={AppleColors.blueVibrant}
                                    strokeWidth={2.2}
                                />
                                <Text style={styles.guestBadgeText}>
                                    {resolvedGuestCount} guests
                                </Text>
                            </View>
                        ) : null}
                    </View>
                    <Text style={styles.subtitle}>
                        {existingOrderId ? 'Adding items to running order' : 'Select dishes for KOT'}
                    </Text>
                </View>

                {existingOrderId ? (
                    canSettleBill ? (
                        <TouchableOpacity
                            style={styles.billChip}
                            onPress={() =>
                                navigation.navigate('Billing', { orderId: existingOrderId })
                            }
                        >
                            <AppIcon name="pos" size={13} color="#FFFFFF" strokeWidth={2.2} />
                            <Text style={styles.billChipText}>Bill</Text>
                        </TouchableOpacity>
                    ) : (
                        <TouchableOpacity
                            style={styles.viewTableChip}
                            onPress={() =>
                                navigation.navigate('TableOrder', {
                                    tableId,
                                    tableNumber,
                                    orderId: existingOrderId,
                                })
                            }
                        >
                            <Text style={styles.viewTableText}>View Table</Text>
                        </TouchableOpacity>
                    )
                ) : null}
            </View>

            {/* Running Order Pill */}
            {existingOrderId && existingOrder ? (
                <TouchableOpacity
                    style={styles.runningPill}
                    onPress={() =>
                        navigation.navigate('TableOrder', {
                            tableId,
                            tableNumber,
                            orderId: existingOrderId,
                        })
                    }
                    activeOpacity={0.8}
                >
                    <View style={styles.runningPillLeft}>
                        <View style={styles.runningDot} />
                        <Text style={styles.runningPillText}>
                            Running Order · {existingOrder.items?.length || 0} items ·{' '}
                            {inrFormat(existingOrder.totalAmountINR)}
                        </Text>
                    </View>
                    <AppIcon
                        name="chevron_right"
                        size={14}
                        color={AppleColors.blueVibrant}
                        strokeWidth={2.3}
                    />
                </TouchableOpacity>
            ) : null}

            {/* Search + Veg Filter */}
            <View style={styles.searchRow}>
                <View style={styles.searchBox}>
                    <AppIcon
                        name="search"
                        size={16}
                        color={AppleColors.labelTertiary}
                        strokeWidth={2.1}
                    />
                    <TextInput
                        style={styles.searchInput}
                        value={searchQuery}
                        onChangeText={setSearchQuery}
                        placeholder="Search dishes..."
                        placeholderTextColor={AppleColors.labelTertiary}
                    />
                    {searchQuery.length > 0 && (
                        <TouchableOpacity onPress={() => setSearchQuery('')}>
                            <AppIcon
                                name="close"
                                size={14}
                                color={AppleColors.labelTertiary}
                                strokeWidth={2.2}
                            />
                        </TouchableOpacity>
                    )}
                </View>

                <TouchableOpacity
                    style={[styles.vegToggle, vegOnly && styles.vegToggleActive]}
                    onPress={() => setVegOnly((v) => !v)}
                >
                    <View
                        style={[
                            styles.vegDot,
                            { backgroundColor: Colors.vegGreen },
                        ]}
                    />
                    <Text style={[styles.vegToggleText, vegOnly && styles.vegToggleTextActive]}>
                        Veg
                    </Text>
                </TouchableOpacity>
            </View>

            {/* Category Pills */}
            <FlatList
                horizontal
                data={[
                    { id: null as string | null, name: 'All' },
                    ...categories.map((c) => ({ id: c.id, name: c.name })),
                ]}
                keyExtractor={(item) => item.id || 'all'}
                showsHorizontalScrollIndicator={false}
                style={styles.catListWrap}
                contentContainerStyle={styles.catList}
                renderItem={({ item }) => (
                    <TouchableOpacity
                        style={[styles.catPill, selectedCatId === item.id && styles.catPillActive]}
                        onPress={() => setSelectedCatId(item.id)}
                    >
                        <Text
                            style={[
                                styles.catText,
                                selectedCatId === item.id && styles.catTextActive,
                            ]}
                        >
                            {item.name}
                        </Text>
                    </TouchableOpacity>
                )}
            />

            {/* Menu Grid */}
            <FlatList
                data={filteredItems}
                numColumns={2}
                columnWrapperStyle={styles.row}
                keyExtractor={(item) => item.id}
                contentContainerStyle={{ paddingHorizontal: Spacing.lg, paddingBottom: 118 }}
                renderItem={({ item }) => {
                    const count = cart
                        .filter((c) => c.menuItemId === item.id)
                        .reduce((s, c) => s + c.quantity, 0);
                    return (
                        <View style={styles.cardWrapper}>
                            <MenuItemCard
                                item={item}
                                onPress={handleItemPress}
                                onQuickAdd={handleQuickAdd}
                                cartCount={count}
                            />
                        </View>
                    );
                }}
                ListEmptyComponent={
                    <View style={styles.emptyBox}>
                        <AppIcon
                            name="menu"
                            size={26}
                            color={AppleColors.labelTertiary}
                            strokeWidth={1.8}
                        />
                        <Text style={styles.empty}>No dishes available.</Text>
                    </View>
                }
            />

            {/* Frosted-Obsidian Floating Cart Bar */}
            {cart.length > 0 && (
                <Animated.View
                    entering={SlideInDown.duration(220)}
                    exiting={SlideOutDown.duration(220)}
                    style={styles.cartBarWrapper}
                >
                    <TouchableOpacity
                        style={styles.cartBar}
                        onPress={handleProceed}
                        activeOpacity={0.88}
                    >
                        <View>
                            <Text style={styles.cartCount}>
                                {cart.reduce((s, c) => s + c.quantity, 0)} items selected
                            </Text>
                            <Text style={styles.cartTotal}>{inrFormat(cartTotal)}</Text>
                        </View>
                        <View style={styles.reviewPill}>
                            <Text style={styles.reviewText}>Review & KOT</Text>
                            <AppIcon name="arrow_right" size={14} color="#FFFFFF" strokeWidth={2.4} />
                        </View>
                    </TouchableOpacity>
                </Animated.View>
            )}

            {selectedItemForSheet && (
                <ItemBottomSheet
                    item={selectedItemForSheet}
                    visible={!!selectedItemForSheet}
                    onClose={() => setSelectedItemForSheet(null)}
                    onAdd={handleAddItemFromSheet}
                />
            )}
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
    titleRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    title: {
        fontSize: 20,
        fontWeight: '800',
        color: AppleColors.label,
        letterSpacing: -0.4,
    },
    guestBadge: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 4,
        backgroundColor: AppleColors.skyBg,
        borderRadius: AppleRadius.pill,
        paddingHorizontal: 8,
        paddingVertical: 3,
    },
    guestBadgeText: { fontSize: 11, fontWeight: '700', color: AppleColors.blueVibrant },
    subtitle: { fontSize: 12, color: AppleColors.labelSecondary, marginTop: 2 },
    billChip: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 5,
        backgroundColor: AppleColors.label,
        borderRadius: AppleRadius.pill,
        paddingHorizontal: 12,
        paddingVertical: 7,
    },
    billChipText: { color: '#FFFFFF', fontSize: 12, fontWeight: '700' },
    viewTableChip: {
        backgroundColor: AppleColors.skyBg,
        borderRadius: AppleRadius.pill,
        paddingHorizontal: 12,
        paddingVertical: 7,
        borderWidth: 1,
        borderColor: 'rgba(22, 119, 255, 0.25)',
    },
    viewTableText: { color: AppleColors.blueVibrant, fontSize: 12, fontWeight: '700' },
    runningPill: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        marginHorizontal: Spacing.lg,
        marginBottom: 10,
        paddingHorizontal: 12,
        paddingVertical: 9,
        borderRadius: AppleRadius.squircle,
        backgroundColor: AppleColors.skyBg,
        borderWidth: 1,
        borderColor: 'rgba(22, 119, 255, 0.18)',
    },
    runningPillLeft: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    runningDot: {
        width: 7,
        height: 7,
        borderRadius: 3.5,
        backgroundColor: AppleColors.blueVibrant,
    },
    runningPillText: {
        fontSize: 12,
        fontWeight: '700',
        color: AppleColors.blueVibrant,
        fontVariant: ['tabular-nums'],
    },
    searchRow: {
        flexDirection: 'row',
        paddingHorizontal: Spacing.lg,
        gap: 8,
        marginBottom: 10,
    },
    searchBox: {
        flex: 1,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        backgroundColor: AppleColors.surface,
        borderRadius: AppleRadius.squircle,
        paddingHorizontal: 12,
        borderWidth: 1,
        borderColor: AppleColors.borderSoft,
    },
    searchInput: {
        flex: 1,
        paddingVertical: 10,
        fontSize: 15,
        color: AppleColors.label,
    },
    vegToggle: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        backgroundColor: AppleColors.surface,
        borderRadius: AppleRadius.squircle,
        paddingHorizontal: 13,
        borderWidth: 1,
        borderColor: AppleColors.borderSoft,
    },
    vegToggleActive: {
        backgroundColor: AppleColors.mintBg,
        borderColor: AppleColors.green,
    },
    vegDot: { width: 8, height: 8, borderRadius: 4 },
    vegToggleText: { fontSize: 13, fontWeight: '700', color: AppleColors.labelSecondary },
    vegToggleTextActive: { color: AppleColors.mintInk },
    catListWrap: { maxHeight: 42, marginBottom: 8 },
    catList: { paddingHorizontal: Spacing.lg, alignItems: 'center' },
    catPill: {
        backgroundColor: AppleColors.surface,
        borderRadius: AppleRadius.pill,
        paddingHorizontal: 14,
        paddingVertical: 7,
        marginRight: 8,
        borderWidth: 1,
        borderColor: AppleColors.borderSoft,
    },
    catPillActive: {
        backgroundColor: AppleColors.label,
        borderColor: AppleColors.label,
    },
    catText: { fontSize: 12, color: AppleColors.labelSecondary, fontWeight: '600' },
    catTextActive: { color: '#FFFFFF', fontWeight: '700' },
    row: { justifyContent: 'space-between' },
    cardWrapper: { width: '48.5%', marginBottom: 12 },
    emptyBox: { alignItems: 'center', marginTop: 64, gap: 8 },
    empty: { textAlign: 'center', color: AppleColors.labelTertiary, fontSize: 14 },
    cartBarWrapper: { position: 'absolute', bottom: 18, left: Spacing.lg, right: Spacing.lg },
    cartBar: {
        backgroundColor: 'rgba(28, 28, 30, 0.94)',
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
        paddingHorizontal: 18,
        paddingVertical: 13,
        borderRadius: AppleRadius.cardLg,
        borderWidth: 1,
        borderColor: 'rgba(255, 255, 255, 0.14)',
        ...AppleShadows.sheet,
    },
    cartCount: { color: '#AEAEB2', fontWeight: '600', fontSize: 12 },
    cartTotal: {
        color: '#FFFFFF',
        fontWeight: '800',
        fontSize: 18,
        marginTop: 1,
        fontVariant: ['tabular-nums'],
    },
    reviewPill: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        backgroundColor: AppleColors.blueVibrant,
        borderRadius: AppleRadius.pill,
        paddingHorizontal: 15,
        paddingVertical: 9,
    },
    reviewText: { color: '#FFFFFF', fontWeight: '700', fontSize: 13 },
});
