import React, { useState } from 'react';
import {
    View,
    Text,
    TouchableOpacity,
    ScrollView,
    StyleSheet,
    Alert,
    ActivityIndicator,
    Linking,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Colors, Spacing, FontSize, Radius, Shadows } from '../../constants/theme';
import { tryRefreshAccessToken } from '../../services/api';
import { useAuthStore } from '../../store/authStore';
import { useAuth } from '../../hooks/useAuth';

const WEB_SETUP_URL = 'https://restaurantsos.lfvs.in/setup';

export default function SetupRestaurantScreen() {
    const { logout, releaseUnlinkedAccount } = useAuth();
    const [checking, setChecking] = useState(false);

    const handleReleaseForStaff = () => {
        Alert.alert(
            'Switch to Staff / Waiter Login',
            'If you are a waiter or staff member who signed in before your owner added your number, this will cancel restaurant setup and free your mobile number immediately.',
            [
                { text: 'Cancel', style: 'cancel' },
                {
                    text: 'Free Number & Sign Out',
                    style: 'destructive',
                    onPress: async () => {
                        setChecking(true);
                        try {
                            await releaseUnlinkedAccount();
                        } catch (err: any) {
                            Alert.alert('Error', err?.message || 'Could not release account');
                        } finally {
                            setChecking(false);
                        }
                    },
                },
            ],
        );
    };

    const handleOpenWeb = async () => {
        try {
            await Linking.openURL(WEB_SETUP_URL);
        } catch {
            Alert.alert('Open in Browser', `Please visit ${WEB_SETUP_URL} on your browser to finish restaurant setup.`);
        }
    };

    const handleCheckStatus = async () => {
        setChecking(true);
        try {
            await tryRefreshAccessToken();
            const currentUser = useAuthStore.getState().user;
            if (!currentUser?.restaurantId) {
                Alert.alert(
                    'Setup Not Completed Yet',
                    `Please finish Step 1 (Restaurant Name) on ${WEB_SETUP_URL} and tap Continue again.`,
                );
            }
        } catch {
            Alert.alert('Connection Issue', 'Could not verify setup status. Please try again.');
        } finally {
            setChecking(false);
        }
    };

    return (
        <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
            <ScrollView contentContainerStyle={styles.scroll}>
                <View style={styles.topBar}>
                    <View style={styles.badge}>
                        <Text style={styles.badgeText}>WEB ONBOARDING</Text>
                    </View>
                    <TouchableOpacity onPress={logout} disabled={checking}>
                        <Text style={styles.signOut}>Sign Out</Text>
                    </TouchableOpacity>
                </View>

                <Text style={styles.title}>Complete Setup on Web</Text>
                <Text style={styles.subtitle}>
                    Restaurant onboarding is completed on the RestoOS web dashboard so you can configure your outlet, floor tables, menu, Loyalty Club, and WhatsApp in one smooth flow.
                </Text>

                <View style={styles.card}>
                    <Text style={styles.stepHeader}>How to get started</Text>
                    <Text style={styles.stepItem}>1. Open {WEB_SETUP_URL} and sign in with this owner account.</Text>
                    <Text style={styles.stepItem}>2. Enter your restaurant name (all other details, menu, tables, Loyalty Club, and WhatsApp are optional).</Text>
                    <Text style={styles.stepItem}>3. Return here and tap &ldquo;I&apos;ve Completed Setup&rdquo; to enter your POS app.</Text>

                    <TouchableOpacity
                        style={styles.primaryBtn}
                        onPress={handleOpenWeb}
                        disabled={checking}
                    >
                        <Text style={styles.primaryBtnText}>Open Web Onboarding</Text>
                    </TouchableOpacity>

                    <TouchableOpacity
                        style={[styles.secondaryBtn, checking && styles.disabled]}
                        onPress={handleCheckStatus}
                        disabled={checking}
                    >
                        {checking ? (
                            <ActivityIndicator color={Colors.maroon} />
                        ) : (
                            <Text style={styles.secondaryBtnText}>I&apos;ve Completed Setup — Continue</Text>
                        )}
                    </TouchableOpacity>
                </View>

                <View style={[styles.card, { marginTop: Spacing.lg, padding: Spacing.xl }]}>
                    <Text style={styles.stepHeader}>Waiter or Restaurant Staff?</Text>
                    <Text style={styles.stepItem}>
                        If your Restaurant Owner already added your mobile number, tap &ldquo;I&apos;ve Completed Setup — Continue&rdquo; above to enter your Waiter workspace. If you signed in early by mistake, release this number first so you don&apos;t create a new restaurant:
                    </Text>
                    <TouchableOpacity
                        style={[styles.secondaryBtn, { borderColor: Colors.error + '40' }, checking && styles.disabled]}
                        onPress={handleReleaseForStaff}
                        disabled={checking}
                    >
                        <Text style={[styles.secondaryBtnText, { color: Colors.error }]}>
                            Cancel Setup &amp; Switch to Staff Login
                        </Text>
                    </TouchableOpacity>
                </View>
            </ScrollView>
        </SafeAreaView>
    );
}

const styles = StyleSheet.create({
    safe: { flex: 1, backgroundColor: Colors.cream },
    scroll: { padding: Spacing.xxl, paddingBottom: Spacing.xxxl },
    topBar: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: Spacing.xxl },
    badge: {
        backgroundColor: Colors.saffronTint,
        borderRadius: Radius.full,
        paddingHorizontal: 12,
        paddingVertical: 5,
        borderWidth: 1,
        borderColor: Colors.saffron + '30',
    },
    badgeText: { fontSize: 11, fontWeight: '700', color: Colors.saffronDark, letterSpacing: 0.6 },
    signOut: { fontSize: FontSize.sm, fontWeight: '600', color: Colors.error },
    title: { fontSize: FontSize.xxl, fontWeight: '800', color: Colors.textPrimary, letterSpacing: -0.6 },
    subtitle: {
        fontSize: FontSize.sm,
        color: Colors.textSecondary,
        marginTop: Spacing.sm,
        marginBottom: Spacing.xl,
        lineHeight: 20,
    },
    card: {
        backgroundColor: Colors.white,
        borderRadius: Radius.xxl,
        padding: Spacing.xxl,
        borderWidth: 1,
        borderColor: Colors.borderLight,
        ...Shadows.card,
    },
    stepHeader: {
        fontSize: FontSize.md,
        fontWeight: '700',
        color: Colors.textPrimary,
        marginBottom: Spacing.md,
    },
    stepItem: {
        fontSize: FontSize.sm,
        color: Colors.textSecondary,
        lineHeight: 20,
        marginBottom: Spacing.sm,
    },
    primaryBtn: {
        backgroundColor: Colors.maroon,
        borderRadius: Radius.lg,
        paddingVertical: Spacing.lg,
        alignItems: 'center',
        marginTop: Spacing.xl,
        ...Shadows.sm,
    },
    primaryBtnText: { color: Colors.white, fontSize: FontSize.md, fontWeight: '700' },
    secondaryBtn: {
        backgroundColor: Colors.white,
        borderRadius: Radius.lg,
        paddingVertical: Spacing.md,
        alignItems: 'center',
        marginTop: Spacing.md,
        borderWidth: 1,
        borderColor: Colors.maroon,
    },
    secondaryBtnText: { color: Colors.maroon, fontSize: FontSize.sm, fontWeight: '700' },
    disabled: { opacity: 0.6 },
});
