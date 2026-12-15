import React, { useEffect, useMemo, useState } from 'react';
import { View, Text, FlatList, StyleSheet, TouchableOpacity, Alert, Modal } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { Colors, Spacing, FontSize, Radius, Shadows } from '../../constants/theme';
import { useTablesStore } from '../../store/tablesStore';
import { Table } from '../../types';
import ReactNativeHapticFeedback from 'react-native-haptic-feedback';
import QRScanner from '../../components/QRScanner';
import TableCard from '../../components/TableCard';

type TableFilter = 'ALL' | 'AVAILABLE' | 'OCCUPIED' | 'RESERVED';

export default function TablesScreen() {
    const { tables, isLoading, fetchTables, reserveTable, clearTable } = useTablesStore();
    const navigation = useNavigation<any>();
    const [filter, setFilter] = useState<TableFilter>('ALL');
    const [showScanner, setShowScanner] = useState(false);

    useEffect(() => {
        fetchTables();
    }, []);

    const filteredTables = useMemo(() => {
        if (filter === 'ALL') return tables;
        return tables.filter((t) => t.status === filter);
    }, [tables, filter]);

    const handleTablePress = (table: Table) => {
        if (table.status === 'OCCUPIED' && table.currentOrderId) {
            navigation.navigate('OrderScreen', {
                tableId: table.id,
                tableNumber: table.number,
                orderId: table.currentOrderId,
            });
        } else {
            navigation.navigate('OrderScreen', {
                tableId: table.id,
                tableNumber: table.number,
            });
        }
    };

    const handleLongPress = (table: Table) => {
        ReactNativeHapticFeedback.trigger('impactMedium');
        const actions: any[] = [
            {
                text: table.status === 'OCCUPIED' ? 'Add Items to Order' : 'Start New Order',
                onPress: () => handleTablePress(table),
            },
        ];

        if (table.status === 'OCCUPIED' && table.currentOrderId) {
            actions.push({
                text: 'Go to Billing',
                onPress: () => navigation.navigate('Billing', { orderId: table.currentOrderId }),
            });
        }

        if (table.status === 'AVAILABLE') {
            actions.push({
                text: 'Mark Reserved',
                onPress: () => reserveTable(table.id).catch((e) => Alert.alert('Error', e.message)),
            });
        } else {
            actions.push({
                text: 'Mark Available',
                onPress: () => clearTable(table.id).catch((e) => Alert.alert('Error', e.message)),
            });
        }

        actions.push({ text: 'Cancel', style: 'cancel' });
        Alert.alert(`Table ${table.number}`, `${table.capacity} seats · ${table.status}`, actions);
    };

    const handleQRResult = (data: string) => {
        setShowScanner(false);
        let tableNumber: string | null = null;
        try {
            if (data.includes('table')) {
                const url = new URL(data);
                tableNumber = url.searchParams.get('id') || url.searchParams.get('number');
            }
        } catch {
            tableNumber = data.replace(/[^a-zA-Z0-9]/g, '');
        }
        if (!tableNumber) {
            Alert.alert('Invalid QR', 'Could not read a table number from this QR code.');
            return;
        }
        const matched = tables.find(
            (t) => t.number === tableNumber || t.id === tableNumber || `T${t.number}` === tableNumber,
        );
        if (!matched) {
            Alert.alert('Table Not Found', `No table matching "${tableNumber}" was found.`);
            return;
        }
        ReactNativeHapticFeedback.trigger('impactLight');
        handleTablePress(matched);
    };

    const openCount = tables.filter((t) => t.status === 'AVAILABLE').length;
    const occupiedCount = tables.filter((t) => t.status === 'OCCUPIED').length;

    return (
        <View style={styles.container}>
            <View style={styles.header}>
                <Text style={styles.subtitle}>
                    {openCount} available · {occupiedCount} active
                </Text>
                <TouchableOpacity style={styles.qrButton} onPress={() => setShowScanner(true)}>
                    <Text style={styles.qrButtonText}>📷 Scan QR</Text>
                </TouchableOpacity>
            </View>

            <View style={styles.filterRow}>
                {(['ALL', 'AVAILABLE', 'OCCUPIED', 'RESERVED'] as TableFilter[]).map((f) => (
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

            <FlatList
                data={filteredTables}
                numColumns={2}
                columnWrapperStyle={styles.row}
                keyExtractor={(item) => item.id}
                contentContainerStyle={{ padding: Spacing.lg, paddingBottom: Spacing.xxxl }}
                refreshing={isLoading}
                onRefresh={fetchTables}
                renderItem={({ item }) => (
                    <View style={styles.cardWrap}>
                        <TableCard
                            table={item}
                            onPress={handleTablePress}
                            onLongPress={handleLongPress}
                        />
                    </View>
                )}
                ListEmptyComponent={<Text style={styles.empty}>No tables found.</Text>}
            />

            <Modal visible={showScanner} animationType="slide" presentationStyle="fullScreen">
                <QRScanner onScan={handleQRResult} onClose={() => setShowScanner(false)} />
            </Modal>
        </View>
    );
}

const styles = StyleSheet.create({
    container: { flex: 1, backgroundColor: Colors.cream },
    header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: Spacing.lg, paddingTop: Spacing.md },
    eyebrow: { fontSize: 10, fontWeight: '700', color: Colors.saffronDark, letterSpacing: 1 },
    title: { fontSize: FontSize.xxl, fontWeight: '800', color: Colors.textPrimary, letterSpacing: -0.6 },
    subtitle: { fontSize: FontSize.xs, color: Colors.textSecondary, marginTop: 2 },
    qrButton: { backgroundColor: Colors.saffron, borderRadius: Radius.full, paddingHorizontal: Spacing.lg, paddingVertical: 8, ...Shadows.sm },
    qrButtonText: { color: Colors.white, fontWeight: '700', fontSize: FontSize.xs },
    filterRow: { flexDirection: 'row', gap: Spacing.xs, paddingHorizontal: Spacing.lg, marginTop: Spacing.md },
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
    row: { justifyContent: 'space-between' },
    cardWrap: { width: '48.5%', marginBottom: Spacing.md },
    empty: { textAlign: 'center', color: Colors.textMuted, marginTop: 48, fontSize: FontSize.base },
});
