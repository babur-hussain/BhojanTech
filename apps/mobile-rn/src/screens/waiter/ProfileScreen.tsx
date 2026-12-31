import React, { useCallback, useEffect, useState } from 'react';
import {
    ActivityIndicator,
    Alert,
    RefreshControl,
    ScrollView,
    StyleSheet,
    Text,
    TouchableOpacity,
    View,
} from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import ReactNativeHapticFeedback from 'react-native-haptic-feedback';
import { Spacing } from '../../constants/theme';
import { AppleColors, AppleRadius, AppleShadows } from '../../constants/appleTheme';
import { AppIcon } from '../../components/AppIcon';
import { useAuthStore } from '../../store/authStore';
import { useStaffStore } from '../../store/staffStore';
import { useAuth } from '../../hooks/useAuth';
import { formatOutletTime, inrFormat } from '../../utils/formatters';

export default function ProfileScreen() {
    const user = useAuthStore((s) => s.user);
    const { logout } = useAuth();
    const {
        myStaff,
        isClockedIn,
        myStaffId,
        attendanceStatus,
        todayStats,
        resolveMyStaffRecord,
        clockIn,
        clockOut,
        fetchMyStats,
    } = useStaffStore();
    const [clockLoading, setClockLoading] = useState(false);
    const [refreshing, setRefreshing] = useState(false);

    const loadProfile = useCallback(async () => {
        if (!user?.id) return;
        await resolveMyStaffRecord({
            phoneNumber: user.phoneNumber,
            email: user.email,
            name: user.name,
        });
        await fetchMyStats(user.id);
    }, [user?.id, user?.phoneNumber, user?.email, user?.name, resolveMyStaffRecord, fetchMyStats]);

    useEffect(() => {
        loadProfile();
    }, [loadProfile]);

    useFocusEffect(
        useCallback(() => {
            loadProfile();
        }, [loadProfile]),
    );

    const onRefresh = async () => {
        setRefreshing(true);
        try {
            await loadProfile();
        } finally {
            setRefreshing(false);
        }
    };

    const handleClockToggle = async () => {
        if (!myStaffId) {
            Alert.alert(
                'Staff Profile Missing',
                'Ask your manager to link your phone number in Staff Management.',
            );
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
            await loadProfile();
        } catch (e: any) {
            Alert.alert('Error', e?.message || 'Could not update shift status');
        } finally {
            setClockLoading(false);
        }
    };

    const displayName = myStaff?.name || user?.name || user?.email || 'Staff Member';
    const roleLabel = (myStaff?.designation || user?.role || '').replace('_', ' ');

    return (
        <ScrollView
            style={styles.container}
            contentContainerStyle={styles.content}
            refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
        >
            <View style={styles.avatarSection}>
                <View style={styles.avatar}>
                    <Text style={styles.avatarText}>{displayName.charAt(0).toUpperCase()}</Text>
                </View>
                <Text style={styles.name}>{displayName}</Text>
                <View style={styles.roleBadge}>
                    <Text style={styles.role}>{roleLabel}</Text>
                </View>
            </View>

            <View style={styles.card}>
                <View style={styles.infoRow}>
                    <View style={styles.labelWithIcon}>
                        <AppIcon
                            name={user?.phoneNumber ? 'phone' : 'mail'}
                            size={15}
                            color={AppleColors.labelSecondary}
                            strokeWidth={2}
                        />
                        <Text style={styles.infoLabel}>Contact</Text>
                    </View>
                    <Text style={styles.infoValue}>
                        {myStaff?.phone || user?.phoneNumber || user?.email || '—'}
                    </Text>
                </View>

                <View style={[styles.infoRow, !attendanceStatus?.clockInTime && styles.lastRow]}>
                    <View style={styles.labelWithIcon}>
                        <AppIcon
                            name="attendance"
                            size={15}
                            color={AppleColors.labelSecondary}
                            strokeWidth={2}
                        />
                        <Text style={styles.infoLabel}>Duty Status</Text>
                    </View>
                    <View
                        style={[
                            styles.dutyPill,
                            { backgroundColor: isClockedIn ? AppleColors.mintBg : AppleColors.slateBg },
                        ]}
                    >
                        <View
                            style={[
                                styles.dutyDot,
                                {
                                    backgroundColor: isClockedIn
                                        ? AppleColors.green
                                        : AppleColors.labelTertiary,
                                },
                            ]}
                        />
                        <Text
                            style={[
                                styles.dutyText,
                                {
                                    color: isClockedIn
                                        ? AppleColors.mintInk
                                        : AppleColors.labelSecondary,
                                },
                            ]}
                        >
                            {isClockedIn ? 'On Duty' : 'Off Duty'}
                        </Text>
                    </View>
                </View>

                {attendanceStatus?.clockInTime ? (
                    <View style={[styles.infoRow, styles.lastRow]}>
                        <View style={styles.labelWithIcon}>
                            <AppIcon
                                name="clock_in"
                                size={15}
                                color={AppleColors.labelSecondary}
                                strokeWidth={2}
                            />
                            <Text style={styles.infoLabel}>Clocked In</Text>
                        </View>
                        <Text style={styles.infoValue}>
                            {formatOutletTime(attendanceStatus.clockInTime)}
                        </Text>
                    </View>
                ) : null}
            </View>

            <View style={styles.card}>
                <Text style={styles.statsTitle}>Today's Shift Summary</Text>
                <View style={styles.statsRow}>
                    <View style={styles.statBox}>
                        <Text style={styles.statValue}>{todayStats?.ordersHandled ?? 0}</Text>
                        <Text style={styles.statLabel}>Orders Handled</Text>
                    </View>
                    <View style={styles.statBox}>
                        <Text style={styles.statValue}>
                            {inrFormat(todayStats?.revenueGenerated || 0)}
                        </Text>
                        <Text style={styles.statLabel}>Revenue Generated</Text>
                    </View>
                </View>
            </View>

            <TouchableOpacity
                style={[styles.clockBtn, isClockedIn && styles.clockBtnOut]}
                onPress={handleClockToggle}
                disabled={clockLoading}
                activeOpacity={0.85}
            >
                {clockLoading ? (
                    <ActivityIndicator color="#FFFFFF" />
                ) : (
                    <>
                        <AppIcon
                            name={isClockedIn ? 'clock_out' : 'clock_in'}
                            size={18}
                            color="#FFFFFF"
                            strokeWidth={2.2}
                        />
                        <Text style={styles.clockBtnText}>
                            {isClockedIn ? 'Clock Out' : 'Clock In'}
                        </Text>
                    </>
                )}
            </TouchableOpacity>

            <TouchableOpacity style={styles.logoutBtn} onPress={logout} activeOpacity={0.8}>
                <AppIcon name="clock_out" size={16} color={AppleColors.red} strokeWidth={2.1} />
                <Text style={styles.logoutText}>Sign Out</Text>
            </TouchableOpacity>
        </ScrollView>
    );
}

const styles = StyleSheet.create({
    container: { flex: 1, backgroundColor: AppleColors.canvas },
    content: { padding: Spacing.lg, paddingBottom: 40 },
    avatarSection: { alignItems: 'center', marginTop: 12, marginBottom: 20 },
    avatar: {
        width: 80,
        height: 80,
        borderRadius: 40,
        backgroundColor: AppleColors.skyBg,
        justifyContent: 'center',
        alignItems: 'center',
        marginBottom: 12,
        borderWidth: 1,
        borderColor: 'rgba(22, 119, 255, 0.2)',
        ...AppleShadows.card,
    },
    avatarText: { fontSize: 32, fontWeight: '800', color: AppleColors.blueVibrant },
    name: {
        fontSize: 22,
        fontWeight: '800',
        color: AppleColors.label,
        letterSpacing: -0.4,
    },
    roleBadge: {
        marginTop: 6,
        backgroundColor: AppleColors.surface,
        borderRadius: AppleRadius.pill,
        paddingHorizontal: 12,
        paddingVertical: 4,
        borderWidth: 1,
        borderColor: AppleColors.borderSoft,
    },
    role: { fontSize: 11, color: AppleColors.labelSecondary, fontWeight: '700' },
    card: {
        backgroundColor: AppleColors.surface,
        borderRadius: AppleRadius.card,
        padding: 16,
        marginBottom: 14,
        borderWidth: 1,
        borderColor: AppleColors.borderSoft,
        ...AppleShadows.card,
    },
    infoRow: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
        paddingVertical: 11,
        borderBottomWidth: StyleSheet.hairlineWidth,
        borderBottomColor: AppleColors.hairline,
    },
    lastRow: { borderBottomWidth: 0 },
    labelWithIcon: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    infoLabel: { fontSize: 14, color: AppleColors.labelSecondary, fontWeight: '500' },
    infoValue: { fontSize: 14, fontWeight: '700', color: AppleColors.label },
    dutyPill: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        borderRadius: AppleRadius.pill,
        paddingHorizontal: 10,
        paddingVertical: 4,
    },
    dutyDot: { width: 7, height: 7, borderRadius: 3.5 },
    dutyText: { fontSize: 12, fontWeight: '700' },
    statsTitle: {
        fontSize: 11,
        fontWeight: '700',
        color: AppleColors.labelSecondary,
        textTransform: 'uppercase',
        letterSpacing: 0.6,
        marginBottom: 12,
    },
    statsRow: { flexDirection: 'row', gap: 10 },
    statBox: {
        flex: 1,
        alignItems: 'center',
        backgroundColor: AppleColors.surfaceSecondary,
        borderRadius: AppleRadius.squircle,
        padding: 14,
    },
    statValue: {
        fontSize: 22,
        fontWeight: '800',
        color: AppleColors.label,
        fontVariant: ['tabular-nums'],
    },
    statLabel: {
        fontSize: 11,
        color: AppleColors.labelSecondary,
        marginTop: 3,
        fontWeight: '600',
    },
    clockBtn: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 8,
        backgroundColor: AppleColors.blueVibrant,
        borderRadius: AppleRadius.squircle,
        paddingVertical: 15,
        marginBottom: 12,
        ...AppleShadows.heroBlue,
    },
    clockBtnOut: {
        backgroundColor: AppleColors.amber,
        shadowColor: AppleColors.amber,
    },
    clockBtnText: { color: '#FFFFFF', fontSize: 16, fontWeight: '700' },
    logoutBtn: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 7,
        backgroundColor: AppleColors.surface,
        borderRadius: AppleRadius.squircle,
        paddingVertical: 15,
        borderWidth: 1,
        borderColor: 'rgba(255, 59, 48, 0.25)',
    },
    logoutText: { color: AppleColors.red, fontSize: 15, fontWeight: '700' },
});
