import React, { useEffect, useState } from 'react';
import { AppState, View, Text, TouchableOpacity, StyleSheet } from 'react-native';
import { AppleColors, AppleRadius, AppleShadows } from '../constants/appleTheme';
import { AppIcon } from './AppIcon';
import { Order, Table } from '../types';
import { inrFormat } from '../utils/formatters';

interface TableCardProps {
    table: Table;
    order?: Order | null;
    currentUserId?: string;
    currentUserRole?: string;
    hasReadyKot?: boolean;
    onPress: (table: Table) => void;
    onLongPress?: (table: Table) => void;
}

const STATUS_CONFIG: Record<
    Table['status'],
    {
        dot: string;
        bg: string;
        border: string;
        pillBg: string;
        pillText: string;
        label: string;
    }
> = {
    AVAILABLE: {
        dot: AppleColors.green,
        bg: AppleColors.surface,
        border: AppleColors.borderSoft,
        pillBg: AppleColors.mintBg,
        pillText: AppleColors.mintInk,
        label: 'Available',
    },
    OCCUPIED: {
        dot: AppleColors.red,
        bg: AppleColors.surface,
        border: 'rgba(255, 59, 48, 0.22)',
        pillBg: AppleColors.roseBg,
        pillText: AppleColors.roseInk,
        label: 'Occupied',
    },
    RESERVED: {
        dot: AppleColors.amber,
        bg: AppleColors.surface,
        border: 'rgba(255, 149, 0, 0.24)',
        pillBg: AppleColors.amberSoft,
        pillText: AppleColors.peachInk,
        label: 'Reserved',
    },
    CLEANING: {
        dot: AppleColors.blueVibrant,
        bg: AppleColors.surface,
        border: 'rgba(22, 119, 255, 0.22)',
        pillBg: AppleColors.skyBg,
        pillText: AppleColors.blueVibrant,
        label: 'Cleaning',
    },
};

function formatElapsedMinutes(since?: Date | string | null): string | null {
    if (!since) return null;
    const ts = new Date(since).getTime();
    if (!Number.isFinite(ts)) return null;
    const mins = Math.max(1, Math.floor((Date.now() - ts) / 60000));
    if (mins < 60) return `${mins}m`;
    const hours = Math.floor(mins / 60);
    const rem = mins % 60;
    return rem > 0 ? `${hours}h ${rem}m` : `${hours}h`;
}

function TableCard({
    table,
    order,
    currentUserId,
    currentUserRole,
    hasReadyKot = false,
    onPress,
    onLongPress,
}: TableCardProps) {
    const config = STATUS_CONFIG[table.status] || STATUS_CONFIG.AVAILABLE;
    const resolvedOrder = order || table.currentOrder || null;
    const seatedSince = table.seatedAt || resolvedOrder?.createdAt;
    const [, setTick] = useState(0);

    useEffect(() => {
        if (table.status !== 'OCCUPIED' || !seatedSince) return;
        const interval = setInterval(() => {
            if (AppState.currentState === 'active') {
                setTick((t) => t + 1);
            }
        }, 60000);
        return () => clearInterval(interval);
    }, [table.status, seatedSince]);

    const isLockedByOtherWaiter =
        table.status === 'OCCUPIED' &&
        currentUserRole === 'WAITER' &&
        Boolean(
            resolvedOrder?.isLockedByOtherWaiter ||
                (resolvedOrder?.waiterId &&
                    currentUserId &&
                    String(resolvedOrder.waiterId) !== String(currentUserId)),
        );

    const elapsed = table.status === 'OCCUPIED' ? formatElapsedMinutes(seatedSince) : null;
    const runningTotal =
        table.status === 'OCCUPIED' && resolvedOrder && !isLockedByOtherWaiter
            ? resolvedOrder.totalAmountINR
            : null;
    const isBillRequested =
        table.status === 'OCCUPIED' &&
        !isLockedByOtherWaiter &&
        Boolean(resolvedOrder?.billRequested || resolvedOrder?.status === 'BILLED');
    const waiterLabel =
        table.status === 'OCCUPIED' && resolvedOrder?.waiterName
            ? currentUserId && String(resolvedOrder.waiterId) === String(currentUserId)
                ? 'You'
                : resolvedOrder.waiterName
            : null;
    const guestCount =
        table.status === 'OCCUPIED' && resolvedOrder?.guestCount
            ? resolvedOrder.guestCount
            : null;

    return (
        <TouchableOpacity
            style={[
                styles.card,
                { backgroundColor: config.bg, borderColor: config.border },
                hasReadyKot && table.status === 'OCCUPIED' && !isLockedByOtherWaiter && styles.cardReady,
                isLockedByOtherWaiter && styles.cardLocked,
            ]}
            onPress={() => onPress(table)}
            onLongPress={() => onLongPress?.(table)}
            activeOpacity={0.76}
        >
            <View style={styles.topRow}>
                <View style={styles.numberGroup}>
                    <Text style={styles.number}>T{table.number}</Text>
                    {table.section ? (
                        <View style={styles.sectionBadge}>
                            <Text style={styles.sectionText} numberOfLines={1}>
                                {table.section}
                            </Text>
                        </View>
                    ) : null}
                </View>

                <View style={styles.indicatorRow}>
                    {hasReadyKot && table.status === 'OCCUPIED' && !isLockedByOtherWaiter ? (
                        <View style={styles.readyBadge}>
                            <View style={styles.readyDot} />
                            <Text style={styles.readyText}>Ready</Text>
                        </View>
                    ) : isLockedByOtherWaiter ? (
                        <AppIcon
                            name="lock"
                            size={13}
                            color={AppleColors.labelTertiary}
                            strokeWidth={2.2}
                        />
                    ) : (
                        <View style={[styles.dot, { backgroundColor: config.dot }]} />
                    )}
                </View>
            </View>

            <View style={styles.metaRow}>
                <Text style={styles.capacity}>
                    {guestCount ? `${guestCount}/${table.capacity} guests` : `${table.capacity} seats`}
                </Text>
                {elapsed ? (
                    <View style={styles.timerBadge}>
                        <AppIcon
                            name="attendance"
                            size={10}
                            color={AppleColors.labelSecondary}
                            strokeWidth={2.2}
                        />
                        <Text style={styles.timerText}>{elapsed}</Text>
                    </View>
                ) : null}
            </View>

            {isLockedByOtherWaiter ? (
                <Text style={styles.lockedText}>In service</Text>
            ) : runningTotal !== null ? (
                <Text style={styles.runningTotal}>{inrFormat(runningTotal)}</Text>
            ) : (
                <View style={styles.totalSpacer} />
            )}

            <View style={styles.bottomRow}>
                {isLockedByOtherWaiter ? (
                    <View style={styles.lockedPill}>
                        <AppIcon
                            name="lock"
                            size={10}
                            color={AppleColors.slateInk}
                            strokeWidth={2.3}
                        />
                        <Text style={styles.lockedPillText}>Locked</Text>
                    </View>
                ) : isBillRequested ? (
                    <View style={styles.billReqPill}>
                        <AppIcon
                            name="eod"
                            size={10}
                            color={AppleColors.peachInk}
                            strokeWidth={2.3}
                        />
                        <Text style={styles.billReqText}>Bill Requested</Text>
                    </View>
                ) : (
                    <View style={[styles.statusPill, { backgroundColor: config.pillBg }]}>
                        <Text style={[styles.statusText, { color: config.pillText }]}>
                            {config.label}
                        </Text>
                    </View>
                )}

                {waiterLabel ? (
                    <Text style={styles.waiterLabel} numberOfLines={1}>
                        {waiterLabel}
                    </Text>
                ) : null}
            </View>
        </TouchableOpacity>
    );
}

export default React.memo(TableCard);

const styles = StyleSheet.create({
    card: {
        borderRadius: AppleRadius.card,
        padding: 14,
        borderWidth: 1,
        ...AppleShadows.card,
    },
    cardReady: {
        borderColor: 'rgba(52, 199, 89, 0.55)',
        borderWidth: 1.5,
    },
    cardLocked: {
        opacity: 0.72,
        borderColor: AppleColors.borderSoft,
    },
    lockedText: {
        fontSize: 13,
        fontWeight: '700',
        color: AppleColors.labelTertiary,
        marginTop: 12,
        height: 20,
    },
    lockedPill: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 4,
        backgroundColor: AppleColors.slateBg,
        borderRadius: AppleRadius.pill,
        paddingHorizontal: 8,
        paddingVertical: 4,
    },
    lockedPillText: {
        fontSize: 10,
        fontWeight: '700',
        color: AppleColors.slateInk,
    },
    topRow: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
        gap: 6,
    },
    numberGroup: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        flex: 1,
    },
    number: {
        fontSize: 20,
        fontWeight: '800',
        color: AppleColors.label,
        letterSpacing: -0.4,
        fontVariant: ['tabular-nums'],
    },
    sectionBadge: {
        backgroundColor: AppleColors.slateBg,
        borderRadius: AppleRadius.pill,
        paddingHorizontal: 7,
        paddingVertical: 2,
        maxWidth: 74,
    },
    sectionText: {
        fontSize: 10,
        fontWeight: '700',
        color: AppleColors.labelSecondary,
    },
    indicatorRow: {
        flexDirection: 'row',
        alignItems: 'center',
    },
    dot: {
        width: 9,
        height: 9,
        borderRadius: 4.5,
    },
    readyBadge: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 4,
        backgroundColor: AppleColors.greenSoft,
        borderRadius: AppleRadius.pill,
        paddingHorizontal: 7,
        paddingVertical: 3,
    },
    readyDot: {
        width: 7,
        height: 7,
        borderRadius: 3.5,
        backgroundColor: AppleColors.green,
    },
    readyText: {
        fontSize: 10,
        fontWeight: '800',
        color: AppleColors.mintInk,
    },
    metaRow: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        marginTop: 6,
    },
    capacity: {
        fontSize: 12,
        color: AppleColors.labelSecondary,
        fontWeight: '500',
    },
    timerBadge: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 3,
        backgroundColor: AppleColors.surfaceSecondary,
        borderRadius: AppleRadius.pill,
        paddingHorizontal: 6,
        paddingVertical: 2,
    },
    timerText: {
        fontSize: 10,
        fontWeight: '700',
        color: AppleColors.labelSecondary,
        fontVariant: ['tabular-nums'],
    },
    runningTotal: {
        fontSize: 17,
        fontWeight: '800',
        color: AppleColors.label,
        marginTop: 10,
        letterSpacing: -0.3,
        fontVariant: ['tabular-nums'],
    },
    totalSpacer: {
        height: 22,
        marginTop: 10,
    },
    bottomRow: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        marginTop: 10,
        gap: 6,
    },
    statusPill: {
        alignSelf: 'flex-start',
        borderRadius: AppleRadius.pill,
        paddingHorizontal: 9,
        paddingVertical: 4,
    },
    statusText: {
        fontSize: 11,
        fontWeight: '700',
    },
    billReqPill: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 4,
        backgroundColor: AppleColors.peachBg,
        borderRadius: AppleRadius.pill,
        paddingHorizontal: 8,
        paddingVertical: 4,
    },
    billReqText: {
        fontSize: 10,
        fontWeight: '800',
        color: AppleColors.peachInk,
    },
    waiterLabel: {
        fontSize: 11,
        fontWeight: '600',
        color: AppleColors.labelTertiary,
        flexShrink: 1,
        textAlign: 'right',
    },
});
