import React, { useEffect, useState, useMemo } from 'react';
import { View, Text, FlatList, StyleSheet, TouchableOpacity, TextInput } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useNavigation, useRoute } from '@react-navigation/native';
import { Colors, Spacing, FontSize, Radius, Shadows } from '../../constants/theme';
import { AppleColors } from '../../constants/appleTheme';
import { BackCircleButton } from '../../components/BackCircleButton';
import { useMenuStore } from '../../store/menuStore';
import MenuItemCard from '../../components/MenuItemCard';
import { ItemVariant, MenuItem, OrderItem } from '../../types';
import { inrFormat } from '../../utils/formatters';
import ReactNativeHapticFeedback from 'react-native-haptic-feedback';
import Animated, { SlideInDown, SlideOutDown } from 'react-native-reanimated';
import ItemBottomSheet from '../../components/ItemBottomSheet';

export default function OrderScreen() {
    const route = useRoute<any>();
    const navigation = useNavigation<any>();
    const { tableId, tableNumber, orderId: existingOrderId } = route.params;
    const { categories, items, fetchMenu } = useMenuStore();
    const [selectedCatId, setSelectedCatId] = useState<string | null>(null);
    const [searchQuery, setSearchQuery] = useState('');
    const [vegOnly, setVegOnly] = useState(false);
    const [cart, setCart] = useState<OrderItem[]>([]);
    const [selectedItemForSheet, setSelectedItemForSheet] = useState<MenuItem | null>(null);

    useEffect(() => {
        fetchMenu();
    }, []);

    const filteredItems = useMemo(() => {
        const q = searchQuery.trim().toLowerCase();
        return items.filter((i) => {
            if (!i.isAvailable) return false;
            if (selectedCatId && i.categoryId !== selectedCatId) return false;
            if (vegOnly && !i.isVeg) return false;
            if (q && !i.name.toLowerCase().includes(q) && !(i.hindiName || '').toLowerCase().includes(q)) {
                return false;
            }
            return true;
        });
    }, [selectedCatId, items, searchQuery, vegOnly]);

    const handleItemPress = (item: MenuItem) => {
        ReactNativeHapticFeedback.trigger('impactLight');
        setSelectedItemForSheet(item);
    };

    const handleAddItem = (variant: ItemVariant, quantity: number, notes: string) => {
        const item = selectedItemForSheet;
        if (!item) return;
        ReactNativeHapticFeedback.trigger('impactLight');

        const existing = cart.find(
            (c) =>
                c.menuItemId === item.id &&
                c.variantName === variant.name &&
                (c.notes || '') === (notes || ''),
        );
        if (existing) {
            setCart(
                cart.map((c) =>
                    c.id === existing.id ? { ...c, quantity: c.quantity + quantity } : c,
                ),
            );
        } else {
            setCart([
                ...cart,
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
            ]);
        }
    };

    const cartTotal = useMemo(
        () => cart.reduce((sum, c) => sum + c.priceAtOrderTime * c.quantity, 0),
        [cart],
    );

    const handleProceed = () => {
        if (cart.length === 0) return;
        navigation.navigate('OrderSummary', {
            tableId,
            tableNumber,
            orderId: existingOrderId || null,
            cart,
        });
    };

    return (
        <SafeAreaView style={styles.container} edges={['top']}>
            <View style={styles.header}>
                <BackCircleButton onPress={() => navigation.goBack()} />
                <View style={{ flex: 1 }}>
                    <Text style={styles.title}>Table {tableNumber}</Text>
                    {existingOrderId ? (
                        <Text style={styles.subtitle}>Active order · Add new items</Text>
                    ) : null}
                </View>
                {existingOrderId ? (
                    <TouchableOpacity
                        style={styles.billChip}
                        onPress={() => navigation.navigate('Billing', { orderId: existingOrderId })}
                    >
                        <Text style={styles.billChipText}>Bill ↗</Text>
                    </TouchableOpacity>
                ) : null}
            </View>

            {/* Search + Veg Filter */}
            <View style={styles.searchRow}>
                <TextInput
                    style={styles.searchInput}
                    value={searchQuery}
                    onChangeText={setSearchQuery}
                    placeholder="Search dishes..."
                    placeholderTextColor={Colors.textMuted}
                />
                <TouchableOpacity
                    style={[styles.vegToggle, vegOnly && styles.vegToggleActive]}
                    onPress={() => setVegOnly((v) => !v)}
                >
                    <Text style={[styles.vegToggleText, vegOnly && styles.vegToggleTextActive]}>
                        ● Veg
                    </Text>
                </TouchableOpacity>
            </View>

            {/* Category Pills */}
            <FlatList
                horizontal
                data={[{ id: null as string | null, name: 'All' }, ...categories.map((c) => ({ id: c.id, name: c.name }))]}
                keyExtractor={(item) => item.id || 'all'}
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.catList}
                renderItem={({ item }) => (
                    <TouchableOpacity
                        style={[styles.catPill, selectedCatId === item.id && styles.catPillActive]}
                        onPress={() => setSelectedCatId(item.id)}
                    >
                        <Text style={[styles.catText, selectedCatId === item.id && styles.catTextActive]}>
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
                contentContainerStyle={{ paddingHorizontal: Spacing.lg, paddingBottom: 110 }}
                renderItem={({ item }) => {
                    const count = cart
                        .filter((c) => c.menuItemId === item.id)
                        .reduce((s, c) => s + c.quantity, 0);
                    return (
                        <View style={styles.cardWrapper}>
                            <MenuItemCard item={item} onPress={handleItemPress} cartCount={count} />
                        </View>
                    );
                }}
                ListEmptyComponent={<Text style={styles.empty}>No dishes available.</Text>}
            />

            {/* Floating Apple-style Cart Bar */}
            {cart.length > 0 && (
                <Animated.View
                    entering={SlideInDown.duration(250)}
                    exiting={SlideOutDown.duration(250)}
                    style={styles.cartBarWrapper}
                >
                    <TouchableOpacity style={styles.cartBar} onPress={handleProceed} activeOpacity={0.85}>
                        <View>
                            <Text style={styles.cartCount}>
                                {cart.reduce((s, c) => s + c.quantity, 0)} items selected
                            </Text>
                            <Text style={styles.cartTotal}>{inrFormat(cartTotal)}</Text>
                        </View>
                        <View style={styles.reviewPill}>
                            <Text style={styles.reviewText}>Review & KOT →</Text>
                        </View>
                    </TouchableOpacity>
                </Animated.View>
            )}

            {selectedItemForSheet && (
                <ItemBottomSheet
                    item={selectedItemForSheet}
                    visible={!!selectedItemForSheet}
                    onClose={() => setSelectedItemForSheet(null)}
                    onAdd={handleAddItem}
                />
            )}
        </SafeAreaView>
    );
}

const styles = StyleSheet.create({
    container: { flex: 1, backgroundColor: AppleColors.canvas },
    header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: Spacing.lg, paddingVertical: Spacing.md, gap: 12 },
    back: { fontSize: FontSize.md, color: Colors.saffronDark, fontWeight: '600', marginRight: Spacing.md },
    title: { fontSize: 19, fontWeight: '800', color: AppleColors.label, letterSpacing: -0.4 },
    subtitle: { fontSize: FontSize.xs, color: Colors.textMuted },
    billChip: { backgroundColor: Colors.maroon, borderRadius: Radius.full, paddingHorizontal: Spacing.md, paddingVertical: 6 },
    billChipText: { color: Colors.white, fontSize: FontSize.xs, fontWeight: '700' },
    searchRow: { flexDirection: 'row', paddingHorizontal: Spacing.lg, gap: Spacing.sm, marginBottom: Spacing.sm },
    searchInput: {
        flex: 1,
        backgroundColor: Colors.white,
        borderRadius: Radius.lg,
        paddingHorizontal: Spacing.lg,
        paddingVertical: 10,
        fontSize: FontSize.base,
        color: Colors.textPrimary,
        borderWidth: 1,
        borderColor: Colors.borderLight,
    },
    vegToggle: {
        backgroundColor: Colors.white,
        borderRadius: Radius.lg,
        paddingHorizontal: Spacing.md,
        justifyContent: 'center',
        borderWidth: 1,
        borderColor: Colors.borderLight,
    },
    vegToggleActive: { backgroundColor: Colors.vegGreen + '16', borderColor: Colors.vegGreen },
    vegToggleText: { fontSize: FontSize.xs, fontWeight: '700', color: Colors.textSecondary },
    vegToggleTextActive: { color: Colors.vegGreen },
    catList: { paddingHorizontal: Spacing.lg, paddingBottom: Spacing.md },
    catPill: { backgroundColor: Colors.white, borderRadius: Radius.full, paddingHorizontal: Spacing.lg, paddingVertical: 7, marginRight: Spacing.sm, borderWidth: 1, borderColor: Colors.borderLight },
    catPillActive: { backgroundColor: Colors.textPrimary, borderColor: Colors.textPrimary },
    catText: { fontSize: FontSize.xs, color: Colors.textSecondary, fontWeight: '600' },
    catTextActive: { color: Colors.white, fontWeight: '700' },
    row: { justifyContent: 'space-between' },
    cardWrapper: { width: '48.5%', marginBottom: Spacing.md },
    empty: { textAlign: 'center', color: Colors.textMuted, marginTop: 48, fontSize: FontSize.base },
    cartBarWrapper: { position: 'absolute', bottom: Spacing.lg, left: Spacing.lg, right: Spacing.lg },
    cartBar: {
        backgroundColor: Colors.textPrimary,
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
        paddingHorizontal: Spacing.xl,
        paddingVertical: Spacing.md,
        borderRadius: Radius.xxl,
        ...Shadows.float,
    },
    cartCount: { color: Colors.gray300, fontWeight: '600', fontSize: FontSize.xs },
    cartTotal: { color: Colors.white, fontWeight: '800', fontSize: FontSize.lg, fontVariant: ['tabular-nums'] },
    reviewPill: { backgroundColor: Colors.saffron, borderRadius: Radius.full, paddingHorizontal: Spacing.lg, paddingVertical: 8 },
    reviewText: { color: Colors.white, fontWeight: '700', fontSize: FontSize.xs },
});
