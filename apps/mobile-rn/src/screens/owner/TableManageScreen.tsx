import React, { useEffect, useState } from 'react';
import { View, Text, FlatList, TouchableOpacity, StyleSheet, Alert, TextInput, Modal } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useNavigation } from '@react-navigation/native';
import { Colors, Spacing, FontSize, Radius, Shadows } from '../../constants/theme';
import { AppleColors } from '../../constants/appleTheme';
import { BackCircleButton } from '../../components/BackCircleButton';
import { useTablesStore } from '../../store/tablesStore';
import { useBranchStore } from '../../store/branchStore';
import { Table } from '../../types';
import ReactNativeHapticFeedback from 'react-native-haptic-feedback';

const STATUS_CONFIG: Record<string, { dot: string; bg: string; pillBg: string; label: string }> = {
    AVAILABLE: { dot: Colors.tableAvailable, bg: Colors.white, pillBg: Colors.tableAvailable + '18', label: 'Open' },
    OCCUPIED: { dot: Colors.tableOccupied, bg: '#FFF7F6', pillBg: Colors.tableOccupied + '18', label: 'Active' },
    RESERVED: { dot: Colors.tableReserved, bg: '#FFFBEB', pillBg: Colors.tableReserved + '18', label: 'Reserved' },
    CLEANING: { dot: AppleColors.blueVibrant, bg: AppleColors.skyBg, pillBg: AppleColors.blueVibrant + '18', label: 'Cleaning' },
};

export default function TableManageScreen() {
    const navigation = useNavigation<any>();
    const canGoBack = navigation.canGoBack();
    const Wrapper: any = canGoBack ? SafeAreaView : View;
    const wrapperProps = canGoBack ? { edges: ['top'] as const } : {};
    const selectedBranchId = useBranchStore((s) => s.selectedBranchId);
    const { tables, isLoading, fetchTables, addTable, editTable, deleteTable, reserveTable, clearTable } = useTablesStore();
    const [showAddModal, setShowAddModal] = useState(false);
    const [editingTable, setEditingTable] = useState<Table | null>(null);
    const [formNumber, setFormNumber] = useState('');
    const [formCapacity, setFormCapacity] = useState('4');
    const [saving, setSaving] = useState(false);

    useEffect(() => {
        fetchTables();
    }, [selectedBranchId]);

    const handleAdd = async () => {
        if (!formNumber.trim()) {
            Alert.alert('Required', 'Table number is required.');
            return;
        }
        setSaving(true);
        try {
            await addTable(formNumber.trim(), parseInt(formCapacity, 10) || 4);
            ReactNativeHapticFeedback.trigger('notificationSuccess');
            setShowAddModal(false);
            setFormNumber('');
            setFormCapacity('4');
        } catch (e: any) {
            Alert.alert('Error', e.message || 'Could not add table');
        } finally {
            setSaving(false);
        }
    };

    const handleEdit = async () => {
        if (!editingTable || !formNumber.trim()) return;
        setSaving(true);
        try {
            await editTable(editingTable.id, { number: formNumber.trim(), capacity: parseInt(formCapacity, 10) || 4 });
            ReactNativeHapticFeedback.trigger('notificationSuccess');
            setEditingTable(null);
        } catch (e: any) {
            Alert.alert('Error', e.message || 'Could not update table');
        } finally {
            setSaving(false);
        }
    };

    const handleDelete = (table: Table) => {
        if (table.status === 'OCCUPIED') {
            Alert.alert('Cannot Delete', 'This table has an active order. Clear or settle it first.');
            return;
        }
        Alert.alert('Delete Table', `Delete Table ${table.number}?`, [
            { text: 'Cancel', style: 'cancel' },
            {
                text: 'Delete',
                style: 'destructive',
                onPress: async () => {
                    try {
                        await deleteTable(table.id);
                        ReactNativeHapticFeedback.trigger('impactMedium');
                    } catch (e: any) {
                        Alert.alert('Error', e.message);
                    }
                },
            },
        ]);
    };

    const handleLongPress = (table: Table) => {
        ReactNativeHapticFeedback.trigger('impactMedium');
        const actions: any[] = [];
        if (table.status === 'AVAILABLE') {
            actions.push({
                text: 'Reserve Table',
                onPress: () => reserveTable(table.id).catch((e) => Alert.alert('Error', e.message)),
            });
        }
        if (table.status === 'OCCUPIED' || table.status === 'RESERVED') {
            actions.push({
                text: 'Mark Available',
                onPress: () => clearTable(table.id).catch((e) => Alert.alert('Error', e.message)),
            });
        }
        actions.push({
            text: 'Edit Table',
            onPress: () => {
                setEditingTable(table);
                setFormNumber(table.number);
                setFormCapacity(String(table.capacity));
            },
        });
        actions.push({ text: 'Delete Table', style: 'destructive', onPress: () => handleDelete(table) });
        actions.push({ text: 'Cancel', style: 'cancel' });
        Alert.alert(`Table ${table.number}`, `Status: ${table.status}`, actions);
    };

    const openCount = tables.filter((t) => t.status === 'AVAILABLE').length;
    const occupiedCount = tables.filter((t) => t.status === 'OCCUPIED').length;
    const reservedCount = tables.filter((t) => t.status === 'RESERVED').length;

    return (
        <Wrapper style={styles.container} {...wrapperProps}>
            {canGoBack && (
                <View style={styles.stackHeader}>
                    <BackCircleButton onPress={() => navigation.goBack()} />
                    <Text style={styles.stackTitle}>Tables</Text>
                </View>
            )}
            <View style={styles.header}>
                <Text style={styles.subtitle}>
                    {openCount} open · {occupiedCount} active · {reservedCount} reserved
                </Text>
                <TouchableOpacity
                    style={styles.addBtn}
                    onPress={() => {
                        setFormNumber('');
                        setFormCapacity('4');
                        setShowAddModal(true);
                    }}
                >
                    <Text style={styles.addBtnText}>+ Add Table</Text>
                </TouchableOpacity>
            </View>

            <FlatList
                data={tables}
                numColumns={3}
                columnWrapperStyle={styles.row}
                keyExtractor={(item) => item.id}
                contentContainerStyle={{ padding: Spacing.lg, paddingBottom: Spacing.xxxl }}
                refreshing={isLoading}
                onRefresh={fetchTables}
                renderItem={({ item }) => {
                    const config = STATUS_CONFIG[item.status] || STATUS_CONFIG.AVAILABLE;
                    return (
                        <TouchableOpacity
                            style={[styles.tableCard, { backgroundColor: config.bg }]}
                            onLongPress={() => handleLongPress(item)}
                            onPress={() => {
                                setEditingTable(item);
                                setFormNumber(item.number);
                                setFormCapacity(String(item.capacity));
                            }}
                            activeOpacity={0.75}
                        >
                            <View style={styles.cardTop}>
                                <Text style={styles.tableNum}>T{item.number}</Text>
                                <View style={[styles.dot, { backgroundColor: config.dot }]} />
                            </View>
                            <Text style={styles.tableCapacity}>{item.capacity} seats</Text>
                            <View style={[styles.pill, { backgroundColor: config.pillBg }]}>
                                <Text style={[styles.statusLabel, { color: config.dot }]}>{config.label}</Text>
                            </View>
                        </TouchableOpacity>
                    );
                }}
                ListEmptyComponent={<Text style={styles.empty}>No tables yet. Tap + Add to create.</Text>}
            />

            <Modal
                visible={showAddModal || !!editingTable}
                animationType="slide"
                transparent
                onRequestClose={() => {
                    setShowAddModal(false);
                    setEditingTable(null);
                }}
            >
                <View style={styles.modalOverlay}>
                    <View style={styles.modalContent}>
                        <Text style={styles.modalTitle}>{editingTable ? 'Edit Table' : 'Add New Table'}</Text>
                        <Text style={styles.fieldLabel}>Table Number</Text>
                        <TextInput
                            style={styles.fieldInput}
                            value={formNumber}
                            onChangeText={setFormNumber}
                            placeholder="e.g. 1, A1, VIP-1"
                            placeholderTextColor={Colors.textMuted}
                        />
                        <Text style={styles.fieldLabel}>Capacity (Seats)</Text>
                        <TextInput
                            style={styles.fieldInput}
                            value={formCapacity}
                            onChangeText={setFormCapacity}
                            placeholder="4"
                            placeholderTextColor={Colors.textMuted}
                            keyboardType="number-pad"
                        />
                        <View style={styles.modalActions}>
                            <TouchableOpacity
                                style={styles.cancelBtn}
                                onPress={() => {
                                    setShowAddModal(false);
                                    setEditingTable(null);
                                }}
                            >
                                <Text style={styles.cancelBtnText}>Cancel</Text>
                            </TouchableOpacity>
                            <TouchableOpacity
                                style={[styles.saveBtn, saving && { opacity: 0.6 }]}
                                onPress={editingTable ? handleEdit : handleAdd}
                                disabled={saving}
                            >
                                <Text style={styles.saveBtnText}>
                                    {saving ? 'Saving...' : editingTable ? 'Update' : 'Add Table'}
                                </Text>
                            </TouchableOpacity>
                        </View>
                    </View>
                </View>
            </Modal>
        </Wrapper>
    );
}

const styles = StyleSheet.create({
    container: { flex: 1, backgroundColor: AppleColors.canvas },
    stackHeader: {
        flexDirection: 'row',
        alignItems: 'center',
        paddingHorizontal: Spacing.lg,
        paddingTop: Spacing.sm,
        paddingBottom: 4,
        gap: 12,
    },
    stackTitle: {
        fontSize: 20,
        fontWeight: '800',
        color: AppleColors.label,
        letterSpacing: -0.4,
    },
    header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: Spacing.lg, paddingTop: Spacing.md },
    eyebrow: { fontSize: 10, fontWeight: '700', color: Colors.saffronDark, letterSpacing: 1 },
    title: { fontSize: FontSize.xxl, fontWeight: '800', color: Colors.textPrimary, letterSpacing: -0.6 },
    subtitle: { fontSize: FontSize.xs, color: Colors.textSecondary, marginTop: 2 },
    addBtn: { backgroundColor: Colors.saffron, borderRadius: Radius.full, paddingHorizontal: Spacing.lg, paddingVertical: 8, ...Shadows.sm },
    addBtnText: { color: Colors.white, fontWeight: '700', fontSize: FontSize.xs },
    row: { justifyContent: 'flex-start', gap: Spacing.sm },
    tableCard: {
        width: '31.5%',
        borderRadius: Radius.xl,
        padding: Spacing.md,
        borderWidth: 1,
        borderColor: Colors.borderLight,
        marginBottom: Spacing.sm,
        ...Shadows.card,
    },
    cardTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
    tableNum: { fontSize: FontSize.lg, fontWeight: '800', color: Colors.textPrimary, fontVariant: ['tabular-nums'] },
    dot: { width: 8, height: 8, borderRadius: 4 },
    tableCapacity: { fontSize: FontSize.xs, color: Colors.textMuted, marginTop: 2 },
    pill: { alignSelf: 'flex-start', borderRadius: Radius.full, paddingHorizontal: 8, paddingVertical: 3, marginTop: Spacing.sm },
    statusLabel: { fontSize: 10, fontWeight: '700' },
    empty: { textAlign: 'center', color: Colors.textMuted, marginTop: 48, fontSize: FontSize.base },
    modalOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.38)', justifyContent: 'center', padding: Spacing.xxl },
    modalContent: { backgroundColor: Colors.white, borderRadius: Radius.xxl, padding: Spacing.xxl, ...Shadows.float },
    modalTitle: { fontSize: FontSize.lg, fontWeight: '800', color: Colors.textPrimary, marginBottom: Spacing.md },
    fieldLabel: { fontSize: FontSize.xs, fontWeight: '700', color: Colors.textSecondary, textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: Spacing.xs, marginTop: Spacing.md },
    fieldInput: { backgroundColor: Colors.cream, borderRadius: Radius.lg, paddingHorizontal: Spacing.lg, paddingVertical: Spacing.md, fontSize: FontSize.base, color: Colors.textPrimary, borderWidth: 1, borderColor: Colors.borderLight },
    modalActions: { flexDirection: 'row', gap: Spacing.sm, marginTop: Spacing.xl },
    cancelBtn: { flex: 1, borderWidth: 1, borderColor: Colors.borderMedium, borderRadius: Radius.lg, paddingVertical: Spacing.md, alignItems: 'center' },
    cancelBtnText: { color: Colors.textSecondary, fontWeight: '600', fontSize: FontSize.base },
    saveBtn: { flex: 1, backgroundColor: Colors.saffron, borderRadius: Radius.lg, paddingVertical: Spacing.md, alignItems: 'center' },
    saveBtnText: { color: Colors.white, fontWeight: '700', fontSize: FontSize.base },
});
