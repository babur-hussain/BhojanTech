import React, { useCallback, useEffect, useState } from 'react';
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
import { getMobileCurrencySymbol, inrFormat } from '../../utils/formatters';

interface InventoryItem {
    _id: string;
    name: string;
    category: string;
    unit: string;
    currentQty: number;
    minThreshold: number;
    costPerUnit: number;
    supplierName?: string;
    status?: 'HEALTHY' | 'LOW' | 'CRITICAL';
}

interface Supplier {
    _id: string;
    name: string;
    contactName?: string;
    phone?: string;
    email?: string;
}

type InvTab = 'ITEMS' | 'LOW_STOCK' | 'SUPPLIERS';

export default function InventoryScreen() {
    const selectedBranchId = useBranchStore((s) => s.selectedBranchId);
    const [tab, setTab] = useState<InvTab>('ITEMS');
    const [items, setItems] = useState<InventoryItem[]>([]);
    const [suppliers, setSuppliers] = useState<Supplier[]>([]);
    const [loading, setLoading] = useState(true);
    const [refreshing, setRefreshing] = useState(false);

    // Add Item modal
    const [showNewModal, setShowNewModal] = useState(false);
    const [itemName, setItemName] = useState('');
    const [itemCategory, setItemCategory] = useState('Raw Material');
    const [itemUnit, setItemUnit] = useState('kg');
    const [itemQty, setItemQty] = useState('10');
    const [itemThreshold, setItemThreshold] = useState('5');
    const [itemCost, setItemCost] = useState('100');

    // Stock / Wastage Modal
    const [stockTarget, setStockTarget] = useState<InventoryItem | null>(null);
    const [stockMode, setStockMode] = useState<'ADD' | 'WASTAGE'>('ADD');
    const [deltaQty, setDeltaQty] = useState('');
    const [reason, setReason] = useState('');
    const [saving, setSaving] = useState(false);

    const fetchData = useCallback(async () => {
        try {
            const [itemRes, supRes] = await Promise.all([
                api<InventoryItem[]>(Endpoints.INVENTORY_ITEMS),
                api<Supplier[]>(Endpoints.INVENTORY_SUPPLIERS),
            ]);
            setItems(Array.isArray(itemRes) ? itemRes : []);
            setSuppliers(Array.isArray(supRes) ? supRes : []);
        } catch {
            // Keep existing state
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        fetchData();
    }, [selectedBranchId, fetchData]);

    const onRefresh = async () => {
        setRefreshing(true);
        await fetchData();
        setRefreshing(false);
    };

    const handleCreateItem = async () => {
        if (!itemName.trim()) {
            Alert.alert('Required', 'Item name is required.');
            return;
        }
        setSaving(true);
        try {
            await api(Endpoints.INVENTORY_ITEMS, {
                method: 'POST',
                body: {
                    name: itemName.trim(),
                    category: itemCategory.trim() || 'Raw Material',
                    unit: itemUnit.trim() || 'kg',
                    currentQty: Number(itemQty) || 0,
                    minThreshold: Number(itemThreshold) || 5,
                    costPerUnit: Number(itemCost) || 0,
                },
            });
            ReactNativeHapticFeedback.trigger('notificationSuccess');
            setShowNewModal(false);
            setItemName('');
            fetchData();
        } catch (err: any) {
            Alert.alert('Create Failed', err?.message || 'Could not create inventory item');
        } finally {
            setSaving(false);
        }
    };

    const handleAdjust = async () => {
        if (!stockTarget) return;
        const qty = Number(deltaQty);
        if (!Number.isFinite(qty) || qty <= 0) {
            Alert.alert('Invalid Quantity', 'Enter a positive quantity.');
            return;
        }
        setSaving(true);
        try {
            if (stockMode === 'ADD') {
                await api(Endpoints.INVENTORY_ADD_STOCK, {
                    method: 'POST',
                    body: {
                        inventoryItemId: stockTarget._id,
                        quantityAdded: qty,
                        costPerUnit: stockTarget.costPerUnit,
                    },
                });
            } else {
                await api(Endpoints.INVENTORY_WASTAGE, {
                    method: 'POST',
                    body: {
                        inventoryItemId: stockTarget._id,
                        quantity: qty,
                        reason: reason.trim() || 'Spoilage / Kitchen Wastage',
                    },
                });
            }
            ReactNativeHapticFeedback.trigger('notificationSuccess');
            setStockTarget(null);
            setDeltaQty('');
            setReason('');
            fetchData();
        } catch (err: any) {
            Alert.alert('Failed', err?.message || 'Could not update inventory stock');
        } finally {
            setSaving(false);
        }
    };

    const lowItems = items.filter((i) => i.status === 'LOW' || i.status === 'CRITICAL');
    const displayItems = tab === 'LOW_STOCK' ? lowItems : items;

    const badgeColor = (status?: string) => {
        if (status === 'CRITICAL') return Colors.error;
        if (status === 'LOW') return Colors.warning;
        return Colors.success;
    };

    return (
        <View style={styles.container}>
            <View style={styles.topPanel}>
                <View style={styles.segment}>
                    {(
                        [
                            { k: 'ITEMS', label: `All (${items.length})` },
                            { k: 'LOW_STOCK', label: `Low (${lowItems.length})` },
                            { k: 'SUPPLIERS', label: `Suppliers (${suppliers.length})` },
                        ] as { k: InvTab; label: string }[]
                    ).map((t) => (
                        <TouchableOpacity
                            key={t.k}
                            style={[styles.segmentBtn, tab === t.k && styles.segmentBtnActive]}
                            onPress={() => setTab(t.k)}
                        >
                            <Text
                                style={[
                                    styles.segmentText,
                                    tab === t.k && styles.segmentTextActive,
                                ]}
                            >
                                {t.label}
                            </Text>
                        </TouchableOpacity>
                    ))}
                </View>

                {tab !== 'SUPPLIERS' && (
                    <TouchableOpacity style={styles.newBtn} onPress={() => setShowNewModal(true)}>
                        <Text style={styles.newBtnText}>+ Add Raw Item</Text>
                    </TouchableOpacity>
                )}
            </View>

            {tab === 'SUPPLIERS' ? (
                <FlatList
                    data={suppliers}
                    keyExtractor={(s) => s._id}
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
                                <Text style={styles.emptyEmoji}>🚚</Text>
                                <Text style={styles.emptyTitle}>No suppliers added yet</Text>
                            </View>
                        ) : null
                    }
                    renderItem={({ item }) => (
                        <View style={styles.card}>
                            <Text style={styles.itemName}>{item.name}</Text>
                            <Text style={styles.meta}>
                                {item.contactName ? `${item.contactName} · ` : ''}
                                {item.phone || item.email || 'No contact info'}
                            </Text>
                        </View>
                    )}
                />
            ) : (
                <FlatList
                    data={displayItems}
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
                                <Text style={styles.emptyEmoji}>📦</Text>
                                <Text style={styles.emptyTitle}>
                                    {tab === 'LOW_STOCK'
                                        ? 'All inventory items are healthy'
                                        : 'No inventory items yet'}
                                </Text>
                            </View>
                        ) : null
                    }
                    renderItem={({ item }) => {
                        const color = badgeColor(item.status);
                        return (
                            <View style={styles.card}>
                                <View style={styles.cardTop}>
                                    <View style={{ flex: 1 }}>
                                        <Text style={styles.itemName}>{item.name}</Text>
                                        <Text style={styles.meta}>
                                            {item.category} · {inrFormat(item.costPerUnit)}/{item.unit}
                                        </Text>
                                    </View>
                                    <View style={[styles.badge, { backgroundColor: color + '18' }]}>
                                        <Text style={[styles.badgeText, { color }]}>
                                            {item.currentQty} {item.unit} · {item.status || 'HEALTHY'}
                                        </Text>
                                    </View>
                                </View>

                                <View style={styles.actionsRow}>
                                    <TouchableOpacity
                                        style={styles.stockInBtn}
                                        onPress={() => {
                                            setStockTarget(item);
                                            setStockMode('ADD');
                                            setDeltaQty('');
                                        }}
                                    >
                                        <Text style={styles.stockInText}>+ Purchase Stock</Text>
                                    </TouchableOpacity>
                                    <TouchableOpacity
                                        style={styles.wasteBtn}
                                        onPress={() => {
                                            setStockTarget(item);
                                            setStockMode('WASTAGE');
                                            setDeltaQty('');
                                        }}
                                    >
                                        <Text style={styles.wasteText}>− Log Wastage</Text>
                                    </TouchableOpacity>
                                </View>
                            </View>
                        );
                    }}
                />
            )}

            {/* New Inventory Item Modal */}
            <Modal
                visible={showNewModal}
                transparent
                animationType="slide"
                onRequestClose={() => setShowNewModal(false)}
            >
                <KeyboardAvoidingView
                    style={styles.modalOverlay}
                    behavior={Platform.OS === 'ios' ? 'padding' : undefined}
                >
                    <TouchableOpacity
                        style={styles.modalBackdrop}
                        activeOpacity={1}
                        onPress={() => setShowNewModal(false)}
                    />
                    <View style={styles.sheet}>
                        <View style={styles.handle} />
                        <Text style={styles.sheetTitle}>Add Inventory Item</Text>
                        <TextInput
                            style={styles.input}
                            placeholder="Ingredient Name (e.g., Basmati Rice) *"
                            placeholderTextColor={Colors.textMuted}
                            value={itemName}
                            onChangeText={setItemName}
                        />
                        <View style={styles.rowInputs}>
                            <TextInput
                                style={[styles.input, { flex: 1 }]}
                                placeholder="Category"
                                placeholderTextColor={Colors.textMuted}
                                value={itemCategory}
                                onChangeText={setItemCategory}
                            />
                            <TextInput
                                style={[styles.input, { width: 88 }]}
                                placeholder="Unit (kg)"
                                placeholderTextColor={Colors.textMuted}
                                value={itemUnit}
                                onChangeText={setItemUnit}
                            />
                        </View>
                        <View style={styles.rowInputs}>
                            <TextInput
                                style={[styles.input, { flex: 1 }]}
                                placeholder="Opening Qty"
                                placeholderTextColor={Colors.textMuted}
                                keyboardType="decimal-pad"
                                value={itemQty}
                                onChangeText={setItemQty}
                            />
                            <TextInput
                                style={[styles.input, { flex: 1 }]}
                                placeholder="Alert Threshold"
                                placeholderTextColor={Colors.textMuted}
                                keyboardType="decimal-pad"
                                value={itemThreshold}
                                onChangeText={setItemThreshold}
                            />
                            <TextInput
                                style={[styles.input, { flex: 1 }]}
                                placeholder={`Cost/Unit (${getMobileCurrencySymbol().trim()})`}
                                placeholderTextColor={Colors.textMuted}
                                keyboardType="decimal-pad"
                                value={itemCost}
                                onChangeText={setItemCost}
                            />
                        </View>
                        <TouchableOpacity
                            style={styles.saveBtn}
                            onPress={handleCreateItem}
                            disabled={saving}
                        >
                            {saving ? (
                                <ActivityIndicator color={Colors.white} />
                            ) : (
                                <Text style={styles.saveBtnText}>Save Inventory Item</Text>
                            )}
                        </TouchableOpacity>
                    </View>
                </KeyboardAvoidingView>
            </Modal>

            {/* Stock / Wastage Modal */}
            <Modal
                visible={!!stockTarget}
                transparent
                animationType="slide"
                onRequestClose={() => setStockTarget(null)}
            >
                <KeyboardAvoidingView
                    style={styles.modalOverlay}
                    behavior={Platform.OS === 'ios' ? 'padding' : undefined}
                >
                    <TouchableOpacity
                        style={styles.modalBackdrop}
                        activeOpacity={1}
                        onPress={() => setStockTarget(null)}
                    />
                    <View style={styles.sheet}>
                        <View style={styles.handle} />
                        <Text style={styles.sheetTitle}>
                            {stockMode === 'ADD' ? 'Purchase / Add Stock' : 'Log Wastage'} ·{' '}
                            {stockTarget?.name}
                        </Text>
                        <TextInput
                            style={styles.input}
                            placeholder={`Quantity (${stockTarget?.unit || 'units'}) *`}
                            placeholderTextColor={Colors.textMuted}
                            keyboardType="decimal-pad"
                            value={deltaQty}
                            onChangeText={setDeltaQty}
                        />
                        {stockMode === 'WASTAGE' && (
                            <TextInput
                                style={styles.input}
                                placeholder="Reason (Spoiled, Spilled, Expired...)"
                                placeholderTextColor={Colors.textMuted}
                                value={reason}
                                onChangeText={setReason}
                            />
                        )}
                        <TouchableOpacity
                            style={[
                                styles.saveBtn,
                                stockMode === 'WASTAGE' && { backgroundColor: Colors.error },
                            ]}
                            onPress={handleAdjust}
                            disabled={saving}
                        >
                            {saving ? (
                                <ActivityIndicator color={Colors.white} />
                            ) : (
                                <Text style={styles.saveBtnText}>
                                    {stockMode === 'ADD' ? 'Confirm Stock In' : 'Record Wastage'}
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
    segmentText: { fontSize: FontSize.xs, fontWeight: '600', color: Colors.textSecondary },
    segmentTextActive: { color: Colors.textPrimary, fontWeight: '700' },
    newBtn: {
        alignSelf: 'flex-end',
        backgroundColor: Colors.saffron,
        paddingHorizontal: 14,
        paddingVertical: 8,
        borderRadius: Radius.full,
    },
    newBtnText: { color: Colors.white, fontSize: FontSize.xs, fontWeight: '700' },
    list: { padding: Spacing.lg, gap: Spacing.sm },
    card: {
        backgroundColor: Colors.white,
        borderRadius: Radius.xl,
        padding: Spacing.lg,
        borderWidth: 1,
        borderColor: Colors.borderLight,
        ...Shadows.sm,
    },
    cardTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start' },
    itemName: { fontSize: FontSize.base, fontWeight: '800', color: Colors.textPrimary },
    meta: { fontSize: FontSize.xs, color: Colors.textSecondary, marginTop: 3 },
    badge: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: Radius.full },
    badgeText: { fontSize: 10, fontWeight: '800', fontVariant: ['tabular-nums'] },
    actionsRow: { flexDirection: 'row', gap: Spacing.sm, marginTop: Spacing.md },
    stockInBtn: {
        flex: 1,
        backgroundColor: Colors.success + '14',
        borderRadius: Radius.lg,
        paddingVertical: 8,
        alignItems: 'center',
    },
    stockInText: { color: Colors.success, fontSize: FontSize.xs, fontWeight: '700' },
    wasteBtn: {
        flex: 1,
        backgroundColor: Colors.error + '12',
        borderRadius: Radius.lg,
        paddingVertical: 8,
        alignItems: 'center',
    },
    wasteText: { color: Colors.error, fontSize: FontSize.xs, fontWeight: '700' },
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
    sheetTitle: { fontSize: FontSize.lg, fontWeight: '800', color: Colors.textPrimary },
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
