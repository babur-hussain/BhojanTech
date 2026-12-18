import React, { memo, useState } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Colors, FontSize, FontWeight, Radius, Spacing } from '../../constants/theme';
import { LoyaltyStrings } from '../strings';
import { ConsentSelection } from '../types';

export interface ConsentCaptureProps {
    enabled: boolean;
    isNewCustomer: boolean;
    value: ConsentSelection;
    disabled?: boolean;
    onChange: (partial: Partial<ConsentSelection>) => void;
}

export const ConsentCapture = memo(function ConsentCapture({
    enabled,
    isNewCustomer,
    value,
    disabled = false,
    onChange,
}: ConsentCaptureProps) {
    const [explicitEdit, setExplicitEdit] = useState(false);

    if (!enabled) return null;

    if (!isNewCustomer && !explicitEdit) {
        return (
            <TouchableOpacity
                style={styles.compactLink}
                onPress={() => setExplicitEdit(true)}
                disabled={disabled}
            >
                <Text style={styles.compactLinkText}>Update customer messaging consent</Text>
            </TouchableOpacity>
        );
    }

    return (
        <View style={styles.card}>
            <View style={styles.headerRow}>
                <Text style={styles.title}>{LoyaltyStrings.panels.consentTitle}</Text>
                <View style={styles.langRow}>
                    <TouchableOpacity
                        style={[styles.langBtn, value.preferredLanguage === 'en' && styles.langActive]}
                        onPress={() => onChange({ preferredLanguage: 'en' })}
                        disabled={disabled}
                    >
                        <Text
                            style={[
                                styles.langText,
                                value.preferredLanguage === 'en' && styles.langTextActive,
                            ]}
                        >
                            EN
                        </Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                        style={[styles.langBtn, value.preferredLanguage === 'hi' && styles.langActive]}
                        onPress={() => onChange({ preferredLanguage: 'hi' })}
                        disabled={disabled}
                    >
                        <Text
                            style={[
                                styles.langText,
                                value.preferredLanguage === 'hi' && styles.langTextActive,
                            ]}
                        >
                            HI
                        </Text>
                    </TouchableOpacity>
                </View>
            </View>

            <TouchableOpacity
                style={styles.checkRow}
                onPress={() => onChange({ whatsappMarketing: !value.whatsappMarketing })}
                disabled={disabled}
            >
                <View style={[styles.checkbox, value.whatsappMarketing && styles.checkboxChecked]}>
                    {value.whatsappMarketing && <Text style={styles.checkmark}>✓</Text>}
                </View>
                <Text style={styles.checkLabel}>{LoyaltyStrings.labels.consentMarketing}</Text>
            </TouchableOpacity>

            <TouchableOpacity
                style={styles.checkRow}
                onPress={() =>
                    onChange({ whatsappLoyaltyUpdates: !value.whatsappLoyaltyUpdates })
                }
                disabled={disabled}
            >
                <View
                    style={[
                        styles.checkbox,
                        value.whatsappLoyaltyUpdates && styles.checkboxChecked,
                    ]}
                >
                    {value.whatsappLoyaltyUpdates && <Text style={styles.checkmark}>✓</Text>}
                </View>
                <Text style={styles.checkLabel}>
                    {LoyaltyStrings.labels.consentLoyaltyUpdates}
                </Text>
            </TouchableOpacity>

            <Text style={styles.notice}>{LoyaltyStrings.labels.consentNoticeDraft}</Text>
        </View>
    );
});

const styles = StyleSheet.create({
    compactLink: { marginTop: Spacing.xs, paddingVertical: 4 },
    compactLinkText: { fontSize: FontSize.xs, color: Colors.info, fontWeight: FontWeight.semibold },
    card: {
        backgroundColor: Colors.white,
        borderRadius: Radius.lg,
        borderWidth: 1,
        borderColor: Colors.borderMedium,
        padding: Spacing.md,
        marginTop: Spacing.sm,
    },
    headerRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: Spacing.xs },
    title: { fontSize: FontSize.sm, fontWeight: FontWeight.bold, color: Colors.textPrimary },
    langRow: { flexDirection: 'row', gap: 4 },
    langBtn: {
        paddingHorizontal: 8,
        paddingVertical: 2,
        borderRadius: Radius.sm,
        borderWidth: 1,
        borderColor: Colors.gray300,
    },
    langActive: { borderColor: Colors.saffron, backgroundColor: Colors.saffronSoft },
    langText: { fontSize: 11, fontWeight: FontWeight.semibold, color: Colors.textSecondary },
    langTextActive: { color: Colors.saffronDark },
    checkRow: { flexDirection: 'row', alignItems: 'flex-start', gap: Spacing.sm, marginTop: Spacing.xs },
    checkbox: {
        width: 18,
        height: 18,
        borderRadius: 4,
        borderWidth: 1.5,
        borderColor: Colors.gray400,
        alignItems: 'center',
        justifyContent: 'center',
        marginTop: 1,
    },
    checkboxChecked: { backgroundColor: Colors.saffron, borderColor: Colors.saffron },
    checkmark: { color: Colors.white, fontSize: 12, fontWeight: FontWeight.bold },
    checkLabel: { flex: 1, fontSize: FontSize.xs, color: Colors.textPrimary },
    notice: { fontSize: 10, color: Colors.textMuted, marginTop: Spacing.xs },
});
