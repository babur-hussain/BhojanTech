import React, { useCallback, useEffect, useState } from 'react';
import {
    ActivityIndicator,
    Alert,
    RefreshControl,
    ScrollView,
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
import { useAuthStore } from '../../store/authStore';
import { usePrintBridgeStore } from '../../store/printBridgeStore';
import { getMobileTaxConfig } from '../../utils/formatters';

interface RestaurantInfo {
    name?: string;
    address?: string;
    contactNumber?: string;
    gstin?: string;
    fssaiNumber?: string;
    upiId?: string;
    printerName?: string;
}

interface IntegrationItem {
    _id: string;
    platform: string;
    status: string;
    autoAccept?: boolean;
    prepTimeMinutes?: number;
    branchId?: { name?: string } | null;
}

type SettingsTab = 'RESTAURANT' | 'INTEGRATIONS';

export default function SettingsScreen() {
    const logout = useAuthStore((s) => s.logout);
    const user = useAuthStore((s) => s.user);
    const pairedPrinter = usePrintBridgeStore((s) => s.printerName);
    const printerConnected = usePrintBridgeStore((s) => s.connected);
    const isPaired = usePrintBridgeStore((s) => s.paired);
    const terminalLabel = usePrintBridgeStore((s) => s.terminalLabel);
    const openPairModal = usePrintBridgeStore((s) => s.openPairModal);
    const [tab, setTab] = useState<SettingsTab>('RESTAURANT');
    const [loading, setLoading] = useState(true);
    const [refreshing, setRefreshing] = useState(false);
    const [saving, setSaving] = useState(false);

    // Restaurant fields
    const [name, setName] = useState('');
    const [address, setAddress] = useState('');
    const [phone, setPhone] = useState('');
    const [gstin, setGstin] = useState('');
    const [fssai, setFssai] = useState('');
    const [upiId, setUpiId] = useState('');

    // Integrations
    const [integrations, setIntegrations] = useState<IntegrationItem[]>([]);

    const loadAll = useCallback(async () => {
        try {
            const [infoRes, intRes] = await Promise.all([
                api<RestaurantInfo>(Endpoints.RESTAURANT_INFO).catch(() => null),
                api<IntegrationItem[]>(Endpoints.INTEGRATIONS).catch(() => []),
            ]);
            if (infoRes) {
                setName(infoRes.name || '');
                setAddress(infoRes.address || '');
                setPhone(infoRes.contactNumber || '');
                setGstin(infoRes.gstin || '');
                setFssai(infoRes.fssaiNumber || '');
                setUpiId(infoRes.upiId || '');
            }
            setIntegrations(Array.isArray(intRes) ? intRes : []);
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        loadAll();
    }, [loadAll]);

    const onRefresh = async () => {
        setRefreshing(true);
        await loadAll();
        setRefreshing(false);
    };

    const handleSaveRestaurant = async () => {
        if (!name.trim()) {
            Alert.alert('Required', 'Restaurant name is required.');
            return;
        }
        setSaving(true);
        try {
            await api(Endpoints.RESTAURANT_INFO, {
                method: 'PATCH',
                body: {
                    name: name.trim(),
                    address: address.trim(),
                    contactNumber: phone.trim(),
                    gstin: gstin.trim(),
                    fssaiNumber: fssai.trim(),
                    upiId: upiId.trim(),
                },
            });
            ReactNativeHapticFeedback.trigger('notificationSuccess');
            Alert.alert('Saved', 'Restaurant settings updated successfully.');
        } catch (err: any) {
            Alert.alert('Save Failed', err?.message || 'Could not update settings');
        } finally {
            setSaving(false);
        }
    };

    const handleSyncMenu = async (id: string) => {
        try {
            await api(Endpoints.INTEGRATION_SYNC_MENU(id), { method: 'POST' });
            ReactNativeHapticFeedback.trigger('notificationSuccess');
            Alert.alert('Queued', 'Menu synchronization job queued.');
        } catch (err: any) {
            Alert.alert('Sync Failed', err?.message || 'Could not queue menu sync');
        }
    };

    const handleTogglePause = async (id: string) => {
        try {
            await api(Endpoints.INTEGRATION_PAUSE(id), { method: 'POST' });
            ReactNativeHapticFeedback.trigger('impactLight');
            loadAll();
        } catch (err: any) {
            Alert.alert('Failed', err?.message || 'Could not update outlet pause status');
        }
    };

    return (
        <View style={styles.container}>
            <View style={styles.topPanel}>
                <View style={styles.segment}>
                    {(['RESTAURANT', 'INTEGRATIONS'] as SettingsTab[]).map((t) => (
                        <TouchableOpacity
                            key={t}
                            style={[styles.segmentBtn, tab === t && styles.segmentBtnActive]}
                            onPress={() => setTab(t)}
                        >
                            <Text
                                style={[
                                    styles.segmentText,
                                    tab === t && styles.segmentTextActive,
                                ]}
                            >
                                {t === 'RESTAURANT' ? 'Restaurant Info' : `Apps (${integrations.length})`}
                            </Text>
                        </TouchableOpacity>
                    ))}
                </View>
            </View>

            <ScrollView
                contentContainerStyle={styles.scroll}
                refreshControl={
                    <RefreshControl
                        refreshing={refreshing || loading}
                        onRefresh={onRefresh}
                        tintColor={Colors.saffron}
                    />
                }
            >
                {tab === 'RESTAURANT' ? (
                    <>
                        <View style={styles.card}>
                            <Text style={styles.sectionTitle}>Business Profile & Tax IDs</Text>

                            <Text style={styles.label}>Restaurant Name</Text>
                            <TextInput
                                style={styles.input}
                                value={name}
                                onChangeText={setName}
                                placeholder="Brand / Restaurant Name"
                                placeholderTextColor={Colors.textMuted}
                            />

                            <Text style={styles.label}>Registered Address</Text>
                            <TextInput
                                style={styles.input}
                                value={address}
                                onChangeText={setAddress}
                                placeholder="Street, Area, City"
                                placeholderTextColor={Colors.textMuted}
                            />

                            <Text style={styles.label}>Contact Phone</Text>
                            <TextInput
                                style={styles.input}
                                value={phone}
                                onChangeText={setPhone}
                                keyboardType="phone-pad"
                                placeholder="+1 415... / +91 ..."
                                placeholderTextColor={Colors.textMuted}
                            />

                            <Text style={styles.label}>{getMobileTaxConfig().taxIdLabel || 'Tax ID'}</Text>
                            <TextInput
                                style={styles.input}
                                value={gstin}
                                onChangeText={setGstin}
                                autoCapitalize="characters"
                                placeholder="Tax registration number"
                                placeholderTextColor={Colors.textMuted}
                            />

                            <Text style={styles.label}>{getMobileTaxConfig().secondaryRegLabel || 'Food License'}</Text>
                            <TextInput
                                style={styles.input}
                                value={fssai}
                                onChangeText={setFssai}
                                placeholder="14-digit FSSAI number"
                                placeholderTextColor={Colors.textMuted}
                            />

                            <Text style={styles.label}>UPI VPA (for QR Receipts)</Text>
                            <TextInput
                                style={styles.input}
                                value={upiId}
                                onChangeText={setUpiId}
                                autoCapitalize="none"
                                placeholder="merchant@upi"
                                placeholderTextColor={Colors.textMuted}
                            />

                            <TouchableOpacity
                                style={styles.saveBtn}
                                onPress={handleSaveRestaurant}
                                disabled={saving}
                            >
                                {saving ? (
                                    <ActivityIndicator color={Colors.white} />
                                ) : (
                                    <Text style={styles.saveBtnText}>Save Restaurant Settings</Text>
                                )}
                            </TouchableOpacity>
                        </View>

                        <View style={styles.card}>
                            <Text style={styles.sectionTitle}>Counter Web Printer</Text>
                            <Text style={styles.accountMeta}>
                                {isPaired
                                    ? `${terminalLabel || 'Counter PC'} · ${pairedPrinter || 'Printer'} (${printerConnected ? 'Connected' : 'Offline'})`
                                    : 'Pair with a counter computer via 6-digit code to print invoices directly from this app.'}
                            </Text>
                            <TouchableOpacity
                                style={[styles.saveBtn, { marginTop: Spacing.sm, backgroundColor: Colors.textPrimary }]}
                                onPress={openPairModal}
                            >
                                <Text style={styles.saveBtnText}>
                                    {isPaired ? 'Manage Paired Printer' : 'Pair Counter Printer'}
                                </Text>
                            </TouchableOpacity>
                        </View>

                        <View style={styles.card}>
                            <Text style={styles.sectionTitle}>Account Session</Text>
                            <Text style={styles.accountMeta}>
                                Signed in as {user?.name || 'User'} ({user?.role?.replace(/_/g, ' ')})
                            </Text>
                            <TouchableOpacity
                                style={styles.logoutBtn}
                                onPress={() =>
                                    Alert.alert('Sign Out', 'Sign out from this device?', [
                                        { text: 'Cancel', style: 'cancel' },
                                        { text: 'Sign Out', style: 'destructive', onPress: logout },
                                    ])
                                }
                            >
                                <Text style={styles.logoutText}>Sign Out</Text>
                            </TouchableOpacity>
                        </View>
                    </>
                ) : integrations.length === 0 ? (
                    <View style={styles.card}>
                        <Text style={styles.emptyEmoji}>🔌</Text>
                        <Text style={styles.emptyTitle}>No delivery/app integrations linked</Text>
                        <Text style={styles.emptySub}>
                            Zomato, Swiggy, ONDC, and WhatsApp connectors configured in your account
                            will appear here.
                        </Text>
                    </View>
                ) : (
                    integrations.map((intItem) => {
                        const isActive = intItem.status === 'ACTIVE';
                        return (
                            <View key={intItem._id} style={styles.card}>
                                <View style={styles.intTop}>
                                    <View>
                                        <Text style={styles.intName}>{intItem.platform}</Text>
                                        <Text style={styles.accountMeta}>
                                            {intItem.branchId?.name || 'All Branches'} · Prep{' '}
                                            {intItem.prepTimeMinutes || 20}m
                                        </Text>
                                    </View>
                                    <View
                                        style={[
                                            styles.statusBadge,
                                            {
                                                backgroundColor: isActive
                                                    ? Colors.success + '18'
                                                    : Colors.warning + '18',
                                            },
                                        ]}
                                    >
                                        <Text
                                            style={[
                                                styles.statusText,
                                                {
                                                    color: isActive
                                                        ? Colors.success
                                                        : Colors.warning,
                                                },
                                            ]}
                                        >
                                            {intItem.status}
                                        </Text>
                                    </View>
                                </View>

                                <View style={styles.intActions}>
                                    <TouchableOpacity
                                        style={styles.intBtn}
                                        onPress={() => handleSyncMenu(intItem._id)}
                                    >
                                        <Text style={styles.intBtnText}>Sync Menu</Text>
                                    </TouchableOpacity>
                                    <TouchableOpacity
                                        style={styles.intBtn}
                                        onPress={() => handleTogglePause(intItem._id)}
                                    >
                                        <Text style={styles.intBtnText}>
                                            {isActive ? 'Pause Outlet' : 'Resume'}
                                        </Text>
                                    </TouchableOpacity>
                                </View>
                            </View>
                        );
                    })
                )}
            </ScrollView>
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
    scroll: { padding: Spacing.lg, gap: Spacing.md },
    card: {
        backgroundColor: Colors.white,
        borderRadius: Radius.xl,
        padding: Spacing.lg,
        borderWidth: 1,
        borderColor: Colors.borderLight,
        ...Shadows.card,
    },
    sectionTitle: {
        fontSize: FontSize.base,
        fontWeight: '700',
        color: Colors.textPrimary,
        marginBottom: Spacing.sm,
    },
    label: {
        fontSize: FontSize.xs,
        fontWeight: '700',
        color: Colors.textSecondary,
        marginTop: Spacing.sm,
        marginBottom: 4,
    },
    input: {
        backgroundColor: Colors.gray100,
        borderRadius: Radius.lg,
        paddingHorizontal: Spacing.md,
        paddingVertical: 11,
        fontSize: FontSize.sm,
        color: Colors.textPrimary,
    },
    saveBtn: {
        backgroundColor: Colors.saffron,
        borderRadius: Radius.lg,
        paddingVertical: Spacing.lg,
        alignItems: 'center',
        marginTop: Spacing.lg,
    },
    saveBtnText: { color: Colors.white, fontWeight: '800', fontSize: FontSize.base },
    accountMeta: { fontSize: FontSize.xs, color: Colors.textSecondary, marginTop: 2 },
    logoutBtn: {
        marginTop: Spacing.md,
        backgroundColor: Colors.error + '14',
        borderRadius: Radius.lg,
        paddingVertical: Spacing.md,
        alignItems: 'center',
    },
    logoutText: { color: Colors.error, fontWeight: '700', fontSize: FontSize.sm },
    emptyEmoji: { fontSize: 40, textAlign: 'center', marginBottom: Spacing.sm },
    emptyTitle: {
        fontSize: FontSize.base,
        fontWeight: '700',
        color: Colors.textPrimary,
        textAlign: 'center',
    },
    emptySub: {
        fontSize: FontSize.xs,
        color: Colors.textSecondary,
        textAlign: 'center',
        marginTop: 4,
    },
    intTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
    intName: { fontSize: FontSize.lg, fontWeight: '800', color: Colors.textPrimary },
    statusBadge: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: Radius.full },
    statusText: { fontSize: 10, fontWeight: '800' },
    intActions: { flexDirection: 'row', gap: Spacing.sm, marginTop: Spacing.md },
    intBtn: {
        flex: 1,
        backgroundColor: Colors.gray100,
        borderRadius: Radius.lg,
        paddingVertical: 9,
        alignItems: 'center',
    },
    intBtnText: { fontSize: FontSize.xs, fontWeight: '700', color: Colors.textPrimary },
});
