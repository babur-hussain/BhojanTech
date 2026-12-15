import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
    ActivityIndicator,
    Alert,
    FlatList,
    KeyboardAvoidingView,
    Modal,
    Platform,
    RefreshControl,
    StyleSheet,
    Text,
    TextInput,
    TouchableOpacity,
    View,
} from 'react-native';
import ReactNativeHapticFeedback from 'react-native-haptic-feedback';
import { Endpoints } from '../../constants/api';
import { Colors, FontSize, Radius, Shadows, Spacing } from '../../constants/theme';
import { api } from '../../services/api';
import { useBranchStore } from '../../store/branchStore';
import { inrFormat } from '../../utils/formatters';

interface RetailItem {
    _id: string;
    name: string;
    category?: string;
    priceINR: number;
    stock: number;
    lowStockAlert?: number;
    unit?: string;
    gstSlab?: number;
    barcode?: string;
    isActive?: boolean;
}

export default function RetailItemsScreen() {
    const selectedBranchId = useBranchStore((s) => s.selectedBranchId);
    const [items, setItems] = useState<RetailItem[]>([]);
    const [search, setSearch] = useState('');
    const [loading, setLoading] = useState(true);
    const [refreshing, setRefreshing] = useState(false);

    // Create/Edit Modal
    const [modalOpen, setModalOpen] = useState(false);
    const [editing, setEditing] = useState<RetailItem | null>(null);
    const [name, setName] = useState('');
    const [category, setCategory] = useState('Beverages');
    const [price, setPrice] = useState('');
    const [stock, setStock] = useState('');
    const [unit, setUnit] = useState('pcs');
    const [barcode, setBarcode] = useState('');
    const [saving, setSaving] = useState(false);

    const fetchItems = useCallback(async () => {
        try {
            const res = await api<RetailItem[]>(Endpoints.RETAIL_ITEMS);
            setItems(Array.isArray(res) ? res.filter((r) => r.isActive !== false) : []);
        } catch {
            // Keep existing items
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        fetchItems();
    }, [selectedBranchId, fetchItems]);

    const onRefresh = async () => {
        setRefreshing(true);
        await fetchItems();
        setRefreshing(false);
    };

    const filtered = useMemo(() => {
        const q = search.trim().toLowerCase();
        if (!q) return items;
        return items.filter(
            (i) =>
                i.name.toLowerCase().includes(q) ||
                (i.category || '').toLowerCase().includes(q) ||
                (i.barcode || '').toLowerCase().includes(q),
        );
    }, [items, search]);

    const openCreate = () => {
        setEditing(null);
        setName('');
        setCategory('Beverages');
        setPrice('');
        setStock('10');
        setUnit('pcs');
        setBarcode('');
        setModalOpen(true);
    };

    const openEdit = (item: RetailItem) => {
        setEditing(item);
        setName(item.name);
        setCategory(item.category || 'General');
        setPrice(String(item.priceINR ?? 0));
        setStock(String(item.stock ?? 0));
        setUnit(item.unit || 'pcs');
        setBarcode(item.barcode || '');
        setModalOpen(true);
    };

    const handleSave = async () => {
        const priceNum = Number(price);
        if (!name.trim() || !Number.isFinite(priceNum) || priceNum <= 0) {
            Alert.alert('Invalid Input', 'Item name and positive selling price are required.');
            return;
        }
        setSaving(true);
        try {
            if (editing) {
                await api(Endpoints.RETAIL_ITEM_BY_ID(editing._id), {
                    method: 'PATCH',
                    body: {
                        name: name.trim(),
                        category: category.trim() || 'General',
                        priceINR: priceNum,
                        stock: Number(stock) || 0,
                        unit: unit.trim() || 'pcs',
                        barcode: barcode.trim() || undefined,
                    },
                });
            } else {
                await api(Endpoints.RETAIL_ITEMS, {
                    method: 'POST',
                    body: {
                        name: name.trim(),
                        category: category.trim() || 'General',
                        priceINR: priceNum,
                        stock: Number(stock) || 0,
                        unit: unit.trim() || 'pcs',
                        barcode: barcode.trim() || undefined,
                    },
                });
            }
            ReactNativeHapticFeedback.trigger('notificationSuccess');
            setModalOpen(false);
            fetchItems();
        } catch (err: any) {
            Alert.alert('Save Failed', err?.message || 'Could not save retail item');
        } finally {
            setSaving(false);
        }
    };

    const adjustStock = async (item: RetailItem, delta: number) => {
        try {
            await api(Endpoints.RETAIL_ITEM_STOCK(item._id), {
                method: 'POST',
                body: {
                    delta,
                    action: delta > 0 ? 'MANUAL_ADD' : 'MANUAL_REMOVE',
                    note: 'Quick adjustment from mobile',
                },
            });
            ReactNativeHapticFeedback.trigger('impactLight');
            fetchItems();
        } catch (err: any) {
            Alert.alert('Stock Update Failed', err?.message || 'Could not adjust stock');
        }
    };

    return (
        <View style={styles.container}>
            <View style={styles.topPanel}>
                <TextInput
                    style={styles.searchInput}
                    placeholder="Search retail items, SKU, barcode..."
                    placeholderTextColor={Colors.textMuted}
                    value={search}
                    onChangeText={setSearch}
                />
                <TouchableOpacity style={styles.addBtn} onPress={openCreate}>
                    <Text style={styles.addBtnText}>+ Add Item</Text>
                </TouchableOpacity>
            </View>

            <FlatList
                data={filtered}
                keyExtractor={(item) => item._id}
                contentContainerStyle={styles.list}
                refreshControl={
                    <RefreshControl
                        refreshing={refreshing || loading}
                        onRefresh={onRefresh}
                        tintColor={Colors.saffron}
                    />
                }
                ListEmptyComponent={
                    !loading ? (
                        <View style={styles.emptyBox}>
                            <Text style={styles.emptyEmoji}>🛍️</Text>
                            <Text style={styles.emptyTitle}>No retail products yet</Text>
                        </View>
                    ) : null
                }
                renderItem={({ item }) => {
                    const isLow = (item.stock ?? 0) <= (item.lowStockAlert ?? 5);
                    return (
                        <TouchableOpacity
                            style={styles.card}
                            activeOpacity={0.8}
                            onPress={() => openEdit(item)}
                        >
                            <View style={styles.cardLeft}>
                                <Text style={styles.name}>{item.name}</Text>
                                <Text style={styles.meta}>
                                    {item.category || 'General'} ·{' '}
                                    {inrFormat(Number(item.priceINR) || 0)}
                                    {item.barcode ? ` · #${item.barcode}` : ''}
                                </Text>
                                <View
                                    style={[
                                        styles.stockBadge,
                                        {
                                            backgroundColor: isLow
                                                ? Colors.error + '14'
                                                : Colors.success + '14',
                                        },
                                    ]}
                                >
                                    <Text
                                        style={[
                                            styles.stockText,
                                            { color: isLow ? Colors.error : Colors.success },
                                        ]}
                                    >
                                        {item.stock} {item.unit || 'pcs'} in stock
                                    </Text>
                                </View>
                            </View>

                            <View style={styles.stockControls}>
                                <TouchableOpacity
                                    style={styles.qtyBtn}
                                    onPress={() => adjustStock(item, -1)}
                                >
                                    <Text style={styles.qtyBtnText}>−1</Text>
                                </TouchableOpacity>
                                <TouchableOpacity
                                    style={[styles.qtyBtn, styles.qtyBtnPlus]}
                                    onPress={() => adjustStock(item, 5)}
                                >
                                    <Text style={[styles.qtyBtnText, { color: Colors.white }]}>
                                        +5
                                    </Text>
                                </TouchableOpacity>
                            </View>
                        </TouchableOpacity>
                    );
                }}
            />

            <Modal
                visible={modalOpen}
                transparent
                animationType="slide"
                onRequestClose={() => setModalOpen(false)}
            >
                <KeyboardAvoidingView
                    style={styles.modalOverlay}
                    behavior={Platform.OS === 'ios' ? 'padding' : undefined}
                >
                    <TouchableOpacity
                        style={styles.modalBackdrop}
                        activeOpacity={1}
                        onPress={() => setModalOpen(false)}
                    />
                    <View style={styles.sheet}>
                        <View style={styles.handle} />
                        <Text style={styles.sheetTitle}>
                            {editing ? 'Edit Retail Item' : 'New Retail Product'}
                        </Text>

                        <TextInput
                            style={styles.input}
                            placeholder="Product Name *"
                            placeholderTextColor={Colors.textMuted}
                            value={name}
                            onChangeText={setName}
                        />
                        <TextInput
                            style={styles.input}
                            placeholder="Category (e.g., Beverages, Snacks)"
                            placeholderTextColor={Colors.textMuted}
                            value={category}
                            onChangeText={setCategory}
                        />
                        <View style={styles.rowInputs}>
                            <TextInput
                                style={[styles.input, { flex: 1 }]}
                                placeholder="Price INR *"
                                placeholderTextColor={Colors.textMuted}
                                keyboardType="decimal-pad"
                                value={price}
                                onChangeText={setPrice}
                            />
                            <TextInput
                                style={[styles.input, { flex: 1 }]}
                                placeholder="Stock Qty"
                                placeholderTextColor={Colors.textMuted}
                                keyboardType="number-pad"
                                value={stock}
                                onChangeText={setStock}
                            />
                            <TextInput
                                style={[styles.input, { width: 72 }]}
                                placeholder="Unit"
                                placeholderTextColor={Colors.textMuted}
                                value={unit}
                                onChangeText={setUnit}
                            />
                        </View>
                        <TextInput
                            style={styles.input}
                            placeholder="Barcode (Optional)"
                            placeholderTextColor={Colors.textMuted}
                            value={barcode}
                            onChangeText={setBarcode}
                        />

                        <TouchableOpacity
                            style={styles.saveBtn}
                            onPress={handleSave}
                            disabled={saving}
                        >
                            {saving ? (
                                <ActivityIndicator color={Colors.white} />
                            ) : (
                                <Text style={styles.saveBtnText}>
                                    {editing ? 'Save Changes' : 'Create Product'}
                                </Text>
                            )}
                        </TouchableOpacity>
                    </View>
                </KeyboardAvoidingView>
            </Modal>
        </View>
    );
}

const styles = StyleSheet.create({
    container: { flex: 1, backgroundColor: Colors.cream },
    topPanel: {
        backgroundColor: Colors.white,
        padding: Spacing.lg,
        borderBottomWidth: StyleSheet.hairlineWidth,
        borderBottomColor: Colors.borderLight,
        flexDirection: 'row',
        gap: Spacing.sm,
        alignItems: 'center',
    },
    searchInput: {
        flex: 1,
        backgroundColor: Colors.gray100,
        borderRadius: Radius.lg,
        paddingHorizontal: Spacing.md,
        paddingVertical: 10,
        fontSize: FontSize.sm,
        color: Colors.textPrimary,
    },
    addBtn: {
        backgroundColor: Colors.saffron,
        paddingHorizontal: 14,
        paddingVertical: 10,
        borderRadius: Radius.lg,
    },
    addBtnText: { color: Colors.white, fontWeight: '700', fontSize: FontSize.xs },
    list: { padding: Spacing.lg, gap: Spacing.sm },
    card: {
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
    cardLeft: { flex: 1, marginRight: Spacing.md },
    name: { fontSize: FontSize.base, fontWeight: '700', color: Colors.textPrimary },
    meta: { fontSize: FontSize.xs, color: Colors.textSecondary, marginTop: 3 },
    stockBadge: {
        alignSelf: 'flex-start',
        marginTop: 6,
        paddingHorizontal: 8,
        paddingVertical: 3,
        borderRadius: Radius.full,
    },
    stockText: { fontSize: 11, fontWeight: '700', fontVariant: ['tabular-nums'] },
    stockControls: { flexDirection: 'row', gap: 6 },
    qtyBtn: {
        backgroundColor: Colors.gray100,
        paddingHorizontal: 12,
        paddingVertical: 8,
        borderRadius: Radius.lg,
    },
    qtyBtnPlus: { backgroundColor: Colors.maroon },
    qtyBtnText: { fontSize: FontSize.xs, fontWeight: '800', color: Colors.textPrimary },
    emptyBox: { alignItems: 'center', paddingVertical: 80 },
    emptyEmoji: { fontSize: 42, marginBottom: Spacing.sm },
    emptyTitle: { fontSize: FontSize.base, fontWeight: '700', color: Colors.textSecondary },
    modalOverlay: { flex: 1, justifyContent: 'flex-end' },
    modalBackdrop: { ...StyleSheet.absoluteFillObject, backgroundColor: Colors.overlay },
    sheet: {
        backgroundColor: Colors.white,
        borderTopLeftRadius: Radius.xxl,
        borderTopRightRadius: Radius.xxl,
        padding: Spacing.xl,
        paddingTop: Spacing.sm,
        paddingBottom: Spacing.xxxl,
        gap: Spacing.sm,
        ...Shadows.float,
    },
    handle: {
        width: 38,
        height: 4,
        borderRadius: 2,
        backgroundColor: Colors.gray300,
        alignSelf: 'center',
        marginBottom: Spacing.sm,
    },
    sheetTitle: { fontSize: FontSize.xl, fontWeight: '800', color: Colors.textPrimary },
    input: {
        backgroundColor: Colors.gray100,
        borderRadius: Radius.lg,
        paddingHorizontal: Spacing.md,
        paddingVertical: 12,
        fontSize: FontSize.sm,
        color: Colors.textPrimary,
    },
    rowInputs: { flexDirection: 'row', gap: Spacing.sm },
    saveBtn: {
        backgroundColor: Colors.saffron,
        borderRadius: Radius.lg,
        paddingVertical: Spacing.lg,
        alignItems: 'center',
        marginTop: Spacing.sm,
    },
    saveBtnText: { color: Colors.white, fontWeight: '800', fontSize: FontSize.base },
});
