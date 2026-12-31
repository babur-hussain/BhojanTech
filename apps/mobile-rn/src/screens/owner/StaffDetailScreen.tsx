import React, { useEffect } from 'react';
import { View, Text, ScrollView, TouchableOpacity, StyleSheet, Alert } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useNavigation, useRoute } from '@react-navigation/native';
import { Colors, Spacing, FontSize, Radius, Shadows } from '../../constants/theme';
import { AppleColors } from '../../constants/appleTheme';
import { BackCircleButton } from '../../components/BackCircleButton';
import { useStaffStore } from '../../store/staffStore';
import { StaffMember } from '../../types';
import { inrFormat } from '../../utils/formatters';
import ReactNativeHapticFeedback from 'react-native-haptic-feedback';

const ATTENDANCE_COLORS: Record<string, string> = {
    PRESENT: Colors.success,
    ABSENT: Colors.error,
    LATE: Colors.warning,
    HALF_DAY: Colors.info,
    HOLIDAY: Colors.gray400,
};

export default function StaffDetailScreen() {
    const route = useRoute<any>();
    const navigation = useNavigation<any>();
    const { staff: staffMember } = route.params as { staff: StaffMember };
    const {
        attendanceRecords,
        performanceData,
        fetchAttendanceHistory,
        fetchPerformance,
        toggleStaffActive,
    } = useStaffStore();

    useEffect(() => {
        const now = new Date();
        const ym = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
        fetchAttendanceHistory(staffMember.id, ym);
        fetchPerformance(ym);
    }, [staffMember.id]);

    const perf = performanceData.find(
        (p) =>
            p.staffId === staffMember.id ||
            p.staffName?.toLowerCase() === staffMember.name?.toLowerCase(),
    );
    const myAttendance = attendanceRecords.filter((r) => r.staffId === staffMember.id);
    const presentDays = myAttendance.filter((r) => r.status === 'PRESENT' || r.status === 'LATE').length;

    const handleToggleActive = () => {
        const action = staffMember.isActive ? 'Deactivate' : 'Activate';
        Alert.alert(`${action} Staff`, `${action} ${staffMember.name}?`, [
            { text: 'Cancel', style: 'cancel' },
            {
                text: action,
                style: staffMember.isActive ? 'destructive' : 'default',
                onPress: async () => {
                    try {
                        await toggleStaffActive(staffMember.id, !staffMember.isActive);
                        ReactNativeHapticFeedback.trigger('impactMedium');
                        navigation.goBack();
                    } catch (e: any) {
                        Alert.alert('Error', e.message);
                    }
                },
            },
        ]);
    };

    return (
        <SafeAreaView style={styles.container} edges={['top']}>
            <View style={styles.header}>
                <BackCircleButton onPress={() => navigation.goBack()} />
                <Text style={styles.title}>Staff Detail</Text>
            </View>

            <ScrollView contentContainerStyle={styles.scroll}>
                <View style={styles.profileCard}>
                    <View style={styles.avatar}>
                        <Text style={styles.avatarText}>{staffMember.name.charAt(0).toUpperCase()}</Text>
                    </View>
                    <Text style={styles.name}>{staffMember.name}</Text>
                    <Text style={styles.role}>{staffMember.role.replace('_', ' ')}</Text>
                    <View style={styles.metaRow}>
                        <Text style={styles.metaItem}>📱 {staffMember.phone}</Text>
                        <View
                            style={[
                                styles.activeBadge,
                                { backgroundColor: staffMember.isActive ? Colors.success + '18' : Colors.error + '18' },
                            ]}
                        >
                            <Text style={[styles.activeText, { color: staffMember.isActive ? Colors.success : Colors.error }]}>
                                {staffMember.isActive ? 'Active' : 'Inactive'}
                            </Text>
                        </View>
                    </View>
                    <View style={[styles.dutyIndicator, { backgroundColor: staffMember.isOnDuty ? Colors.success + '16' : Colors.cream }]}>
                        <Text style={{ color: staffMember.isOnDuty ? Colors.success : Colors.textSecondary, fontWeight: '700', fontSize: FontSize.xs }}>
                            {staffMember.isOnDuty ? '● Currently On Duty' : '○ Off Duty'}
                        </Text>
                    </View>
                </View>

                <View style={styles.sectionCard}>
                    <Text style={styles.sectionTitle}>This Month's Performance</Text>
                    <View style={styles.statsGrid}>
                        <View style={styles.statBox}>
                            <Text style={styles.statValue}>{perf?.ordersHandled ?? 0}</Text>
                            <Text style={styles.statLabel}>Orders</Text>
                        </View>
                        <View style={styles.statBox}>
                            <Text style={styles.statValue}>{inrFormat(perf?.totalRevenue || 0)}</Text>
                            <Text style={styles.statLabel}>Revenue</Text>
                        </View>
                        <View style={styles.statBox}>
                            <Text style={styles.statValue}>{inrFormat(perf?.avgOrderValue || 0)}</Text>
                            <Text style={styles.statLabel}>Avg Order</Text>
                        </View>
                    </View>
                </View>

                <View style={styles.sectionCard}>
                    <Text style={styles.sectionTitle}>Attendance ({presentDays} present this month)</Text>
                    {myAttendance.length > 0 ? (
                        myAttendance.slice(0, 12).map((rec) => {
                            const c = ATTENDANCE_COLORS[rec.status] || Colors.gray400;
                            return (
                                <View key={rec.id} style={styles.attendanceRow}>
                                    <Text style={styles.attendanceDate}>{rec.date}</Text>
                                    <Text style={styles.attendanceShift}>{rec.shift}</Text>
                                    <View style={[styles.attendanceBadge, { backgroundColor: c + '18' }]}>
                                        <Text style={[styles.attendanceStatus, { color: c }]}>{rec.status}</Text>
                                    </View>
                                </View>
                            );
                        })
                    ) : (
                        <Text style={styles.noData}>No attendance records this month.</Text>
                    )}
                </View>

                <TouchableOpacity
                    style={[styles.actionBtn, { borderColor: staffMember.isActive ? Colors.error : Colors.success }]}
                    onPress={handleToggleActive}
                >
                    <Text style={[styles.actionBtnText, { color: staffMember.isActive ? Colors.error : Colors.success }]}>
                        {staffMember.isActive ? 'Deactivate Staff Member' : 'Activate Staff Member'}
                    </Text>
                </TouchableOpacity>
            </ScrollView>
        </SafeAreaView>
    );
}

const styles = StyleSheet.create({
    container: { flex: 1, backgroundColor: AppleColors.canvas },
    header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: Spacing.lg, paddingVertical: Spacing.md, gap: 12 },
    back: { fontSize: FontSize.md, color: Colors.saffronDark, fontWeight: '600', marginRight: Spacing.md },
    title: { fontSize: 19, fontWeight: '800', color: AppleColors.label, letterSpacing: -0.4 },
    scroll: { padding: Spacing.lg, paddingBottom: Spacing.xxxl },
    profileCard: {
        backgroundColor: Colors.white,
        borderRadius: Radius.xxl,
        padding: Spacing.xxl,
        alignItems: 'center',
        marginBottom: Spacing.md,
        borderWidth: 1,
        borderColor: Colors.borderLight,
        ...Shadows.card,
    },
    avatar: { width: 72, height: 72, borderRadius: 36, backgroundColor: Colors.saffronTint, justifyContent: 'center', alignItems: 'center', marginBottom: Spacing.md },
    avatarText: { fontSize: FontSize.xxl, fontWeight: '800', color: Colors.saffronDark },
    name: { fontSize: FontSize.xl, fontWeight: '800', color: Colors.textPrimary },
    role: { fontSize: FontSize.xs, color: Colors.textSecondary, marginTop: 2, fontWeight: '600' },
    metaRow: { flexDirection: 'row', alignItems: 'center', marginTop: Spacing.md, gap: Spacing.sm },
    metaItem: { fontSize: FontSize.sm, color: Colors.textSecondary, fontVariant: ['tabular-nums'] },
    activeBadge: { borderRadius: Radius.full, paddingHorizontal: Spacing.md, paddingVertical: 3 },
    activeText: { fontSize: 11, fontWeight: '700' },
    dutyIndicator: { marginTop: Spacing.md, paddingVertical: 6, paddingHorizontal: Spacing.lg, borderRadius: Radius.full },
    sectionCard: {
        backgroundColor: Colors.white,
        borderRadius: Radius.xl,
        padding: Spacing.lg,
        marginBottom: Spacing.md,
        borderWidth: 1,
        borderColor: Colors.borderLight,
        ...Shadows.card,
    },
    sectionTitle: { fontSize: FontSize.md, fontWeight: '700', color: Colors.textPrimary, marginBottom: Spacing.md },
    statsGrid: { flexDirection: 'row', gap: Spacing.sm },
    statBox: { flex: 1, alignItems: 'center', padding: Spacing.md, backgroundColor: Colors.cream, borderRadius: Radius.lg },
    statValue: { fontSize: FontSize.md, fontWeight: '800', color: Colors.maroon, fontVariant: ['tabular-nums'] },
    statLabel: { fontSize: 11, color: Colors.textSecondary, marginTop: 2 },
    attendanceRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: Spacing.sm, borderBottomWidth: 1, borderBottomColor: Colors.borderLight },
    attendanceDate: { fontSize: FontSize.sm, color: Colors.textPrimary, fontWeight: '500', flex: 1, fontVariant: ['tabular-nums'] },
    attendanceShift: { fontSize: FontSize.xs, color: Colors.textMuted, flex: 1, textAlign: 'center' },
    attendanceBadge: { borderRadius: Radius.full, paddingHorizontal: Spacing.sm, paddingVertical: 2 },
    attendanceStatus: { fontSize: 10, fontWeight: '700' },
    noData: { fontSize: FontSize.sm, color: Colors.textMuted, textAlign: 'center', paddingVertical: Spacing.md },
    actionBtn: { borderWidth: 1.5, borderRadius: Radius.lg, paddingVertical: Spacing.lg, alignItems: 'center', backgroundColor: Colors.white },
    actionBtnText: { fontSize: FontSize.base, fontWeight: '700' },
});
