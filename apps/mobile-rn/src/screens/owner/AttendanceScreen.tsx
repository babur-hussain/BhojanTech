import React, { useEffect } from 'react';
import { View, Text, FlatList, TouchableOpacity, StyleSheet } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useNavigation } from '@react-navigation/native';
import { Colors, Spacing, FontSize, Radius, Shadows } from '../../constants/theme';
import { AppleColors } from '../../constants/appleTheme';
import { BackCircleButton } from '../../components/BackCircleButton';
import { useStaffStore } from '../../store/staffStore';
import { AttendanceRecord } from '../../types';

const ATTENDANCE_COLORS: Record<string, string> = {
    PRESENT: Colors.success,
    ABSENT: Colors.error,
    LATE: Colors.warning,
    HALF_DAY: Colors.info,
    HOLIDAY: Colors.gray400,
};

export default function AttendanceScreen() {
    const navigation = useNavigation<any>();
    const {
        attendanceRecords,
        attendanceSummary,
        isLoading,
        fetchTodayAttendance,
        staff,
        fetchStaff,
    } = useStaffStore();

    useEffect(() => {
        fetchTodayAttendance();
        if (staff.length === 0) fetchStaff();
    }, []);

    const presentCount = (attendanceSummary?.present || 0) + (attendanceSummary?.late || 0);
    const absentCount = attendanceSummary?.absent || 0;
    const totalCount = attendanceSummary?.totalStaff ?? staff.length;

    const renderRecord = ({ item }: { item: AttendanceRecord }) => {
        const statusColor = ATTENDANCE_COLORS[item.status] || Colors.gray400;
        const staffName = item.staffName || 'Staff';
        return (
            <View style={styles.card}>
                <View style={styles.cardLeft}>
                    <View style={[styles.avatar, { backgroundColor: statusColor + '18' }]}>
                        <Text style={[styles.avatarText, { color: statusColor }]}>{staffName.charAt(0).toUpperCase()}</Text>
                    </View>
                    <View>
                        <Text style={styles.name}>{staffName}</Text>
                        <Text style={styles.shift}>{item.shift || 'MORNING'} Shift</Text>
                    </View>
                </View>
                <View style={styles.cardRight}>
                    {item.clockInTime ? (
                        <Text style={styles.clockTime}>
                            In: {new Date(item.clockInTime).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}
                        </Text>
                    ) : null}
                    {item.clockOutTime ? (
                        <Text style={styles.clockTime}>
                            Out: {new Date(item.clockOutTime).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}
                        </Text>
                    ) : null}
                    <View style={[styles.statusBadge, { backgroundColor: statusColor + '18' }]}>
                        <Text style={[styles.statusText, { color: statusColor }]}>{item.status}</Text>
                    </View>
                </View>
            </View>
        );
    };

    const canGoBack = navigation.canGoBack();
    const Wrapper: any = canGoBack ? SafeAreaView : View;
    const wrapperProps = canGoBack ? { edges: ['top'] as const } : {};

    return (
        <Wrapper style={styles.container} {...wrapperProps}>
            {canGoBack && (
                <View style={styles.header}>
                    <BackCircleButton onPress={() => navigation.goBack()} />
                    <Text style={styles.title}>Today's Attendance</Text>
                </View>
            )}

            <View style={[styles.summaryRow, !canGoBack && { marginTop: Spacing.md }]}>
                <View style={styles.summaryCard}>
                    <Text style={[styles.summaryValue, { color: Colors.success }]}>{presentCount}</Text>
                    <Text style={styles.summaryLabel}>Present</Text>
                </View>
                <View style={styles.summaryCard}>
                    <Text style={[styles.summaryValue, { color: Colors.error }]}>{absentCount}</Text>
                    <Text style={styles.summaryLabel}>Absent</Text>
                </View>
                <View style={styles.summaryCard}>
                    <Text style={styles.summaryValue}>{totalCount}</Text>
                    <Text style={styles.summaryLabel}>Total Staff</Text>
                </View>
            </View>

            <FlatList
                data={attendanceRecords}
                renderItem={renderRecord}
                keyExtractor={(item) => item.id}
                contentContainerStyle={{ padding: Spacing.lg, paddingBottom: Spacing.xxxl }}
                refreshing={isLoading}
                onRefresh={fetchTodayAttendance}
                ListEmptyComponent={
                    <View style={styles.emptyBox}>
                        <Text style={styles.emptyIcon}>📋</Text>
                        <Text style={styles.emptyText}>No attendance records for today yet.</Text>
                    </View>
                }
            />
        </Wrapper>
    );
}

const styles = StyleSheet.create({
    container: { flex: 1, backgroundColor: AppleColors.canvas },
    header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: Spacing.lg, paddingVertical: Spacing.md, gap: 12 },
    back: { fontSize: FontSize.md, color: Colors.saffronDark, fontWeight: '600', marginRight: Spacing.md },
    title: { fontSize: 19, fontWeight: '800', color: AppleColors.label, letterSpacing: -0.4 },
    summaryRow: { flexDirection: 'row', paddingHorizontal: Spacing.lg, gap: Spacing.sm, marginBottom: Spacing.sm },
    summaryCard: {
        flex: 1,
        backgroundColor: Colors.white,
        borderRadius: Radius.xl,
        padding: Spacing.md,
        alignItems: 'center',
        borderWidth: 1,
        borderColor: Colors.borderLight,
        ...Shadows.card,
    },
    summaryValue: { fontSize: FontSize.xl, fontWeight: '800', color: Colors.textPrimary, fontVariant: ['tabular-nums'] },
    summaryLabel: { fontSize: 11, color: Colors.textSecondary, fontWeight: '600', marginTop: 2 },
    card: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
        backgroundColor: Colors.white,
        borderRadius: Radius.xl,
        padding: Spacing.lg,
        marginBottom: Spacing.sm,
        borderWidth: 1,
        borderColor: Colors.borderLight,
        ...Shadows.card,
    },
    cardLeft: { flexDirection: 'row', alignItems: 'center' },
    avatar: { width: 40, height: 40, borderRadius: 20, justifyContent: 'center', alignItems: 'center', marginRight: Spacing.md },
    avatarText: { fontSize: FontSize.md, fontWeight: '800' },
    name: { fontSize: FontSize.base, fontWeight: '700', color: Colors.textPrimary },
    shift: { fontSize: FontSize.xs, color: Colors.textMuted, marginTop: 2 },
    cardRight: { alignItems: 'flex-end' },
    clockTime: { fontSize: 11, color: Colors.textSecondary, marginBottom: 2, fontVariant: ['tabular-nums'] },
    statusBadge: { borderRadius: Radius.full, paddingHorizontal: 8, paddingVertical: 3, marginTop: 2 },
    statusText: { fontSize: 10, fontWeight: '700' },
    emptyBox: { alignItems: 'center', marginTop: 80 },
    emptyIcon: { fontSize: 44, marginBottom: Spacing.sm },
    emptyText: { fontSize: FontSize.base, color: Colors.textMuted },
});
