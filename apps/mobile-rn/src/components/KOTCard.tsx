import React, { useEffect, useState } from 'react';
import { AppState, View, Text, TouchableOpacity, StyleSheet } from 'react-native';
import { Colors, Spacing, FontSize, Radius } from '../constants/theme';
import { KOT, KOTItem } from '../types';
import { timeAgo } from '../utils/formatters';
import { Swipeable } from 'react-native-gesture-handler';

const ITEM_STATUS_COLORS: Record<string, string> = {
    PENDING: Colors.kdsPending,
    PREPARING: Colors.kdsPreparing,
    READY: Colors.kdsReady,
    COMPLETED: Colors.success,
};

interface KOTCardProps {
    kot: KOT;
    onItemPress: (kotId: string, item: KOTItem) => void;
    onNotifyReady?: (kotId: string) => void;
}

function KOTCard({ kot, onItemPress, onNotifyReady }: KOTCardProps) {
    const [isLate, setIsLate] = useState(false);

    useEffect(() => {
        const checkTime = () => {
            if (AppState.currentState !== 'active') return;
            const diff = Date.now() - new Date(kot.createdAt).getTime();
            setIsLate(diff > 15 * 60 * 1000);
        };
        const diff = Date.now() - new Date(kot.createdAt).getTime();
        setIsLate(diff > 15 * 60 * 1000);
        const interval = setInterval(checkTime, 60000);
        return () => clearInterval(interval);
    }, [kot.createdAt]);

    const safeItems = Array.isArray(kot.items) ? kot.items : [];
    const allReady = safeItems.length > 0 && safeItems.every((i) => i.status === 'READY' || i.status === 'COMPLETED');

    const renderRightActions = (_progress: any, _dragX: any, item: KOTItem) => (
        <TouchableOpacity style={styles.swipeAction} onPress={() => onItemPress(kot.id, item)}>
            <Text style={styles.swipeText}>BUMP</Text>
        </TouchableOpacity>
    );

    return (
        <View style={[styles.card, isLate && styles.cardLate, allReady && styles.cardReady]}>
            <View style={styles.header}>
                <View style={styles.headerLeft}>
                    <Text style={styles.tableNumber}>
                        {kot.tableNumber === 'TAKEAWAY' ? 'Takeaway' : `Table ${kot.tableNumber}`}
                    </Text>
                    <Text style={styles.waiter}> · {kot.waiterName}</Text>
                </View>
                <View style={[styles.timeBadge, isLate && styles.timeBadgeLate]}>
                    <Text style={[styles.time, isLate && styles.timeLate]}>{timeAgo(kot.createdAt)}</Text>
                </View>
            </View>

            {safeItems.map((item) => {
                const color = ITEM_STATUS_COLORS[item.status] || Colors.kdsPending;
                return (
                    <Swipeable
                        key={item._id || item.orderItemId}
                        renderRightActions={(p, d) => renderRightActions(p, d, item)}
                    >
                        <TouchableOpacity
                            style={[styles.itemRow, { borderLeftColor: color }]}
                            onPress={() => onItemPress(kot.id, item)}
                            activeOpacity={0.7}
                        >
                            <View style={styles.itemInfo}>
                                <Text style={styles.itemName}>
                                    {item.quantity}× {item.name}
                                    {item.variantName ? ` (${item.variantName})` : ''}
                                </Text>
                                {item.notes ? <Text style={styles.itemNotes}>📝 {item.notes}</Text> : null}
                            </View>
                            <View style={[styles.statusBadge, { backgroundColor: color + '24', borderColor: color }]}>
                                <Text style={[styles.statusText, { color }]}>{item.status}</Text>
                            </View>
                        </TouchableOpacity>
                    </Swipeable>
                );
            })}

            {allReady && onNotifyReady && (
                <TouchableOpacity style={styles.notifyBtn} onPress={() => onNotifyReady(kot.id)}>
                    <Text style={styles.notifyBtnText}>🔔 Notify Waiter & Complete</Text>
                </TouchableOpacity>
            )}
        </View>
    );
}

export default React.memo(KOTCard);

const styles = StyleSheet.create({
    card: {
        backgroundColor: Colors.kdsCard,
        borderRadius: Radius.xl,
        padding: Spacing.lg,
        marginBottom: Spacing.md,
        borderWidth: 1,
        borderColor: 'rgba(255,255,255,0.08)',
        borderLeftWidth: 4,
        borderLeftColor: Colors.saffron,
    },
    cardLate: { borderLeftColor: Colors.error, backgroundColor: '#241214' },
    cardReady: { borderLeftColor: Colors.kdsReady },
    header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: Spacing.md },
    headerLeft: { flexDirection: 'row', alignItems: 'baseline', flex: 1 },
    tableNumber: { fontSize: FontSize.lg, fontWeight: '800', color: Colors.kdsText },
    waiter: { fontSize: FontSize.sm, color: Colors.gray400 },
    timeBadge: { backgroundColor: 'rgba(255,255,255,0.08)', borderRadius: Radius.full, paddingHorizontal: 10, paddingVertical: 3 },
    timeBadgeLate: { backgroundColor: Colors.error + '28' },
    time: { fontSize: FontSize.xs, color: Colors.gray300, fontWeight: '600', fontVariant: ['tabular-nums'] },
    timeLate: { color: '#FCA5A5', fontWeight: '700' },
    itemRow: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
        paddingVertical: Spacing.sm,
        borderLeftWidth: 3,
        paddingLeft: Spacing.md,
        marginBottom: Spacing.xs,
        backgroundColor: 'rgba(255,255,255,0.02)',
        borderRadius: Radius.md,
    },
    itemInfo: { flex: 1, paddingRight: Spacing.sm },
    itemName: { fontSize: FontSize.base, fontWeight: '700', color: Colors.kdsText },
    itemNotes: { fontSize: FontSize.xs, color: Colors.warning, marginTop: 2 },
    statusBadge: { borderWidth: 1, borderRadius: Radius.full, paddingHorizontal: Spacing.sm, paddingVertical: 3 },
    statusText: { fontSize: 10, fontWeight: '800' },
    swipeAction: { backgroundColor: Colors.kdsReady, justifyContent: 'center', alignItems: 'center', width: 76, borderRadius: Radius.md, marginBottom: Spacing.xs },
    swipeText: { color: Colors.white, fontWeight: '900', fontSize: 12 },
    notifyBtn: {
        marginTop: Spacing.md,
        backgroundColor: Colors.kdsReady,
        borderRadius: Radius.lg,
        paddingVertical: Spacing.md,
        alignItems: 'center',
    },
    notifyBtnText: { color: Colors.white, fontWeight: '800', fontSize: FontSize.sm },
});
