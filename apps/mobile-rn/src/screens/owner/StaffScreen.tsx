import React, { useEffect } from 'react';
import { View, Text, FlatList, TouchableOpacity, StyleSheet } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { Colors, Spacing, FontSize, Radius, Shadows } from '../../constants/theme';
import { useStaffStore } from '../../store/staffStore';
import { useBranchStore } from '../../store/branchStore';
import { StaffMember } from '../../types';

export default function StaffScreen() {
    const selectedBranchId = useBranchStore((s) => s.selectedBranchId);
    const { staff, isLoading, fetchStaff } = useStaffStore();
    const navigation = useNavigation<any>();

    useEffect(() => {
        fetchStaff();
    }, [selectedBranchId]);

    const onDuty = staff.filter((s) => s.isOnDuty && s.isActive);
    const offDuty = staff.filter((s) => !s.isOnDuty && s.isActive);
    const inactive = staff.filter((s) => !s.isActive);

    const renderStaff = ({ item }: { item: StaffMember }) => {
        const displayName = item.name || 'Staff';
        const displayRole = (item.role || 'STAFF').replace(/_/g, ' ');
        return (
        <TouchableOpacity
            style={[styles.card, !item.isActive && styles.cardInactive]}
            onPress={() => navigation.navigate('StaffDetail', { staff: item })}
            activeOpacity={0.75}
        >
            <View style={styles.avatar}>
                <Text style={styles.avatarText}>{displayName.charAt(0).toUpperCase()}</Text>
            </View>
            <View style={styles.info}>
                <Text style={styles.name}>{displayName}</Text>
                <Text style={styles.role}>{displayRole}</Text>
                <Text style={styles.phone}>{item.phone || '—'}</Text>
            </View>
            <View
                style={[
                    styles.dutyBadge,
                    {
                        backgroundColor: !item.isActive
                            ? Colors.gray200
                            : item.isOnDuty
                                ? Colors.success + '18'
                                : Colors.gray100,
                    },
                ]}
            >
                <Text
                    style={[
                        styles.dutyText,
                        {
                            color: !item.isActive
                                ? Colors.textMuted
                                : item.isOnDuty
                                    ? Colors.success
                                    : Colors.textSecondary,
                        },
                    ]}
                >
                    {!item.isActive ? 'Inactive' : item.isOnDuty ? 'On Duty' : 'Off Duty'}
                </Text>
            </View>
        </TouchableOpacity>
        );
    };

    return (
        <View style={styles.container}>
            <View style={styles.header}>
                <Text style={styles.subtitle}>{onDuty.length} on duty · {staff.length} total</Text>
                <View style={styles.headerActions}>
                    <TouchableOpacity style={styles.attendanceBtn} onPress={() => navigation.navigate('Attendance')}>
                        <Text style={styles.attendanceBtnText}>📅</Text>
                    </TouchableOpacity>
                    <TouchableOpacity style={styles.inviteBtn} onPress={() => navigation.navigate('InviteStaff')}>
                        <Text style={styles.inviteBtnText}>+ Invite</Text>
                    </TouchableOpacity>
                </View>
            </View>

            <FlatList
                data={[...onDuty, ...offDuty, ...inactive]}
                renderItem={renderStaff}
                keyExtractor={(item) => item.id}
                contentContainerStyle={{ padding: Spacing.lg, paddingBottom: Spacing.xxxl }}
                refreshing={isLoading}
                onRefresh={fetchStaff}
                ListEmptyComponent={<Text style={styles.empty}>No staff members yet. Tap + Invite.</Text>}
            />
        </View>
    );
}

const styles = StyleSheet.create({
    container: { flex: 1, backgroundColor: Colors.cream },
    header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: Spacing.lg, paddingTop: Spacing.md },
    eyebrow: { fontSize: 10, fontWeight: '700', color: Colors.saffronDark, letterSpacing: 1 },
    title: { fontSize: FontSize.xxl, fontWeight: '800', color: Colors.textPrimary, letterSpacing: -0.6 },
    subtitle: { fontSize: FontSize.xs, color: Colors.textSecondary, marginTop: 2 },
    headerActions: { flexDirection: 'row', alignItems: 'center', gap: Spacing.xs },
    attendanceBtn: { backgroundColor: Colors.white, borderRadius: Radius.full, width: 38, height: 38, justifyContent: 'center', alignItems: 'center', borderWidth: 1, borderColor: Colors.borderLight },
    attendanceBtnText: { fontSize: 17 },
    inviteBtn: { backgroundColor: Colors.saffron, borderRadius: Radius.full, paddingHorizontal: Spacing.lg, paddingVertical: 8, ...Shadows.sm },
    inviteBtnText: { color: Colors.white, fontWeight: '700', fontSize: FontSize.xs },
    card: {
        flexDirection: 'row',
        alignItems: 'center',
        backgroundColor: Colors.white,
        borderRadius: Radius.xl,
        padding: Spacing.lg,
        marginBottom: Spacing.sm,
        borderWidth: 1,
        borderColor: Colors.borderLight,
        ...Shadows.card,
    },
    cardInactive: { opacity: 0.55 },
    avatar: { width: 44, height: 44, borderRadius: 22, backgroundColor: Colors.saffronTint, justifyContent: 'center', alignItems: 'center', marginRight: Spacing.md },
    avatarText: { fontSize: FontSize.md, fontWeight: '800', color: Colors.saffronDark },
    info: { flex: 1 },
    name: { fontSize: FontSize.base, fontWeight: '700', color: Colors.textPrimary },
    role: { fontSize: FontSize.xs, color: Colors.textSecondary, marginTop: 2, fontWeight: '600' },
    phone: { fontSize: FontSize.xs, color: Colors.textMuted, marginTop: 1, fontVariant: ['tabular-nums'] },
    dutyBadge: { borderRadius: Radius.full, paddingHorizontal: Spacing.md, paddingVertical: 4 },
    dutyText: { fontSize: 11, fontWeight: '700' },
    empty: { textAlign: 'center', color: Colors.textMuted, marginTop: 48, fontSize: FontSize.base },
});
