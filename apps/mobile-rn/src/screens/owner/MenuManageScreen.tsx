import React, { useEffect, useMemo, useState } from 'react';
import {
    View,
    Text,
    FlatList,
    StyleSheet,
    TouchableOpacity,
    Switch,
    Alert,
    Modal,
    TextInput,
    ScrollView,
} from 'react-native';
import { Colors, Spacing, FontSize, Radius, Shadows } from '../../constants/theme';
import { getMobileCurrencySymbol } from '../../utils/formatters';
import { useMenuStore } from '../../store/menuStore';
import { useBranchStore } from '../../store/branchStore';
import { MenuItem } from '../../types';
import { inrFormat } from '../../utils/formatters';
import ReactNativeHapticFeedback from 'react-native-haptic-feedback';

export default function MenuManageScreen() {
    const selectedBranchId = useBranchStore((s) => s.selectedBranchId);
    const {
        categories,
        items,
        isLoading,
        fetchMenu,
        toggleItemAvailability,
        addItem,
        updateItem,
        deleteItem,
        addCategory,
        deleteCategory,
    } = useMenuStore();

    const [selectedCatId, setSelectedCatId] = useState<string | null>(null);
    const [searchQuery, setSearchQuery] = useState('');
    const [showItemModal, setShowItemModal] = useState(false);
    const [editingItem, setEditingItem] = useState<MenuItem | null>(null);
    const [showAddCategory, setShowAddCategory] = useState(false);

    // Item form state
    const [itemName, setItemName] = useState('');
    const [itemHindi, setItemHindi] = useState('');
    const [itemPrice, setItemPrice] = useState('');
    const [itemIsVeg, setItemIsVeg] = useState(true);
    const [itemCatId, setItemCatId] = useState('');
    const [saving, setSaving] = useState(false);

    // Category form state
    const [catName, setCatName] = useState('');
    const [catStation, setCatStation] = useState('');

    useEffect(() => {
        fetchMenu();
    }, [selectedBranchId]);

    const filteredItems = useMemo(() => {
        const q = searchQuery.trim().toLowerCase();
        return items.filter((i) => {
            if (selectedCatId && i.categoryId !== selectedCatId) return false;
            if (q && !i.name.toLowerCase().includes(q) && !(i.hindiName || '').toLowerCase().includes(q)) {
                return false;
            }
            return true;
        });
    }, [items, selectedCatId, searchQuery]);

    const openAddItem = () => {
        setEditingItem(null);
        setItemName('');
        setItemHindi('');
        setItemPrice('');
        setItemIsVeg(true);
        setItemCatId(selectedCatId || categories[0]?.id || '');
        setShowItemModal(true);
    };

    const openEditItem = (item: MenuItem) => {
        setEditingItem(item);
        setItemName(item.name);
        setItemHindi(item.hindiName || '');
        setItemPrice(String(item.variants?.[0]?.priceINR ?? 0));
        setItemIsVeg(item.isVeg);
        setItemCatId(item.categoryId);
        setShowItemModal(true);
    };

    const handleToggle = async (item: MenuItem) => {
        try {
            await toggleItemAvailability(item.id, !item.isAvailable);
            ReactNativeHapticFeedback.trigger('impactLight');
        } catch (e: any) {
            Alert.alert('Error', e.message || 'Could not update availability');
        }
    };

    const handleSaveItem = async () => {
        const price = parseFloat(itemPrice);
        if (!itemName.trim() || !Number.isFinite(price) || price < 0 || !itemCatId) {
            Alert.alert('Required', 'Valid name, price, and category are required.');
            return;
        }
        setSaving(true);
        try {
            if (editingItem) {
                const updatedVariants =
                    editingItem.variants.length > 0
                        ? [{ ...editingItem.variants[0], priceINR: price }, ...editingItem.variants.slice(1)]
                        : [{ name: 'Regular', priceINR: price }];
                await updateItem(editingItem.id, {
                    name: itemName.trim(),
                    hindiName: itemHindi.trim() || undefined,
                    categoryId: itemCatId,
                    isVeg: itemIsVeg,
                    variants: updatedVariants,
                });
            } else {
                await addItem({
                    name: itemName.trim(),
                    hindiName: itemHindi.trim() || undefined,
                    categoryId: itemCatId,
                    isVeg: itemIsVeg,
                    variants: [{ name: 'Regular', priceINR: price }],
                    gstSlab: 5,
                    isAvailable: true,
                    allergenTags: [],
                });
            }
            ReactNativeHapticFeedback.trigger('notificationSuccess');
            setShowItemModal(false);
        } catch (e: any) {
            Alert.alert('Error', e.message || 'Could not save item');
        } finally {
            setSaving(false);
        }
    };

    const handleDeleteItem = (item: MenuItem) => {
        Alert.alert('Delete Item', `Delete "${item.name}"?`, [
            { text: 'Cancel', style: 'cancel' },
            {
                text: 'Delete',
                style: 'destructive',
                onPress: () => deleteItem(item.id).catch((e) => Alert.alert('Error', e.message)),
            },
        ]);
    };

    const handleAddCategory = async () => {
        if (!catName.trim()) {
            Alert.alert('Required', 'Category name is required.');
            return;
        }
        setSaving(true);
        try {
            await addCategory(catName.trim(), catStation.trim() || undefined);
            ReactNativeHapticFeedback.trigger('notificationSuccess');
            setShowAddCategory(false);
            setCatName('');
            setCatStation('');
        } catch (e: any) {
            Alert.alert('Error', e.message || 'Could not add category');
        } finally {
            setSaving(false);
        }
    };

    const handleDeleteCategory = (catId: string, catNameStr: string) => {
        Alert.alert('Delete Category', `Delete "${catNameStr}"?`, [
            { text: 'Cancel', style: 'cancel' },
            {
                text: 'Delete',
                style: 'destructive',
                onPress: () => deleteCategory(catId).catch((e) => Alert.alert('Error', e.message)),
            },
        ]);
    };

    const renderItem = ({ item }: { item: MenuItem }) => {
        const prices = item.variants?.length ? item.variants.map((v) => v.priceINR) : [0];
        const minPrice = Math.min(...prices);
        return (
            <TouchableOpacity
                style={[styles.itemCard, !item.isAvailable && styles.itemUnavailable]}
                onPress={() => openEditItem(item)}
                activeOpacity={0.75}
            >
                <View style={styles.itemLeft}>
                    <View style={[styles.vegDot, { borderColor: item.isVeg ? Colors.vegGreen : Colors.nonVegRed }]}>
                        <View style={[styles.vegInner, { backgroundColor: item.isVeg ? Colors.vegGreen : Colors.nonVegRed }]} />
                    </View>
                    <View style={styles.itemInfo}>
                        <Text style={styles.itemName} numberOfLines={1}>{item.name}</Text>
                        {item.hindiName ? <Text style={styles.itemHindi}>{item.hindiName}</Text> : null}
                        <Text style={styles.itemPrice}>{inrFormat(minPrice)}</Text>
                    </View>
                </View>
                <View style={styles.itemRight}>
                    <Switch
                        value={item.isAvailable}
                        onValueChange={() => handleToggle(item)}
                        trackColor={{ false: Colors.gray300, true: Colors.saffron + '60' }}
                        thumbColor={item.isAvailable ? Colors.saffron : Colors.white}
                    />
                    <TouchableOpacity onPress={() => handleDeleteItem(item)} style={styles.deleteBtn}>
                        <Text style={styles.deleteText}>🗑</Text>
                    </TouchableOpacity>
                </View>
            </TouchableOpacity>
        );
    };

    return (
        <View style={styles.container}>
            <View style={styles.header}>
                <TextInput
                    style={[styles.searchInput, { flex: 1, marginRight: Spacing.sm }]}
                    value={searchQuery}
                    onChangeText={setSearchQuery}
                    placeholder="Search dishes..."
                    placeholderTextColor={Colors.textMuted}
                />
                <View style={styles.headerActions}>
                    <TouchableOpacity style={styles.addCatBtn} onPress={() => setShowAddCategory(true)}>
                        <Text style={styles.addCatBtnText}>+ Cat</Text>
                    </TouchableOpacity>
                    <TouchableOpacity style={styles.addItemBtn} onPress={openAddItem}>
                        <Text style={styles.addItemBtnText}>+ Dish</Text>
                    </TouchableOpacity>
                </View>
            </View>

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
                        onLongPress={() => item.id && handleDeleteCategory(item.id, item.name)}
                    >
                        <Text style={[styles.catText, selectedCatId === item.id && styles.catTextActive]}>{item.name}</Text>
                    </TouchableOpacity>
                )}
            />

            <FlatList
                data={filteredItems}
                keyExtractor={(item) => item.id}
                removeClippedSubviews
                initialNumToRender={12}
                maxToRenderPerBatch={10}
                windowSize={7}
                contentContainerStyle={{ paddingHorizontal: Spacing.lg, paddingBottom: Spacing.xxxl }}
                refreshing={isLoading}
                onRefresh={fetchMenu}
                renderItem={renderItem}
                ListEmptyComponent={<Text style={styles.empty}>No dishes match your filter.</Text>}
            />

            {/* Add / Edit Item Modal */}
            <Modal visible={showItemModal} animationType="slide" transparent onRequestClose={() => setShowItemModal(false)}>
                <View style={styles.modalOverlay}>
                    <View style={styles.modalContent}>
                        <Text style={styles.modalTitle}>{editingItem ? 'Edit Dish' : 'Add Dish'}</Text>
                        <ScrollView>
                            <Text style={styles.fieldLabel}>Item Name *</Text>
                            <TextInput style={styles.fieldInput} value={itemName} onChangeText={setItemName} placeholder="e.g. Paneer Butter Masala" placeholderTextColor={Colors.textMuted} />

                            <Text style={styles.fieldLabel}>Hindi Name</Text>
                            <TextInput style={styles.fieldInput} value={itemHindi} onChangeText={setItemHindi} placeholder="e.g. पनीर बटर मसाला" placeholderTextColor={Colors.textMuted} />

                            <Text style={styles.fieldLabel}>Price ({getMobileCurrencySymbol().trim()}) *</Text>
                            <TextInput style={styles.fieldInput} value={itemPrice} onChangeText={setItemPrice} placeholder="250" placeholderTextColor={Colors.textMuted} keyboardType="decimal-pad" />

                            <Text style={styles.fieldLabel}>Category *</Text>
                            <View style={styles.catSelectRow}>
                                {categories.map((c) => (
                                    <TouchableOpacity
                                        key={c.id}
                                        style={[styles.catSelectPill, itemCatId === c.id && styles.catSelectActive]}
                                        onPress={() => setItemCatId(c.id)}
                                    >
                                        <Text style={[styles.catSelectText, itemCatId === c.id && { color: Colors.white }]}>{c.name}</Text>
                                    </TouchableOpacity>
                                ))}
                            </View>

                            <View style={styles.vegRow}>
                                <Text style={styles.fieldLabel}>Dietary Type</Text>
                                <View style={styles.vegToggle}>
                                    <TouchableOpacity style={[styles.vegOption, itemIsVeg && styles.vegOptionActive]} onPress={() => setItemIsVeg(true)}>
                                        <Text style={{ color: itemIsVeg ? Colors.white : Colors.vegGreen, fontWeight: '700' }}>● Veg</Text>
                                    </TouchableOpacity>
                                    <TouchableOpacity style={[styles.vegOption, !itemIsVeg && styles.nonVegOptionActive]} onPress={() => setItemIsVeg(false)}>
                                        <Text style={{ color: !itemIsVeg ? Colors.white : Colors.nonVegRed, fontWeight: '700' }}>● Non-Veg</Text>
                                    </TouchableOpacity>
                                </View>
                            </View>
                        </ScrollView>

                        <View style={styles.modalActions}>
                            <TouchableOpacity style={styles.cancelBtn} onPress={() => setShowItemModal(false)}>
                                <Text style={styles.cancelBtnText}>Cancel</Text>
                            </TouchableOpacity>
                            <TouchableOpacity style={[styles.saveBtn, saving && { opacity: 0.6 }]} onPress={handleSaveItem} disabled={saving}>
                                <Text style={styles.saveBtnText}>{saving ? 'Saving...' : editingItem ? 'Update' : 'Add Dish'}</Text>
                            </TouchableOpacity>
                        </View>
                    </View>
                </View>
            </Modal>

            {/* Add Category Modal */}
            <Modal visible={showAddCategory} animationType="slide" transparent onRequestClose={() => setShowAddCategory(false)}>
                <View style={styles.modalOverlay}>
                    <View style={styles.modalContent}>
                        <Text style={styles.modalTitle}>Add Category</Text>
                        <Text style={styles.fieldLabel}>Category Name *</Text>
                        <TextInput style={styles.fieldInput} value={catName} onChangeText={setCatName} placeholder="e.g. Main Course" placeholderTextColor={Colors.textMuted} />
                        <Text style={styles.fieldLabel}>Kitchen Station</Text>
                        <TextInput style={styles.fieldInput} value={catStation} onChangeText={setCatStation} placeholder="e.g. Tandoor, Wok" placeholderTextColor={Colors.textMuted} />
                        <View style={styles.modalActions}>
                            <TouchableOpacity style={styles.cancelBtn} onPress={() => setShowAddCategory(false)}>
                                <Text style={styles.cancelBtnText}>Cancel</Text>
                            </TouchableOpacity>
                            <TouchableOpacity style={[styles.saveBtn, saving && { opacity: 0.6 }]} onPress={handleAddCategory} disabled={saving}>
                                <Text style={styles.saveBtnText}>{saving ? 'Adding...' : 'Add Category'}</Text>
                            </TouchableOpacity>
                        </View>
                    </View>
                </View>
            </Modal>
        </View>
    );
}

const styles = StyleSheet.create({
    container: { flex: 1, backgroundColor: Colors.cream },
    header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: Spacing.lg, paddingTop: Spacing.md },
    eyebrow: { fontSize: 10, fontWeight: '700', color: Colors.saffronDark, letterSpacing: 1 },
    title: { fontSize: FontSize.xxl, fontWeight: '800', color: Colors.textPrimary, letterSpacing: -0.6 },
    headerActions: { flexDirection: 'row', gap: Spacing.xs },
    addCatBtn: { backgroundColor: Colors.white, borderRadius: Radius.full, paddingHorizontal: Spacing.md, paddingVertical: 8, borderWidth: 1, borderColor: Colors.borderLight },
    addCatBtnText: { color: Colors.textPrimary, fontWeight: '600', fontSize: FontSize.xs },
    addItemBtn: { backgroundColor: Colors.saffron, borderRadius: Radius.full, paddingHorizontal: Spacing.lg, paddingVertical: 8, ...Shadows.sm },
    addItemBtnText: { color: Colors.white, fontWeight: '700', fontSize: FontSize.xs },
    searchWrap: { paddingHorizontal: Spacing.lg, marginTop: Spacing.md },
    searchInput: {
        backgroundColor: Colors.white,
        borderRadius: Radius.lg,
        paddingHorizontal: Spacing.lg,
        paddingVertical: 10,
        fontSize: FontSize.base,
        color: Colors.textPrimary,
        borderWidth: 1,
        borderColor: Colors.borderLight,
    },
    catList: { paddingHorizontal: Spacing.lg, paddingVertical: Spacing.md },
    catPill: { backgroundColor: Colors.white, borderRadius: Radius.full, paddingHorizontal: Spacing.lg, paddingVertical: 7, marginRight: Spacing.sm, borderWidth: 1, borderColor: Colors.borderLight },
    catPillActive: { backgroundColor: Colors.textPrimary, borderColor: Colors.textPrimary },
    catText: { fontSize: FontSize.xs, color: Colors.textSecondary, fontWeight: '600' },
    catTextActive: { color: Colors.white, fontWeight: '700' },
    itemCard: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
        backgroundColor: Colors.white,
        borderRadius: Radius.xl,
        padding: Spacing.lg,
        marginBottom: Spacing.sm,
        borderWidth: 1,
        borderColor: Colors.borderLight,
        ...Shadows.card,
    },
    itemUnavailable: { opacity: 0.55 },
    itemLeft: { flexDirection: 'row', alignItems: 'center', flex: 1 },
    vegDot: { width: 16, height: 16, borderRadius: 4, borderWidth: 1.5, justifyContent: 'center', alignItems: 'center', marginRight: Spacing.md },
    vegInner: { width: 7, height: 7, borderRadius: 3.5 },
    itemInfo: { flex: 1, paddingRight: Spacing.sm },
    itemName: { fontSize: FontSize.base, fontWeight: '700', color: Colors.textPrimary },
    itemHindi: { fontSize: FontSize.xs, color: Colors.textMuted, marginTop: 1 },
    itemPrice: { fontSize: FontSize.sm, fontWeight: '800', color: Colors.maroon, marginTop: 2, fontVariant: ['tabular-nums'] },
    itemRight: { flexDirection: 'row', alignItems: 'center' },
    deleteBtn: { marginLeft: Spacing.sm, padding: Spacing.xs },
    deleteText: { fontSize: 16 },
    empty: { textAlign: 'center', color: Colors.textMuted, marginTop: 48, fontSize: FontSize.base },
    modalOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.38)', justifyContent: 'center', padding: Spacing.xxl },
    modalContent: { backgroundColor: Colors.white, borderRadius: Radius.xxl, padding: Spacing.xxl, maxHeight: '82%', ...Shadows.float },
    modalTitle: { fontSize: FontSize.lg, fontWeight: '800', color: Colors.textPrimary, marginBottom: Spacing.md },
    fieldLabel: { fontSize: FontSize.xs, fontWeight: '700', color: Colors.textSecondary, textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: Spacing.xs, marginTop: Spacing.md },
    fieldInput: { backgroundColor: Colors.cream, borderRadius: Radius.lg, paddingHorizontal: Spacing.lg, paddingVertical: Spacing.md, fontSize: FontSize.base, color: Colors.textPrimary, borderWidth: 1, borderColor: Colors.borderLight },
    catSelectRow: { flexDirection: 'row', flexWrap: 'wrap' },
    catSelectPill: { borderWidth: 1, borderColor: Colors.borderLight, backgroundColor: Colors.cream, borderRadius: Radius.full, paddingHorizontal: Spacing.md, paddingVertical: 6, marginRight: Spacing.sm, marginBottom: Spacing.xs },
    catSelectActive: { backgroundColor: Colors.saffron, borderColor: Colors.saffron },
    catSelectText: { fontSize: FontSize.xs, color: Colors.textSecondary, fontWeight: '600' },
    vegRow: { marginTop: Spacing.sm },
    vegToggle: { flexDirection: 'row', gap: Spacing.sm, marginTop: Spacing.xs },
    vegOption: { flex: 1, alignItems: 'center', paddingVertical: Spacing.sm, borderWidth: 1, borderColor: Colors.borderLight, borderRadius: Radius.lg },
    vegOptionActive: { backgroundColor: Colors.vegGreen, borderColor: Colors.vegGreen },
    nonVegOptionActive: { backgroundColor: Colors.nonVegRed, borderColor: Colors.nonVegRed },
    modalActions: { flexDirection: 'row', gap: Spacing.sm, marginTop: Spacing.xl },
    cancelBtn: { flex: 1, borderWidth: 1, borderColor: Colors.borderMedium, borderRadius: Radius.lg, paddingVertical: Spacing.md, alignItems: 'center' },
    cancelBtnText: { color: Colors.textSecondary, fontWeight: '600', fontSize: FontSize.base },
    saveBtn: { flex: 1, backgroundColor: Colors.saffron, borderRadius: Radius.lg, paddingVertical: Spacing.md, alignItems: 'center' },
    saveBtnText: { color: Colors.white, fontWeight: '700', fontSize: FontSize.base },
});
