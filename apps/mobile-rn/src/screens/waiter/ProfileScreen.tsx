import React, { useEffect, useState } from 'react';
import { View, Text, TouchableOpacity, StyleSheet, Alert, ActivityIndicator } from 'react-native';
import { Colors, Spacing, FontSize, Radius, Shadows } from '../../constants/theme';
import { useAuthStore } from '../../store/authStore';
import { useStaffStore } from '../../store/staffStore';
import { useAuth } from '../../hooks/useAuth';
import { inrFormat } from '../../utils/formatters';
import ReactNativeHapticFeedback from 'react-native-haptic-feedback';

export default function ProfileScreen() {
    const user = useAuthStore((s) => s.user);
    const { logout } = useAuth();
    const {
        isClockedIn,
        myStaffId,
        todayStats,
        resolveMyStaffRecord,
        clockIn,
        clockOut,
        fetchMyStats,
    } = useStaffStore();
    const [clockLoading, setClockLoading] = useState(false);

    useEffect(() => {
        if (user?.id) {
            fetchMyStats(user.id);
            resolveMyStaffRecord({
                phoneNumber: user.phoneNumber,
                email: user.email,
                name: user.name,
            });
        }
    }, [user?.id]);

    const handleClockToggle = async () => {
        if (!myStaffId) {
            Alert.alert('Staff Profile Missing', 'Ask your manager to link your phone number in Staff Management.');
            return;
        }
        setClockLoading(true);
        try {
            if (isClockedIn) {
                await clockOut(myStaffId);
                ReactNativeHapticFeedback.trigger('notificationWarning');
                Alert.alert('Clocked Out', 'See you next shift!');
            } else {
                await clockIn(myStaffId);
                ReactNativeHapticFeedback.trigger('notificationSuccess');
                Alert.alert('Clocked In', 'Your shift has started.');
            }
        } catch (e: any) {
            Alert.alert('Error', e?.message || 'Could not update shift status');
        } finally {
            setClockLoading(false);
        }
    };

    const displayName = user?.name || user?.email || 'Staff Member';

    return (
        <View style={styles.container}>
            <View style={styles.avatarSection}>
                <View style={styles.avatar}>
                    <Text style={styles.avatarText}>{displayName.charAt(0).toUpperCase()}</Text>
                </View>
                <Text style={styles.name}>{displayName}</Text>
                <View style={styles.roleBadge}>
                    <Text style={styles.role}>{user?.role?.replace('_', ' ') || ''}</Text>
                </View>
            </View>

            <View style={styles.card}>
                <View style={styles.infoRow}>
                    <Text style={styles.infoLabel}>Contact</Text>
                    <Text style={styles.infoValue}>{user?.phoneNumber || user?.email || '—'}</Text>
                </View>
                <View style={[styles.infoRow, styles.lastRow]}>
                    <Text style={styles.infoLabel}>Duty Status</Text>
                    <Text style={[styles.infoValue, { color: isClockedIn ? Colors.success : Colors.textMuted }]}>
                        {isClockedIn ? '● On Duty' : '○ Off Duty'}
                    </Text>
                </View>
            </View>

            <View style={styles.card}>
                <Text style={styles.statsTitle}>Today's Performance</Text>
                <View style={styles.statsRow}>
                    <View style={styles.statBox}>
                        <Text style={styles.statValue}>{todayStats?.ordersHandled ?? 0}</Text>
                        <Text style={styles.statLabel}>Orders</Text>
                    </View>
                    <View style={styles.statBox}>
                        <Text style={styles.statValue}>
                            {todayStats ? inrFormat(todayStats.revenueGenerated) : '₹0'}
                        </Text>
                        <Text style={styles.statLabel}>Revenue</Text>
                    </View>
                </View>
            </View>

            <TouchableOpacity
                style={[styles.clockBtn, isClockedIn && styles.clockBtnOut]}
                onPress={handleClockToggle}
                disabled={clockLoading}
            >
                {clockLoading ? (
                    <ActivityIndicator color={Colors.white} />
                ) : (
                    <Text style={styles.clockBtnText}>
                        {isClockedIn ? 'Clock Out' : 'Clock In'}
                    </Text>
                )}
            </TouchableOpacity>

            <TouchableOpacity style={styles.logoutBtn} onPress={logout}>
                <Text style={styles.logoutText}>Sign Out</Text>
            </TouchableOpacity>
        </View>
    );
}

const styles = StyleSheet.create({
    container: { flex: 1, backgroundColor: Colors.cream, padding: Spacing.lg },
    avatarSection: { alignItems: 'center', marginTop: Spacing.xl, marginBottom: Spacing.xl },
    avatar: { width: 80, height: 80, borderRadius: 40, backgroundColor: Colors.saffronTint, justifyContent: 'center', alignItems: 'center', marginBottom: Spacing.md, ...Shadows.sm },
    avatarText: { fontSize: FontSize.xxxl, fontWeight: '800', color: Colors.saffronDark },
    name: { fontSize: FontSize.xl, fontWeight: '800', color: Colors.textPrimary },
    roleBadge: { marginTop: 6, backgroundColor: Colors.maroon + '14', borderRadius: Radius.full, paddingHorizontal: 12, paddingVertical: 4 },
    role: { fontSize: 11, color: Colors.maroon, fontWeight: '700' },
    card: {
        backgroundColor: Colors.white,
        borderRadius: Radius.xl,
        padding: Spacing.lg,
        marginBottom: Spacing.md,
        borderWidth: 1,
        borderColor: Colors.borderLight,
        ...Shadows.card,
    },
    infoRow: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: Spacing.sm, borderBottomWidth: 1, borderBottomColor: Colors.borderLight },
    lastRow: { borderBottomWidth: 0 },
    infoLabel: { fontSize: FontSize.sm, color: Colors.textSecondary },
    infoValue: { fontSize: FontSize.sm, fontWeight: '700', color: Colors.textPrimary },
    statsTitle: { fontSize: FontSize.xs, fontWeight: '700', color: Colors.textSecondary, textTransform: 'uppercase', letterSpacing: 0.6, marginBottom: Spacing.md },
    statsRow: { flexDirection: 'row', gap: Spacing.sm },
    statBox: { flex: 1, alignItems: 'center', backgroundColor: Colors.cream, borderRadius: Radius.lg, padding: Spacing.md },
    statValue: { fontSize: FontSize.xl, fontWeight: '800', color: Colors.maroon, fontVariant: ['tabular-nums'] },
    statLabel: { fontSize: FontSize.xs, color: Colors.textSecondary, marginTop: 2 },
    clockBtn: { backgroundColor: Colors.saffron, borderRadius: Radius.lg, paddingVertical: Spacing.lg, alignItems: 'center', marginBottom: Spacing.md, ...Shadows.sm },
    clockBtnOut: { backgroundColor: Colors.warning },
    clockBtnText: { color: Colors.white, fontSize: FontSize.md, fontWeight: '700' },
    logoutBtn: { backgroundColor: Colors.white, borderRadius: Radius.lg, paddingVertical: Spacing.lg, alignItems: 'center', borderWidth: 1, borderColor: Colors.error + '40' },
    logoutText: { color: Colors.error, fontSize: FontSize.md, fontWeight: '700' },
});
