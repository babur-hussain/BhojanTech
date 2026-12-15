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
import { Branch, useBranchStore } from '../../store/branchStore';

interface ExtendedBranch extends Branch {
    _id?: string;
    pincode?: string;
    invoicePrefix?: string;
    managerId?: { name?: string; email?: string } | null;
}

export default function BranchesScreen() {
    const { branches, selectedBranchId, fetchBranches, selectBranch, isLoading } = useBranchStore();
    const [refreshing, setRefreshing] = useState(false);

    const [modalOpen, setModalOpen] = useState(false);
    const [editing, setEditing] = useState<ExtendedBranch | null>(null);
    const [name, setName] = useState('');
    const [address, setAddress] = useState('');
    const [city, setCity] = useState('');
    const [pincode, setPincode] = useState('');
    const [phone, setPhone] = useState('');
    const [gstin, setGstin] = useState('');
    const [fssai, setFssai] = useState('');
    const [prefix, setPrefix] = useState('BR');
    const [saving, setSaving] = useState(false);

    const load = useCallback(async () => {
        await fetchBranches();
    }, [fetchBranches]);

    useEffect(() => {
        load();
    }, [load]);

    const onRefresh = async () => {
        setRefreshing(true);
        await load();
        setRefreshing(false);
    };

    const openCreate = () => {
        setEditing(null);
        setName('');
        setAddress('');
        setCity('');
        setPincode('');
        setPhone('');
        setGstin('');
        setFssai('');
        setPrefix('BR');
        setModalOpen(true);
    };

    const openEdit = (b: ExtendedBranch) => {
        setEditing(b);
        setName(b.name || '');
        setAddress(b.address || '');
        setCity(b.city || '');
        setPincode(b.pincode || '');
        setPhone(b.phone || '');
        setGstin(b.gstin || '');
        setFssai(b.fssaiNumber || '');
        setPrefix(b.invoicePrefix || 'BR');
        setModalOpen(true);
    };

    const handleSave = async () => {
        if (!name.trim() || !address.trim()) {
            Alert.alert('Required', 'Branch name and street address are required.');
            return;
        }
        setSaving(true);
        try {
            const payload = {
                name: name.trim(),
                address: address.trim(),
                city: city.trim() || 'City',
                pincode: pincode.trim() || '000000',
                phone: phone.trim() || '0000000000',
                gstin: gstin.trim() || undefined,
                fssaiNumber: fssai.trim() || undefined,
                invoicePrefix: prefix.trim().toUpperCase() || 'BR',
            };
            if (editing) {
                await api(Endpoints.BRANCH_BY_ID(editing.id || editing._id || ''), {
                    method: 'PUT',
                    body: payload,
                });
            } else {
                await api(Endpoints.BRANCHES, {
                    method: 'POST',
                    body: payload,
                });
            }
            ReactNativeHapticFeedback.trigger('notificationSuccess');
            setModalOpen(false);
            await fetchBranches();
        } catch (err: any) {
            Alert.alert('Failed', err?.message || 'Could not save branch');
        } finally {
            setSaving(false);
        }
    };

    return (
        <View style={styles.container}>
            <View style={styles.topPanel}>
                <Text style={styles.subtitle}>
                    {branches.length} {branches.length === 1 ? 'outlet' : 'outlets'} configured
                </Text>
                <TouchableOpacity style={styles.newBtn} onPress={openCreate}>
                    <Text style={styles.newBtnText}>+ Add Branch</Text>
                </TouchableOpacity>
            </View>

            <FlatList
                data={branches as ExtendedBranch[]}
                keyExtractor={(b) => b.id || b._id || b.name}
                contentContainerStyle={styles.list}
                refreshControl={
                    <RefreshControl
                        refreshing={refreshing || isLoading}
                        onRefresh={onRefresh}
                        tintColor={Colors.saffron}
                    />
                }
                ListEmptyComponent={
                    <View style={styles.emptyBox}>
                        <Text style={styles.emptyEmoji}>🏢</Text>
                        <Text style={styles.emptyTitle}>No outlets found</Text>
                    </View>
                }
                renderItem={({ item }) => {
                    const id = item.id || item._id || '';
                    const isActiveOutlet = selectedBranchId === id;
                    return (
                        <View
                            style={[
                                styles.card,
                                isActiveOutlet && { borderColor: Colors.maroon, borderWidth: 1.5 },
                            ]}
                        >
                            <View style={styles.cardTop}>
                                <View style={{ flex: 1 }}>
                                    <Text style={styles.name}>{item.name}</Text>
                                    <Text style={styles.meta}>
                                        {[item.address, item.city].filter(Boolean).join(', ')}
                                    </Text>
                                    <Text style={styles.meta}>
                                        📞 {item.phone || '—'} · Prefix {item.invoicePrefix || 'INV'}
                                    </Text>
                                    {item.gstin ? (
                                        <Text style={styles.gstLine}>GSTIN: {item.gstin}</Text>
                                    ) : null}
                                </View>
                                {isActiveOutlet && (
                                    <View style={styles.activePill}>
                                        <Text style={styles.activePillText}>Active</Text>
                                    </View>
                                )}
                            </View>

                            <View style={styles.actionsRow}>
                                <TouchableOpacity
                                    style={styles.switchBtn}
                                    onPress={() => {
                                        selectBranch(id);
                                        ReactNativeHapticFeedback.trigger('selection');
                                    }}
                                >
                                    <Text style={styles.switchBtnText}>
                                        {isActiveOutlet ? 'Selected' : 'Switch Outlet'}
                                    </Text>
                                </TouchableOpacity>
                                <TouchableOpacity
                                    style={styles.editBtn}
                                    onPress={() => openEdit(item)}
                                >
                                    <Text style={styles.editBtnText}>Edit Details</Text>
                                </TouchableOpacity>
                            </View>
                        </View>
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
                            {editing ? 'Edit Outlet' : 'New Outlet / Branch'}
                        </Text>

                        <TextInput
                            style={styles.input}
                            placeholder="Branch Name *"
                            placeholderTextColor={Colors.textMuted}
                            value={name}
                            onChangeText={setName}
                        />
                        <TextInput
                            style={styles.input}
                            placeholder="Street Address *"
                            placeholderTextColor={Colors.textMuted}
                            value={address}
                            onChangeText={setAddress}
                        />
                        <View style={styles.rowInputs}>
                            <TextInput
                                style={[styles.input, { flex: 1 }]}
                                placeholder="City"
                                placeholderTextColor={Colors.textMuted}
                                value={city}
                                onChangeText={setCity}
                            />
                            <TextInput
                                style={[styles.input, { width: 105 }]}
                                placeholder="Pincode"
                                placeholderTextColor={Colors.textMuted}
                                keyboardType="number-pad"
                                value={pincode}
                                onChangeText={setPincode}
                            />
                        </View>
                        <View style={styles.rowInputs}>
                            <TextInput
                                style={[styles.input, { flex: 1 }]}
                                placeholder="Contact Phone"
                                placeholderTextColor={Colors.textMuted}
                                keyboardType="phone-pad"
                                value={phone}
                                onChangeText={setPhone}
                            />
                            <TextInput
                                style={[styles.input, { width: 105 }]}
                                placeholder="Inv Prefix"
                                placeholderTextColor={Colors.textMuted}
                                autoCapitalize="characters"
                                value={prefix}
                                onChangeText={setPrefix}
                            />
                        </View>
                        <View style={styles.rowInputs}>
                            <TextInput
                                style={[styles.input, { flex: 1 }]}
                                placeholder="GSTIN (Optional)"
                                placeholderTextColor={Colors.textMuted}
                                autoCapitalize="characters"
                                value={gstin}
                                onChangeText={setGstin}
                            />
                            <TextInput
                                style={[styles.input, { flex: 1 }]}
                                placeholder="FSSAI (Optional)"
                                placeholderTextColor={Colors.textMuted}
                                value={fssai}
                                onChangeText={setFssai}
                            />
                        </View>

                        <TouchableOpacity
                            style={styles.saveBtn}
                            onPress={handleSave}
                            disabled={saving}
                        >
                            {saving ? (
                                <ActivityIndicator color={Colors.white} />
                            ) : (
                                <Text style={styles.saveBtnText}>
                                    {editing ? 'Update Outlet' : 'Create Outlet'}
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
        paddingHorizontal: Spacing.lg,
        paddingVertical: Spacing.md,
        borderBottomWidth: StyleSheet.hairlineWidth,
        borderBottomColor: Colors.borderLight,
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
    },
    subtitle: { fontSize: FontSize.sm, fontWeight: '600', color: Colors.textSecondary },
    newBtn: {
        backgroundColor: Colors.saffron,
        paddingHorizontal: 14,
        paddingVertical: 8,
        borderRadius: Radius.full,
    },
    newBtnText: { color: Colors.white, fontSize: FontSize.xs, fontWeight: '700' },
    list: { padding: Spacing.lg, gap: Spacing.md },
    card: {
        backgroundColor: Colors.white,
        borderRadius: Radius.xl,
        padding: Spacing.lg,
        borderWidth: 1,
        borderColor: Colors.borderLight,
        ...Shadows.sm,
    },
    cardTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start' },
    name: { fontSize: FontSize.lg, fontWeight: '800', color: Colors.textPrimary },
    meta: { fontSize: FontSize.xs, color: Colors.textSecondary, marginTop: 3 },
    gstLine: { fontSize: 11, color: Colors.maroon, fontWeight: '700', marginTop: 4 },
    activePill: {
        backgroundColor: Colors.maroon + '14',
        paddingHorizontal: 10,
        paddingVertical: 4,
        borderRadius: Radius.full,
    },
    activePillText: { color: Colors.maroon, fontSize: 10, fontWeight: '800' },
    actionsRow: { flexDirection: 'row', gap: Spacing.sm, marginTop: Spacing.md },
    switchBtn: {
        flex: 1,
        backgroundColor: Colors.saffronSoft,
        borderRadius: Radius.lg,
        paddingVertical: 9,
        alignItems: 'center',
    },
    switchBtnText: { color: Colors.saffronDark, fontSize: FontSize.xs, fontWeight: '700' },
    editBtn: {
        flex: 1,
        backgroundColor: Colors.gray100,
        borderRadius: Radius.lg,
        paddingVertical: 9,
        alignItems: 'center',
    },
    editBtnText: { color: Colors.textPrimary, fontSize: FontSize.xs, fontWeight: '700' },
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
        paddingVertical: 11,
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
