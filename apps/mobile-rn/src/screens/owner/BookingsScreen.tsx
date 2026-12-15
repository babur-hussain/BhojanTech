import React, { useCallback, useEffect, useState } from 'react';
import {
    ActivityIndicator,
    Alert,
    FlatList,
    KeyboardAvoidingView,
    Modal,
    Platform,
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
import { useBranchStore } from '../../store/branchStore';
import { inrFormat } from '../../utils/formatters';

interface Booking {
    _id: string;
    customerName: string;
    customerPhone: string;
    date: string;
    time: string;
    guests?: number;
    status: string;
    category?: string;
    productName?: string;
    totalAmount?: number;
    depositAmount?: number;
    specialRequests?: string;
    tableId?: { number?: string } | null;
}

const BOOKING_FILTERS = ['all', 'pending', 'confirmed', 'seated', 'completed', 'cancelled'] as const;

export default function BookingsScreen() {
    const selectedBranchId = useBranchStore((s) => s.selectedBranchId);
    const [bookings, setBookings] = useState<Booking[]>([]);
    const [statusFilter, setStatusFilter] = useState<(typeof BOOKING_FILTERS)[number]>('all');
    const [loading, setLoading] = useState(true);
    const [refreshing, setRefreshing] = useState(false);

    const [showCreate, setShowCreate] = useState(false);
    const [customerName, setCustomerName] = useState('');
    const [customerPhone, setCustomerPhone] = useState('');
    const [dateStr, setDateStr] = useState(new Date().toISOString().slice(0, 10));
    const [timeStr, setTimeStr] = useState('19:30');
    const [guests, setGuests] = useState('4');
    const [notes, setNotes] = useState('');
    const [saving, setSaving] = useState(false);

    const fetchBookings = useCallback(async () => {
        try {
            const url =
                statusFilter === 'all'
                    ? Endpoints.BOOKINGS
                    : `${Endpoints.BOOKINGS}?status=${statusFilter}`;
            const res = await api<Booking[]>(url);
            setBookings(Array.isArray(res) ? res : []);
        } catch {
            // Retain existing list
        } finally {
            setLoading(false);
        }
    }, [statusFilter]);

    useEffect(() => {
        fetchBookings();
    }, [selectedBranchId, fetchBookings]);

    const onRefresh = async () => {
        setRefreshing(true);
        await fetchBookings();
        setRefreshing(false);
    };

    const handleCreate = async () => {
        if (!customerName.trim() || !customerPhone.trim()) {
            Alert.alert('Required', 'Customer name and phone number are required.');
            return;
        }
        setSaving(true);
        try {
            await api(Endpoints.BOOKINGS, {
                method: 'POST',
                body: {
                    customerName: customerName.trim(),
                    customerPhone: customerPhone.trim(),
                    date: dateStr.trim() || new Date().toISOString().slice(0, 10),
                    time: timeStr.trim() || '19:30',
                    guests: Number(guests) || 2,
                    specialRequests: notes.trim() || undefined,
                },
            });
            ReactNativeHapticFeedback.trigger('notificationSuccess');
            setShowCreate(false);
            setCustomerName('');
            setCustomerPhone('');
            setNotes('');
            fetchBookings();
        } catch (err: any) {
            Alert.alert('Failed', err?.message || 'Could not create booking');
        } finally {
            setSaving(false);
        }
    };

    const updateStatus = async (id: string, nextStatus: string) => {
        try {
            await api(Endpoints.BOOKING_STATUS(id), {
                method: 'PATCH',
                body: { status: nextStatus },
            });
            ReactNativeHapticFeedback.trigger('impactLight');
            fetchBookings();
        } catch (err: any) {
            Alert.alert('Failed', err?.message || 'Could not update booking');
        }
    };

    const statusColor = (status: string) => {
        const s = (status || '').toLowerCase();
        if (s === 'confirmed' || s === 'completed') return Colors.success;
        if (s === 'seated') return Colors.info;
        if (s === 'cancelled') return Colors.error;
        return Colors.saffron;
    };

    return (
        <View style={styles.container}>
            <View style={styles.topPanel}>
                <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    contentContainerStyle={styles.pillsRow}
                >
                    {BOOKING_FILTERS.map((s) => (
                        <TouchableOpacity
                            key={s}
                            style={[styles.pill, statusFilter === s && styles.pillActive]}
                            onPress={() => setStatusFilter(s)}
                        >
                            <Text
                                style={[
                                    styles.pillText,
                                    statusFilter === s && styles.pillTextActive,
                                ]}
                            >
                                {s.toUpperCase()}
                            </Text>
                        </TouchableOpacity>
                    ))}
                </ScrollView>
                <TouchableOpacity style={styles.newBtn} onPress={() => setShowCreate(true)}>
                    <Text style={styles.newBtnText}>+ New</Text>
                </TouchableOpacity>
            </View>

            <FlatList
                data={bookings}
                keyExtractor={(item) => item._id}
                contentContainerStyle={styles.list}
                refreshControl={
                    <RefreshControl
                        refreshing={refreshing || loading}
                        onRefresh={onRefresh}
                        tintColor={Colors.saffron}
                    />
                }
                ListEmptyComponent={
                    !loading ? (
                        <View style={styles.emptyBox}>
                            <Text style={styles.emptyEmoji}>📅</Text>
                            <Text style={styles.emptyTitle}>No reservations found</Text>
                        </View>
                    ) : null
                }
                renderItem={({ item }) => {
                    const color = statusColor(item.status);
                    const dateLabel = item.date
                        ? new Date(item.date).toLocaleDateString('en-IN', {
                              day: 'numeric',
                              month: 'short',
                          })
                        : '—';
                    return (
                        <View style={styles.card}>
                            <View style={styles.cardTop}>
                                <View style={{ flex: 1 }}>
                                    <Text style={styles.name}>{item.customerName}</Text>
                                    <Text style={styles.meta}>
                                        📞 {item.customerPhone} · 👥 {item.guests || 2} guests
                                    </Text>
                                    <Text style={styles.meta}>
                                        🗓️ {dateLabel} at {item.time}
                                        {item.tableId?.number ? ` · Table ${item.tableId.number}` : ''}
                                    </Text>
                                </View>
                                <View style={[styles.badge, { backgroundColor: color + '18' }]}>
                                    <Text style={[styles.badgeText, { color }]}>
                                        {(item.status || 'pending').toUpperCase()}
                                    </Text>
                                </View>
                            </View>

                            {item.totalAmount ? (
                                <Text style={styles.amountNote}>
                                    Est. Total: {inrFormat(item.totalAmount)}
                                    {item.depositAmount ? ` · Advance ${inrFormat(item.depositAmount)}` : ''}
                                </Text>
                            ) : null}

                            {item.specialRequests ? (
                                <Text style={styles.notes}>Note: {item.specialRequests}</Text>
                            ) : null}

                            <View style={styles.actionRow}>
                                {item.status !== 'confirmed' && (
                                    <TouchableOpacity
                                        style={styles.actionChip}
                                        onPress={() => updateStatus(item._id, 'confirmed')}
                                    >
                                        <Text style={styles.actionChipText}>Confirm</Text>
                                    </TouchableOpacity>
                                )}
                                {item.status !== 'seated' && (
                                    <TouchableOpacity
                                        style={styles.actionChip}
                                        onPress={() => updateStatus(item._id, 'seated')}
                                    >
                                        <Text style={styles.actionChipText}>Seat</Text>
                                    </TouchableOpacity>
                                )}
                                {item.status !== 'completed' && (
                                    <TouchableOpacity
                                        style={styles.actionChip}
                                        onPress={() => updateStatus(item._id, 'completed')}
                                    >
                                        <Text style={styles.actionChipText}>Complete</Text>
                                    </TouchableOpacity>
                                )}
                                {item.status !== 'cancelled' && (
                                    <TouchableOpacity
                                        style={[styles.actionChip, styles.cancelChip]}
                                        onPress={() => updateStatus(item._id, 'cancelled')}
                                    >
                                        <Text style={[styles.actionChipText, { color: Colors.error }]}>
                                            Cancel
                                        </Text>
                                    </TouchableOpacity>
                                )}
                            </View>
                        </View>
                    );
                }}
            />

            {/* Create Booking Modal */}
            <Modal
                visible={showCreate}
                transparent
                animationType="slide"
                onRequestClose={() => setShowCreate(false)}
            >
                <KeyboardAvoidingView
                    style={styles.modalOverlay}
                    behavior={Platform.OS === 'ios' ? 'padding' : undefined}
                >
                    <TouchableOpacity
                        style={styles.modalBackdrop}
                        activeOpacity={1}
                        onPress={() => setShowCreate(false)}
                    />
                    <View style={styles.sheet}>
                        <View style={styles.handle} />
                        <Text style={styles.sheetTitle}>New Reservation</Text>

                        <TextInput
                            style={styles.input}
                            placeholder="Customer Name *"
                            placeholderTextColor={Colors.textMuted}
                            value={customerName}
                            onChangeText={setCustomerName}
                        />
                        <TextInput
                            style={styles.input}
                            placeholder="Phone Number *"
                            placeholderTextColor={Colors.textMuted}
                            keyboardType="phone-pad"
                            value={customerPhone}
                            onChangeText={setCustomerPhone}
                        />
                        <View style={styles.rowInputs}>
                            <TextInput
                                style={[styles.input, { flex: 1 }]}
                                placeholder="YYYY-MM-DD"
                                placeholderTextColor={Colors.textMuted}
                                value={dateStr}
                                onChangeText={setDateStr}
                            />
                            <TextInput
                                style={[styles.input, { flex: 1 }]}
                                placeholder="Time (19:30)"
                                placeholderTextColor={Colors.textMuted}
                                value={timeStr}
                                onChangeText={setTimeStr}
                            />
                            <TextInput
                                style={[styles.input, { width: 76 }]}
                                placeholder="Guests"
                                placeholderTextColor={Colors.textMuted}
                                keyboardType="number-pad"
                                value={guests}
                                onChangeText={setGuests}
                            />
                        </View>
                        <TextInput
                            style={styles.input}
                            placeholder="Special requests (window table, birthday...)"
                            placeholderTextColor={Colors.textMuted}
                            value={notes}
                            onChangeText={setNotes}
                        />

                        <TouchableOpacity
                            style={styles.saveBtn}
                            onPress={handleCreate}
                            disabled={saving}
                        >
                            {saving ? (
                                <ActivityIndicator color={Colors.white} />
                            ) : (
                                <Text style={styles.saveBtnText}>Save Reservation</Text>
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
        paddingVertical: Spacing.sm,
        borderBottomWidth: StyleSheet.hairlineWidth,
        borderBottomColor: Colors.borderLight,
        flexDirection: 'row',
        alignItems: 'center',
        gap: Spacing.sm,
    },
    pillsRow: { gap: Spacing.xs },
    pill: {
        paddingHorizontal: 12,
        paddingVertical: 7,
        borderRadius: Radius.full,
        backgroundColor: Colors.gray100,
    },
    pillActive: { backgroundColor: Colors.maroon },
    pillText: { fontSize: 11, fontWeight: '700', color: Colors.textSecondary },
    pillTextActive: { color: Colors.white },
    newBtn: {
        backgroundColor: Colors.saffron,
        paddingHorizontal: 14,
        paddingVertical: 8,
        borderRadius: Radius.full,
    },
    newBtnText: { color: Colors.white, fontWeight: '700', fontSize: FontSize.xs },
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
    badge: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: Radius.full },
    badgeText: { fontSize: 10, fontWeight: '800' },
    amountNote: {
        fontSize: FontSize.xs,
        fontWeight: '700',
        color: Colors.maroon,
        marginTop: Spacing.sm,
    },
    notes: { fontSize: FontSize.xs, color: Colors.textMuted, marginTop: 4, fontStyle: 'italic' },
    actionRow: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.xs, marginTop: Spacing.md },
    actionChip: {
        paddingHorizontal: 12,
        paddingVertical: 6,
        borderRadius: Radius.lg,
        backgroundColor: Colors.gray100,
    },
    cancelChip: { backgroundColor: Colors.error + '12' },
    actionChipText: { fontSize: FontSize.xs, fontWeight: '700', color: Colors.textPrimary },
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
    sheetTitle: { fontSize: FontSize.xl, fontWeight: '800', color: Colors.textPrimary, marginBottom: 4 },
    input: {
        backgroundColor: Colors.gray100,
        borderRadius: Radius.lg,
        paddingHorizontal: Spacing.md,
        paddingVertical: 12,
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
