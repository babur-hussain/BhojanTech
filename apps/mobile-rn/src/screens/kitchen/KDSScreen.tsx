import React, { useEffect, useState, useCallback } from 'react';
import { View, Text, FlatList, TouchableOpacity, StyleSheet, Vibration, Alert } from 'react-native';
import { Colors, Spacing, FontSize, Radius } from '../../constants/theme';
import { api } from '../../services/api';
import { Endpoints } from '../../constants/api';
import { onSocketEvent } from '../../services/socket';
import { SocketEvents } from '../../constants/socketEvents';
import { useBranchStore } from '../../store/branchStore';
import { KOT, KOTItem } from '../../types';
import KOTCard from '../../components/KOTCard';
import ReactNativeHapticFeedback from 'react-native-haptic-feedback';

type KdsFilter = 'ALL' | 'PENDING' | 'PREPARING' | 'READY';

export default function KDSScreen() {
    const selectedBranchId = useBranchStore((s) => s.selectedBranchId);
    const [kots, setKots] = useState<KOT[]>([]);
    const [loading, setLoading] = useState(true);
    const [filter, setFilter] = useState<KdsFilter>('ALL');

    const fetchKots = useCallback(async () => {
        try {
            const branchQuery =
                selectedBranchId && selectedBranchId !== 'all'
                    ? `?branchId=${selectedBranchId}`
                    : '';
            const data = await api<KOT[]>(`${Endpoints.KOT_ACTIVE}${branchQuery}`);
            const sorted = (Array.isArray(data) ? data : []).sort(
                (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime(),
            );
            setKots(sorted);
        } catch {
            // Keep existing KOTs on transient failure
        } finally {
            setLoading(false);
        }
    }, [selectedBranchId]);

    useEffect(() => {
        fetchKots();

        const unsubCreated = onSocketEvent(SocketEvents.KOT_CREATED, (data: KOT & { branchId?: string }) => {
            const kotBranchId = data?.branchId?.toString();
            if (
                selectedBranchId &&
                selectedBranchId !== 'all' &&
                kotBranchId &&
                kotBranchId !== selectedBranchId
            ) {
                return;
            }
            const normalized = { ...data, id: data.id || (data as any)._id };
            setKots((prev) =>
                [...prev.filter((k) => k.id !== normalized.id), normalized].sort(
                    (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime(),
                ),
            );
            Vibration.vibrate([0, 200, 100, 200]);
            ReactNativeHapticFeedback.trigger('notificationWarning');
        });

        const unsubUpdated = onSocketEvent(SocketEvents.KOT_UPDATE, (payload: any) => {
            if (payload?.type === 'KOT_COMPLETED') {
                const completedId = payload?.kot?._id || payload?.kot?.id || payload?.kotId;
                if (completedId) {
                    setKots((prev) => prev.filter((k) => k.id !== completedId && (k as any)._id !== completedId));
                }
            }
            fetchKots();
        });

        const unsubOrderUpdate = onSocketEvent(SocketEvents.ORDER_UPDATE, (payload: any) => {
            if (payload?.autoClosed || payload?.type === 'ORDER_CANCELLED') {
                fetchKots();
            }
        });

        return () => {
            unsubCreated();
            unsubUpdated();
            unsubOrderUpdate();
        };
    }, [fetchKots, selectedBranchId]);

    const handleItemPress = async (kotId: string, item: KOTItem) => {
        const nextStatus =
            item.status === 'PENDING'
                ? 'PREPARING'
                : item.status === 'PREPARING'
                    ? 'READY'
                    : 'READY';
        try {
            await api(Endpoints.KOT_ITEM_STATUS(kotId, item._id || item.orderItemId), {
                method: 'PATCH',
                body: { status: nextStatus },
            });
            ReactNativeHapticFeedback.trigger('impactMedium');
            fetchKots();
        } catch (err: any) {
            Alert.alert('Update Failed', err?.message || 'Could not update item status');
        }
    };

    const handleNotifyReady = async (kotId: string) => {
        try {
            await api(Endpoints.KOT_NOTIFY(kotId), { method: 'POST' });
            ReactNativeHapticFeedback.trigger('notificationSuccess');
            fetchKots();
        } catch (err: any) {
            Alert.alert('Error', err?.message || 'Could not complete KOT');
        }
    };

    const pendingCount = kots.reduce(
        (count, k) =>
            count +
            (Array.isArray(k.items) ? k.items : []).filter(
                (i) => i.status !== 'READY' && i.status !== 'COMPLETED',
            ).length,
        0,
    );

    const visibleKots = kots.filter((k) => {
        if (k.status === 'COMPLETED') return false;
        if (filter === 'ALL') return true;
        return k.status === filter;
    });

    return (
        <View style={styles.container}>
            <View style={styles.toolbar}>
                <View style={styles.filterRow}>
                    {(['ALL', 'PENDING', 'PREPARING', 'READY'] as KdsFilter[]).map((f) => (
                        <TouchableOpacity
                            key={f}
                            style={[styles.filterPill, filter === f && styles.filterPillActive]}
                            onPress={() => setFilter(f)}
                        >
                            <Text style={[styles.filterText, filter === f && styles.filterTextActive]}>
                                {f === 'ALL' ? 'All' : f.charAt(0) + f.slice(1).toLowerCase()}
                            </Text>
                        </TouchableOpacity>
                    ))}
                </View>
                <View style={styles.badge}>
                    <Text style={styles.badgeText}>{pendingCount} pending</Text>
                </View>
            </View>

            <FlatList
                data={visibleKots}
                renderItem={({ item }) => (
                    <KOTCard
                        kot={item}
                        onItemPress={handleItemPress}
                        onNotifyReady={handleNotifyReady}
                    />
                )}
                keyExtractor={(item) => item.id}
                contentContainerStyle={{ padding: Spacing.lg, paddingBottom: Spacing.xxxl }}
                refreshing={loading}
                onRefresh={fetchKots}
                ListEmptyComponent={
                    <View style={styles.emptyBox}>
                        <Text style={styles.emptyIcon}>✅</Text>
                        <Text style={styles.emptyText}>All caught up! No pending tickets.</Text>
                    </View>
                }
            />
        </View>
    );
}

const styles = StyleSheet.create({
    container: { flex: 1, backgroundColor: Colors.kdsBg },
    toolbar: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
        paddingHorizontal: Spacing.lg,
        paddingTop: Spacing.md,
        paddingBottom: Spacing.xs,
    },
    badge: { backgroundColor: Colors.kdsPending, borderRadius: Radius.full, paddingHorizontal: 10, paddingVertical: 4 },
    badgeText: { color: Colors.white, fontSize: 11, fontWeight: '800', fontVariant: ['tabular-nums'] },
    filterRow: { flexDirection: 'row', gap: Spacing.xs },
    filterPill: { backgroundColor: Colors.kdsCard, borderRadius: Radius.full, paddingHorizontal: Spacing.md, paddingVertical: 6, borderWidth: 1, borderColor: 'rgba(255,255,255,0.08)' },
    filterPillActive: { backgroundColor: Colors.saffron, borderColor: Colors.saffron },
    filterText: { fontSize: FontSize.xs, fontWeight: '600', color: Colors.gray400 },
    filterTextActive: { color: Colors.white, fontWeight: '700' },
    emptyBox: { alignItems: 'center', marginTop: 80 },
    emptyIcon: { fontSize: 44, marginBottom: Spacing.md },
    emptyText: { fontSize: FontSize.md, color: Colors.gray400, fontWeight: '500' },
});
