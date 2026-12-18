import React, { useCallback, useEffect, useState } from 'react';
import {
    ActivityIndicator,
    Alert,
    FlatList,
    Modal,
    RefreshControl,
    StyleSheet,
    Text,
    TextInput,
    TouchableOpacity,
    View,
} from 'react-native';
import { Colors, FontSize, Radius, Shadows, Spacing } from '../../constants/theme';
import {
    approveWalletRequest,
    fetchWalletApprovals,
    friendlyErrorMessage,
    maskPhoneSafe,
    rejectWalletRequest,
    useCanSeeUnmaskedPhone,
    WalletApprovalItem,
} from '../../loyalty';
import { formatRupees } from '../../loyalty/money';
import { useAuthStore } from '../../store/authStore';

export default function WalletApprovalsScreen() {
    const user = useAuthStore((s) => s.user);
    const canSeePhone = useCanSeeUnmaskedPhone();
    const [items, setItems] = useState<WalletApprovalItem[]>([]);
    const [loading, setLoading] = useState(true);
    const [refreshing, setRefreshing] = useState(false);
    const [busyId, setBusyId] = useState<string | null>(null);
    const [rejectTarget, setRejectTarget] = useState<WalletApprovalItem | null>(null);
    const [rejectReason, setRejectReason] = useState('');

    const loadApprovals = useCallback(async () => {
        try {
            const res = await fetchWalletApprovals('PENDING_APPROVAL');
            const combined = [
                ...(res.refundRequests || []).map((r) => ({ ...r, kind: 'REFUND' as const })),
                ...(res.adjustmentRequests || []).map((a) => ({ ...a, kind: 'ADJUSTMENT' as const })),
            ].sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
            setItems(combined);
        } catch (err: any) {
            Alert.alert('Load Failed', friendlyErrorMessage(err, 'Could not load approvals'));
        } finally {
            setLoading(false);
            setRefreshing(false);
        }
    }, []);

    useEffect(() => {
        loadApprovals();
    }, [loadApprovals]);

    const handleApprove = async (item: WalletApprovalItem) => {
        const id = item._id || item.id || '';
        setBusyId(id);
        try {
            await approveWalletRequest(item.kind, id);
            await loadApprovals();
        } catch (err: any) {
            Alert.alert('Approval Failed', friendlyErrorMessage(err, 'Could not approve'));
        } finally {
            setBusyId(null);
        }
    };

    const handleConfirmReject = async () => {
        if (!rejectTarget) return;
        if (!rejectReason.trim()) {
            Alert.alert('Reason Required', 'Please provide a rejection reason.');
            return;
        }
        const id = rejectTarget._id || rejectTarget.id || '';
        setBusyId(id);
        try {
            await rejectWalletRequest(rejectTarget.kind, id, rejectReason.trim());
            setRejectTarget(null);
            setRejectReason('');
            await loadApprovals();
        } catch (err: any) {
            Alert.alert('Rejection Failed', friendlyErrorMessage(err, 'Could not reject'));
        } finally {
            setBusyId(null);
        }
    };

    return (
        <View style={styles.container}>
            <FlatList
                data={items}
                keyExtractor={(item) => `${item.kind}_${item._id || item.id}`}
                contentContainerStyle={styles.list}
                refreshControl={
                    <RefreshControl
                        refreshing={refreshing || loading}
                        onRefresh={() => {
                            setRefreshing(true);
                            loadApprovals();
                        }}
                        tintColor={Colors.saffron}
                    />
                }
                ListEmptyComponent={
                    !loading ? (
                        <View style={styles.emptyBox}>
                            <Text style={styles.emptyTitle}>No pending wallet approvals</Text>
                        </View>
                    ) : null
                }
                renderItem={({ item }) => {
                    const id = item._id || item.id || '';
                    const isSelf = Boolean(user?.id && item.requestedBy && user.id === item.requestedBy);
                    const phoneDisplay = canSeePhone
                        ? item.customerPhone
                        : maskPhoneSafe(item.customerPhone || '');
                    return (
                        <View style={styles.card}>
                            <View style={styles.topRow}>
                                <View style={styles.badge}>
                                    <Text style={styles.badgeTxt}>{item.kind}</Text>
                                </View>
                                <Text style={styles.amount}>{formatRupees(item.amountINR)}</Text>
                            </View>
                            <Text style={styles.customer}>
                                {item.customerName || 'Guest'} · {phoneDisplay}
                            </Text>
                            <Text style={styles.reason}>Reason: {item.reason}</Text>
                            <Text style={styles.meta}>
                                Requested by {item.requestedByName || 'Staff'} ·{' '}
                                {new Date(item.createdAt).toLocaleDateString('en-IN')}
                            </Text>
                            {isSelf && (
                                <Text style={styles.selfWarn}>
                                    Requested by you — another manager must approve.
                                </Text>
                            )}
                            <View style={styles.actionsRow}>
                                <TouchableOpacity
                                    style={[styles.rejectBtn, busyId === id && { opacity: 0.5 }]}
                                    onPress={() => {
                                        setRejectTarget(item);
                                        setRejectReason('');
                                    }}
                                    disabled={busyId === id}
                                >
                                    <Text style={styles.rejectTxt}>Reject</Text>
                                </TouchableOpacity>
                                <TouchableOpacity
                                    style={[
                                        styles.approveBtn,
                                        (busyId === id || isSelf) && { opacity: 0.45 },
                                    ]}
                                    onPress={() => handleApprove(item)}
                                    disabled={busyId === id || isSelf}
                                >
                                    {busyId === id ? (
                                        <ActivityIndicator size="small" color={Colors.white} />
                                    ) : (
                                        <Text style={styles.approveTxt}>Approve</Text>
                                    )}
                                </TouchableOpacity>
                            </View>
                        </View>
                    );
                }}
            />

            <Modal
                visible={Boolean(rejectTarget)}
                transparent
                animationType="fade"
                onRequestClose={() => setRejectTarget(null)}
            >
                <View style={styles.modalOverlay}>
                    <View style={styles.modalCard}>
                        <Text style={styles.modalTitle}>Reject Request</Text>
                        <TextInput
                            style={styles.modalInput}
                            value={rejectReason}
                            onChangeText={setRejectReason}
                            placeholder="Enter rejection reason *"
                            placeholderTextColor={Colors.textMuted}
                            multiline
                        />
                        <View style={styles.actionsRow}>
                            <TouchableOpacity
                                style={styles.rejectBtn}
                                onPress={() => setRejectTarget(null)}
                            >
                                <Text style={styles.rejectTxt}>Cancel</Text>
                            </TouchableOpacity>
                            <TouchableOpacity
                                style={styles.approveBtn}
                                onPress={handleConfirmReject}
                            >
                                <Text style={styles.approveTxt}>Confirm Reject</Text>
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
    list: { padding: Spacing.lg, gap: Spacing.sm },
    emptyBox: { alignItems: 'center', paddingVertical: 64 },
    emptyTitle: { fontSize: FontSize.base, fontWeight: '700', color: Colors.textSecondary },
    card: {
        backgroundColor: Colors.white,
        borderRadius: Radius.xl,
        padding: Spacing.lg,
        borderWidth: 1,
        borderColor: Colors.borderLight,
        ...Shadows.sm,
    },
    topRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
    badge: {
        backgroundColor: Colors.saffronSoft,
        borderRadius: Radius.full,
        paddingHorizontal: 10,
        paddingVertical: 3,
    },
    badgeTxt: { fontSize: 11, fontWeight: '800', color: Colors.saffronDark },
    amount: { fontSize: FontSize.lg, fontWeight: '800', color: Colors.textPrimary },
    customer: { fontSize: FontSize.sm, fontWeight: '700', color: Colors.textPrimary, marginTop: 6 },
    reason: { fontSize: FontSize.xs, color: Colors.textSecondary, marginTop: 4 },
    meta: { fontSize: 11, color: Colors.textMuted, marginTop: 4 },
    selfWarn: { fontSize: FontSize.xs, color: Colors.warning, fontWeight: '700', marginTop: 6 },
    actionsRow: { flexDirection: 'row', gap: Spacing.sm, marginTop: Spacing.md },
    rejectBtn: {
        flex: 1,
        borderRadius: Radius.md,
        borderWidth: 1,
        borderColor: Colors.error,
        paddingVertical: 10,
        alignItems: 'center',
    },
    rejectTxt: { color: Colors.error, fontWeight: '700', fontSize: FontSize.sm },
    approveBtn: {
        flex: 1,
        borderRadius: Radius.md,
        backgroundColor: Colors.vegGreen,
        paddingVertical: 10,
        alignItems: 'center',
    },
    approveTxt: { color: Colors.white, fontWeight: '700', fontSize: FontSize.sm },
    modalOverlay: {
        flex: 1,
        backgroundColor: Colors.overlay,
        justifyContent: 'center',
        padding: Spacing.xl,
    },
    modalCard: {
        backgroundColor: Colors.white,
        borderRadius: Radius.xl,
        padding: Spacing.lg,
    },
    modalTitle: { fontSize: FontSize.md, fontWeight: '800', color: Colors.textPrimary, marginBottom: Spacing.sm },
    modalInput: {
        borderWidth: 1,
        borderColor: Colors.gray300,
        borderRadius: Radius.md,
        padding: Spacing.md,
        minHeight: 72,
        color: Colors.textPrimary,
        textAlignVertical: 'top',
    },
});
