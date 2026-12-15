import React, { useCallback, useEffect, useState } from 'react';
import { View, Text, FlatList, StyleSheet, TouchableOpacity } from 'react-native';
import { Colors, Spacing, FontSize, Radius, Shadows } from '../../constants/theme';
import { api } from '../../services/api';
import { Endpoints } from '../../constants/api';
import { KOT } from '../../types';
import { timeAgo } from '../../utils/formatters';
import { useNotificationsStore } from '../../store/notificationsStore';
import { useBranchStore } from '../../store/branchStore';
import { onSocketEvent } from '../../services/socket';
import { SocketEvents } from '../../constants/socketEvents';

type FilterStatus = 'ALL' | 'PENDING' | 'PREPARING' | 'READY';

export default function LiveOrdersScreen() {
    const selectedBranchId = useBranchStore((s) => s.selectedBranchId);
    const [kots, setKots] = useState<KOT[]>([]);
    const [loading, setLoading] = useState(true);
    const [filter, setFilter] = useState<FilterStatus>('ALL');
    const resetUnread = useNotificationsStore((s) => s.reset);

    const fetchKots = useCallback(async () => {
        try {
            const data = await api<KOT[]>(Endpoints.KOT_ACTIVE);
            setKots(Array.isArray(data) ? data : []);
        } catch {
            // Keep current list on transient error
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        fetchKots();
        resetUnread();

        const unsubs = [
            onSocketEvent(SocketEvents.KOT_CREATED, fetchKots),
            onSocketEvent(SocketEvents.KOT_UPDATE, fetchKots),
            onSocketEvent(SocketEvents.ORDER_UPDATE, fetchKots),
        ];
        return () => unsubs.forEach((u) => u());
    }, [selectedBranchId, fetchKots, resetUnread]);

    const filtered = filter === 'ALL' ? kots : kots.filter((k) => k.status === filter);

    const renderKOT = ({ item }: { item: KOT }) => {
        const safeItems = Array.isArray(item.items) ? item.items : [];
        const statusColor =
            item.status === 'READY'
                ? Colors.success
                : item.status === 'PREPARING'
                    ? Colors.warning
                    : Colors.error;

        return (
            <View style={styles.card}>
                <View style={styles.cardHeader}>
                    <View style={styles.titleGroup}>
                        <View style={[styles.statusDot, { backgroundColor: statusColor }]} />
                        <Text style={styles.tableNum}>
                            {item.tableNumber === 'TAKEAWAY' ? 'Takeaway' : `Table ${item.tableNumber || '—'}`}
                        </Text>
                    </View>
                    <View style={[styles.badge, { backgroundColor: statusColor + '18' }]}>
                        <Text style={[styles.badgeText, { color: statusColor }]}>{item.status || 'PENDING'}</Text>
                    </View>
                </View>

                <Text style={styles.meta}>
                    {item.waiterName || 'Staff'} · {timeAgo(item.createdAt)}
                </Text>

                <View style={styles.itemsBox}>
                    {safeItems.map((i, idx) => {
                        const iColor =
                            i.status === 'READY'
                                ? Colors.success
                                : i.status === 'PREPARING'
                                    ? Colors.warning
                                    : Colors.error;
                        return (
                            <View key={i._id || idx} style={styles.itemRow}>
                                <Text style={styles.itemText}>
                                    {i.quantity}× {i.name}
                                    {i.variantName ? ` (${i.variantName})` : ''}
                                </Text>
                                <Text style={[styles.itemStatus, { color: iColor }]}>{i.status}</Text>
                            </View>
                        );
                    })}
                </View>
            </View>
        );
    };

    return (
        <View style={styles.container}>
            <View style={styles.header}>
                <View style={styles.filterRow}>
                    {(['ALL', 'PENDING', 'PREPARING', 'READY'] as FilterStatus[]).map((f) => (
                        <TouchableOpacity
                            key={f}
                            style={[styles.filterPill, filter === f && styles.filterPillActive]}
                            onPress={() => setFilter(f)}
                        >
                            <Text style={[styles.filterText, filter === f && styles.filterTextActive]}>
                                {f === 'ALL' ? `All (${kots.length})` : f.charAt(0) + f.slice(1).toLowerCase()}
                            </Text>
                        </TouchableOpacity>
                    ))}
                </View>
            </View>

            <FlatList
                data={filtered}
                renderItem={renderKOT}
                keyExtractor={(item) => item.id}
                contentContainerStyle={{ padding: Spacing.lg, paddingBottom: Spacing.xxxl }}
                refreshing={loading}
                onRefresh={fetchKots}
                ListEmptyComponent={
                    <View style={styles.emptyBox}>
                        <Text style={styles.emptyEmoji}>🍽️</Text>
                        <Text style={styles.emptyTitle}>No active KOTs</Text>
                        <Text style={styles.emptySub}>New kitchen tickets appear here automatically.</Text>
                    </View>
                }
            />
        </View>
    );
}

const styles = StyleSheet.create({
    container: { flex: 1, backgroundColor: Colors.cream },
    header: { paddingHorizontal: Spacing.lg, paddingTop: Spacing.md, paddingBottom: Spacing.sm },
    eyebrow: { fontSize: 10, fontWeight: '700', color: Colors.saffronDark, letterSpacing: 1 },
    title: { fontSize: FontSize.xxl, fontWeight: '800', color: Colors.textPrimary, letterSpacing: -0.6, marginBottom: Spacing.md },
    filterRow: { flexDirection: 'row', gap: Spacing.xs },
    filterPill: {
        backgroundColor: Colors.white,
        borderRadius: Radius.full,
        paddingHorizontal: Spacing.md,
        paddingVertical: 6,
        borderWidth: 1,
        borderColor: Colors.borderLight,
    },
    filterPillActive: { backgroundColor: Colors.textPrimary, borderColor: Colors.textPrimary },
    filterText: { fontSize: FontSize.xs, fontWeight: '600', color: Colors.textSecondary },
    filterTextActive: { color: Colors.white, fontWeight: '700' },
    card: {
        backgroundColor: Colors.white,
        borderRadius: Radius.xl,
        padding: Spacing.lg,
        marginBottom: Spacing.md,
        borderWidth: 1,
        borderColor: Colors.borderLight,
        ...Shadows.card,
    },
    cardHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
    titleGroup: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
    statusDot: { width: 8, height: 8, borderRadius: 4 },
    tableNum: { fontSize: FontSize.md, fontWeight: '800', color: Colors.textPrimary },
    badge: { borderRadius: Radius.full, paddingHorizontal: 10, paddingVertical: 3 },
    badgeText: { fontSize: 10, fontWeight: '800' },
    meta: { fontSize: FontSize.xs, color: Colors.textMuted, marginTop: 4, marginBottom: Spacing.md },
    itemsBox: { backgroundColor: Colors.cream, borderRadius: Radius.lg, padding: Spacing.md },
    itemRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 4 },
    itemText: { fontSize: FontSize.sm, color: Colors.textPrimary, fontWeight: '600', flex: 1, paddingRight: Spacing.sm },
    itemStatus: { fontSize: 10, fontWeight: '800' },
    emptyBox: { alignItems: 'center', marginTop: 72 },
    emptyEmoji: { fontSize: 44, marginBottom: Spacing.sm },
    emptyTitle: { fontSize: FontSize.md, fontWeight: '700', color: Colors.textPrimary },
    emptySub: { fontSize: FontSize.sm, color: Colors.textMuted, marginTop: 4 },
});
