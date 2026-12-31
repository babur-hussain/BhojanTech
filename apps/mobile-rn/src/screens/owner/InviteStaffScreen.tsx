import React, { useState } from 'react';
import { View, Text, TextInput, TouchableOpacity, StyleSheet, Alert, ScrollView } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useNavigation } from '@react-navigation/native';
import { Colors, Spacing, FontSize, Radius, Shadows } from '../../constants/theme';
import { AppleColors } from '../../constants/appleTheme';
import { BackCircleButton } from '../../components/BackCircleButton';
import { useStaffStore } from '../../store/staffStore';
import { isValidGlobalPhone } from '../../utils/validators';
import ReactNativeHapticFeedback from 'react-native-haptic-feedback';

const ROLES: Array<{ key: string; label: string; emoji: string }> = [
    { key: 'WAITER', label: 'Waiter', emoji: '🍽️' },
    { key: 'KITCHEN_STAFF', label: 'Kitchen', emoji: '👨‍🍳' },
    { key: 'MANAGER', label: 'Manager', emoji: '👔' },
];

export default function InviteStaffScreen() {
    const navigation = useNavigation<any>();
    const { inviteStaff } = useStaffStore();
    const [name, setName] = useState('');
    const [phone, setPhone] = useState('');
    const [role, setRole] = useState('WAITER');
    const [loading, setLoading] = useState(false);

    const handleInvite = async () => {
        if (!name.trim()) {
            Alert.alert('Required', 'Full name is required.');
            return;
        }
        const trimmed = phone.trim();
        const digits = trimmed.replace(/\D/g, '');
        if (!isValidGlobalPhone(digits)) {
            Alert.alert('Invalid Number', 'Enter a valid mobile number (with optional country code e.g. +1 or +91).');
            return;
        }
        const formatted = trimmed.startsWith('+') ? `+${digits}` : digits;

        setLoading(true);
        try {
            await inviteStaff(name.trim(), formatted, role);
            ReactNativeHapticFeedback.trigger('notificationSuccess');
            Alert.alert('Invite Sent', `${name.trim()} has been invited as ${role.replace('_', ' ')}.`, [
                { text: 'OK', onPress: () => navigation.goBack() },
            ]);
        } catch (e: any) {
            Alert.alert('Error', e.message || 'Could not send invite');
        } finally {
            setLoading(false);
        }
    };

    return (
        <SafeAreaView style={styles.container} edges={['top']}>
            <View style={styles.header}>
                <BackCircleButton onPress={() => navigation.goBack()} />
                <Text style={styles.title}>Invite Staff</Text>
            </View>

            <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
                <View style={styles.card}>
                    <Text style={styles.label}>Full Name</Text>
                    <TextInput
                        style={styles.input}
                        value={name}
                        onChangeText={setName}
                        placeholder="e.g. Rajesh Kumar"
                        placeholderTextColor={Colors.textMuted}
                    />

                    <Text style={styles.label}>Phone Number (include +country code for global)</Text>
                    <View style={styles.phoneRow}>
                        <TextInput
                            style={[styles.phoneInput, { flex: 1 }]}
                            value={phone}
                            onChangeText={setPhone}
                            placeholder="+1 415 555 0192 or 9876543210"
                            placeholderTextColor={Colors.textMuted}
                            keyboardType="phone-pad"
                            maxLength={18}
                        />
                    </View>

                    <Text style={styles.label}>Role</Text>
                    <View style={styles.roleRow}>
                        {ROLES.map((r) => (
                            <TouchableOpacity
                                key={r.key}
                                style={[styles.roleCard, role === r.key && styles.roleCardActive]}
                                onPress={() => setRole(r.key)}
                            >
                                <Text style={styles.roleEmoji}>{r.emoji}</Text>
                                <Text style={[styles.roleLabel, role === r.key && styles.roleLabelActive]}>
                                    {r.label}
                                </Text>
                            </TouchableOpacity>
                        ))}
                    </View>

                    <View style={styles.infoBox}>
                        <Text style={styles.infoText}>
                            📲 A WhatsApp invite will be sent with a deep link so your staff member can sign in using their mobile number.
                        </Text>
                    </View>

                    <TouchableOpacity
                        style={[styles.inviteBtn, loading && { opacity: 0.6 }]}
                        onPress={handleInvite}
                        disabled={loading}
                    >
                        <Text style={styles.inviteBtnText}>{loading ? 'Sending Invite...' : 'Send Invite'}</Text>
                    </TouchableOpacity>
                </View>
            </ScrollView>
        </SafeAreaView>
    );
}

const styles = StyleSheet.create({
    container: { flex: 1, backgroundColor: AppleColors.canvas },
    header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: Spacing.lg, paddingVertical: Spacing.md, gap: 12 },
    back: { fontSize: FontSize.md, color: Colors.saffronDark, fontWeight: '600', marginRight: Spacing.md },
    title: { fontSize: 19, fontWeight: '800', color: AppleColors.label, letterSpacing: -0.4 },
    scroll: { padding: Spacing.lg },
    card: {
        backgroundColor: Colors.white,
        borderRadius: Radius.xxl,
        padding: Spacing.xxl,
        borderWidth: 1,
        borderColor: Colors.borderLight,
        ...Shadows.card,
    },
    label: { fontSize: FontSize.xs, fontWeight: '700', color: Colors.textSecondary, textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: Spacing.xs, marginTop: Spacing.md },
    input: { backgroundColor: Colors.cream, borderRadius: Radius.lg, paddingHorizontal: Spacing.lg, paddingVertical: Spacing.md, fontSize: FontSize.base, color: Colors.textPrimary, borderWidth: 1, borderColor: Colors.borderLight },
    phoneRow: { flexDirection: 'row', gap: Spacing.sm },
    prefix: { backgroundColor: Colors.cream, borderRadius: Radius.lg, justifyContent: 'center', paddingHorizontal: Spacing.lg, borderWidth: 1, borderColor: Colors.borderLight },
    prefixText: { fontSize: FontSize.md, fontWeight: '700', color: Colors.textPrimary },
    phoneInput: { flex: 1, backgroundColor: Colors.cream, borderRadius: Radius.lg, paddingHorizontal: Spacing.lg, paddingVertical: Spacing.md, fontSize: FontSize.lg, color: Colors.textPrimary, letterSpacing: 1.5, borderWidth: 1, borderColor: Colors.borderLight, fontVariant: ['tabular-nums'] },
    roleRow: { flexDirection: 'row', gap: Spacing.sm, marginTop: Spacing.xs },
    roleCard: { flex: 1, alignItems: 'center', padding: Spacing.md, borderRadius: Radius.xl, backgroundColor: Colors.cream, borderWidth: 1.5, borderColor: Colors.borderLight },
    roleCardActive: { borderColor: Colors.saffron, backgroundColor: Colors.saffronTint },
    roleEmoji: { fontSize: 24, marginBottom: Spacing.xs },
    roleLabel: { fontSize: FontSize.xs, fontWeight: '600', color: Colors.textSecondary },
    roleLabelActive: { color: Colors.saffronDark, fontWeight: '800' },
    infoBox: { backgroundColor: Colors.info + '10', borderRadius: Radius.lg, padding: Spacing.md, marginTop: Spacing.xl },
    infoText: { fontSize: FontSize.xs, color: Colors.textSecondary, lineHeight: 18 },
    inviteBtn: { backgroundColor: Colors.saffron, borderRadius: Radius.lg, paddingVertical: Spacing.lg, alignItems: 'center', marginTop: Spacing.xl, ...Shadows.sm },
    inviteBtnText: { color: Colors.white, fontSize: FontSize.md, fontWeight: '700' },
});
