import React from 'react';
import { View, Text, TouchableOpacity, StyleSheet } from 'react-native';
import { Colors, Spacing, FontSize, Radius, Shadows } from '../constants/theme';
import { Table } from '../types';

interface TableCardProps {
    table: Table;
    onPress: (table: Table) => void;
    onLongPress?: (table: Table) => void;
}

const STATUS_CONFIG = {
    AVAILABLE: { dot: Colors.tableAvailable, bg: Colors.white, pillBg: Colors.tableAvailable + '16', label: 'Available' },
    OCCUPIED: { dot: Colors.tableOccupied, bg: '#FFF7F6', pillBg: Colors.tableOccupied + '18', label: 'Occupied' },
    RESERVED: { dot: Colors.tableReserved, bg: '#FFFBEB', pillBg: Colors.tableReserved + '18', label: 'Reserved' },
};

function TableCard({ table, onPress, onLongPress }: TableCardProps) {
    const config = STATUS_CONFIG[table.status] || STATUS_CONFIG.AVAILABLE;

    return (
        <TouchableOpacity
            style={[styles.card, { backgroundColor: config.bg }]}
            onPress={() => onPress(table)}
            onLongPress={() => onLongPress?.(table)}
            activeOpacity={0.75}
        >
            <View style={styles.topRow}>
                <Text style={styles.number}>T{table.number}</Text>
                <View style={[styles.dot, { backgroundColor: config.dot }]} />
            </View>
            <Text style={styles.capacity}>{table.capacity} seats</Text>
            <View style={[styles.statusPill, { backgroundColor: config.pillBg }]}>
                <Text style={[styles.statusText, { color: config.dot }]}>{config.label}</Text>
            </View>
        </TouchableOpacity>
    );
}

export default React.memo(TableCard);

const styles = StyleSheet.create({
    card: {
        borderRadius: Radius.xl,
        padding: Spacing.lg,
        borderWidth: 1,
        borderColor: Colors.borderLight,
        ...Shadows.card,
    },
    topRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
    number: { fontSize: FontSize.xl, fontWeight: '800', color: Colors.textPrimary, fontVariant: ['tabular-nums'] },
    dot: { width: 10, height: 10, borderRadius: 5 },
    capacity: { fontSize: FontSize.xs, color: Colors.textMuted, marginTop: 4, fontWeight: '500' },
    statusPill: { alignSelf: 'flex-start', borderRadius: Radius.full, paddingHorizontal: 10, paddingVertical: 4, marginTop: Spacing.md },
    statusText: { fontSize: 11, fontWeight: '700' },
});
