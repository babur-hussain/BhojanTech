import React, { useState } from 'react';
import {
    View,
    Text,
    TextInput,
    TouchableOpacity,
    ScrollView,
    StyleSheet,
    Alert,
    ActivityIndicator,
    KeyboardAvoidingView,
    Platform,
} from 'react-native';
import auth from '@react-native-firebase/auth';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Colors, Spacing, FontSize, Radius, Shadows } from '../../constants/theme';
import { Endpoints } from '../../constants/api';
import { api } from '../../services/api';
import { useAuthStore, AuthUser } from '../../store/authStore';
import { useAuth } from '../../hooks/useAuth';

export default function SetupRestaurantScreen() {
    const { logout } = useAuth();
    const [name, setName] = useState('');
    const [address, setAddress] = useState('');
    const [city, setCity] = useState('');
    const [phone, setPhone] = useState('');
    const [gstin, setGstin] = useState('');
    const [fssaiNumber, setFssaiNumber] = useState('');
    const [submitting, setSubmitting] = useState(false);

    const handleSubmit = async () => {
        if (!name.trim()) {
            Alert.alert('Required', 'Please enter your restaurant name.');
            return;
        }
        if (!address.trim()) {
            Alert.alert('Required', 'Please enter your restaurant address.');
            return;
        }
        if (!fssaiNumber.trim()) {
            Alert.alert('Required', 'Please enter your FSSAI license number.');
            return;
        }

        setSubmitting(true);
        try {
            const res = await api<{ restaurant: { id: string }; branch: { id: string } }>(
                Endpoints.RESTAURANT_CREATE,
                {
                    method: 'POST',
                    body: {
                        name: name.trim(),
                        address: address.trim(),
                        city: city.trim() || undefined,
                        phone: phone.trim() || undefined,
                        gstin: gstin.trim() || undefined,
                        fssaiNumber: fssaiNumber.trim(),
                    },
                },
            );

            // Force-refresh Firebase token and re-login so JWT embeds the new restaurantId & branchId
            const firebaseUser = auth().currentUser;
            if (firebaseUser) {
                const freshToken = await firebaseUser.getIdToken(true);
                const loginRes = await api<{
                    user: AuthUser;
                    accessToken: string;
                    refreshToken: string;
                }>(Endpoints.AUTH_LOGIN, {
                    method: 'POST',
                    body: { firebaseToken: freshToken },
                });
                useAuthStore.getState().setAuth(
                    loginRes.user,
                    loginRes.accessToken,
                    loginRes.refreshToken,
                );
            } else {
                const current = useAuthStore.getState();
                if (current.user && current.token) {
                    current.setAuth(
                        {
                            ...current.user,
                            restaurantId: res.restaurant.id,
                            branchId: res.branch?.id,
                        },
                        current.token,
                        current.refreshToken || undefined,
                    );
                }
            }
        } catch (err: any) {
            Alert.alert('Setup Failed', err?.message || 'Could not create restaurant.');
        } finally {
            setSubmitting(false);
        }
    };

    return (
        <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
            <KeyboardAvoidingView
                style={{ flex: 1 }}
                behavior={Platform.OS === 'ios' ? 'padding' : undefined}
            >
                <ScrollView
                    contentContainerStyle={styles.scroll}
                    keyboardShouldPersistTaps="handled"
                >
                    <View style={styles.topBar}>
                        <View style={styles.badge}>
                            <Text style={styles.badgeText}>STEP 1 OF 1</Text>
                        </View>
                        <TouchableOpacity onPress={logout} disabled={submitting}>
                            <Text style={styles.signOut}>Sign Out</Text>
                        </TouchableOpacity>
                    </View>

                    <Text style={styles.emoji}>🏪</Text>
                    <Text style={styles.title}>Set Up Your Restaurant</Text>
                    <Text style={styles.subtitle}>
                        Create your restaurant workspace and Main Branch to start taking orders and billing.
                    </Text>

                    <View style={styles.card}>
                        <Text style={styles.label}>Restaurant Name *</Text>
                        <TextInput
                            style={styles.input}
                            value={name}
                            onChangeText={setName}
                            placeholder="e.g. Spice Garden Kitchen"
                            placeholderTextColor={Colors.textMuted}
                            editable={!submitting}
                        />

                        <Text style={styles.label}>Address *</Text>
                        <TextInput
                            style={[styles.input, styles.textArea]}
                            value={address}
                            onChangeText={setAddress}
                            placeholder="Street, Locality, Landmark"
                            placeholderTextColor={Colors.textMuted}
                            multiline
                            editable={!submitting}
                        />

                        <View style={styles.row}>
                            <View style={styles.half}>
                                <Text style={styles.label}>City</Text>
                                <TextInput
                                    style={styles.input}
                                    value={city}
                                    onChangeText={setCity}
                                    placeholder="Mumbai"
                                    placeholderTextColor={Colors.textMuted}
                                    editable={!submitting}
                                />
                            </View>
                            <View style={styles.half}>
                                <Text style={styles.label}>Phone</Text>
                                <TextInput
                                    style={styles.input}
                                    value={phone}
                                    onChangeText={setPhone}
                                    placeholder="9876543210"
                                    placeholderTextColor={Colors.textMuted}
                                    keyboardType="phone-pad"
                                    maxLength={10}
                                    editable={!submitting}
                                />
                            </View>
                        </View>

                        <Text style={styles.label}>FSSAI Number *</Text>
                        <TextInput
                            style={styles.input}
                            value={fssaiNumber}
                            onChangeText={setFssaiNumber}
                            placeholder="14-digit FSSAI license"
                            placeholderTextColor={Colors.textMuted}
                            editable={!submitting}
                        />

                        <Text style={styles.label}>GSTIN (Optional)</Text>
                        <TextInput
                            style={styles.input}
                            value={gstin}
                            onChangeText={setGstin}
                            placeholder="22AAAAA0000A1Z5"
                            placeholderTextColor={Colors.textMuted}
                            autoCapitalize="characters"
                            editable={!submitting}
                        />

                        <TouchableOpacity
                            style={[styles.submitBtn, submitting && styles.disabled]}
                            onPress={handleSubmit}
                            disabled={submitting}
                        >
                            {submitting ? (
                                <ActivityIndicator color={Colors.white} />
                            ) : (
                                <Text style={styles.submitText}>Complete Setup</Text>
                            )}
                        </TouchableOpacity>
                    </View>
                </ScrollView>
            </KeyboardAvoidingView>
        </SafeAreaView>
    );
}

const styles = StyleSheet.create({
    safe: { flex: 1, backgroundColor: Colors.cream },
    scroll: { padding: Spacing.xxl, paddingBottom: Spacing.xxxl },
    topBar: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: Spacing.xl },
    badge: { backgroundColor: Colors.saffronTint, borderRadius: Radius.full, paddingHorizontal: 12, paddingVertical: 5, borderWidth: 1, borderColor: Colors.saffron + '30' },
    badgeText: { fontSize: 11, fontWeight: '700', color: Colors.saffronDark, letterSpacing: 0.6 },
    signOut: { fontSize: FontSize.sm, fontWeight: '600', color: Colors.error },
    emoji: { fontSize: 44, marginBottom: Spacing.sm },
    title: { fontSize: FontSize.xxl, fontWeight: '800', color: Colors.textPrimary, letterSpacing: -0.6 },
    subtitle: { fontSize: FontSize.sm, color: Colors.textSecondary, marginTop: Spacing.xs, marginBottom: Spacing.xl, lineHeight: 20 },
    card: {
        backgroundColor: Colors.white,
        borderRadius: Radius.xxl,
        padding: Spacing.xxl,
        borderWidth: 1,
        borderColor: Colors.borderLight,
        ...Shadows.card,
    },
    label: { fontSize: FontSize.xs, fontWeight: '700', color: Colors.textSecondary, textTransform: 'uppercase', letterSpacing: 0.5, marginTop: Spacing.md, marginBottom: Spacing.xs },
    input: {
        backgroundColor: Colors.cream,
        borderRadius: Radius.lg,
        paddingHorizontal: Spacing.lg,
        paddingVertical: Spacing.md,
        fontSize: FontSize.base,
        color: Colors.textPrimary,
        borderWidth: 1,
        borderColor: Colors.borderLight,
    },
    textArea: { minHeight: 72, textAlignVertical: 'top' },
    row: { flexDirection: 'row', gap: Spacing.md },
    half: { flex: 1 },
    submitBtn: {
        backgroundColor: Colors.maroon,
        borderRadius: Radius.lg,
        paddingVertical: Spacing.lg,
        alignItems: 'center',
        marginTop: Spacing.xxl,
        ...Shadows.sm,
    },
    disabled: { opacity: 0.6 },
    submitText: { color: Colors.white, fontSize: FontSize.md, fontWeight: '700' },
});
