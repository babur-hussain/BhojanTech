import React, { memo, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Colors, FontSize, FontWeight, Radius, Spacing } from '../../constants/theme';
import { issueCustomerManualVoucher } from '../api';
import { formatRupees } from '../money';
import { friendlyErrorMessage, LoyaltyStrings } from '../strings';
import { NBOSuggestionItem } from '../types';
import { generateBillIdempotencyKey } from '../useBillOffers';

export interface SuggestionChipsProps {
    suggestions?: NBOSuggestionItem[] | null;
    customerId?: string;
    canIssueVoucher?: boolean;
    onApplyCouponCode?: (code: string) => void;
    onVoucherIssued?: (code: string) => void;
}

export const SuggestionChips = memo(function SuggestionChips({
    suggestions,
    customerId,
    canIssueVoucher = false,
    onApplyCouponCode,
    onVoucherIssued,
}: SuggestionChipsProps) {
    const [issuingKey, setIssuingKey] = useState<string | null>(null);
    const [statusMsg, setStatusMsg] = useState<string | null>(null);
    const [errorMsg, setErrorMsg] = useState<string | null>(null);

    if (!suggestions || suggestions.length === 0) return null;

    const handleIssue = async (item: NBOSuggestionItem, idx: number) => {
        if (!customerId) return;
        const actionKey = `${item.reasonCode}_${idx}`;
        setIssuingKey(actionKey);
        setErrorMsg(null);
        setStatusMsg(null);
        try {
            const kind = item.engineAction?.voucherKind || 'FLAT';
            const value = item.engineAction?.voucherValue || Math.max(50, Math.round(item.estimatedCostINR || 100));
            const res = await issueCustomerManualVoucher(customerId, {
                name: item.engineAction?.voucherName || item.title,
                kind,
                value,
                validityDays: 14,
                reason: `POS NBO (${item.reasonCode}): ${item.reason}`,
                idempotencyKey: generateBillIdempotencyKey(`nbo_${item.reasonCode}`),
            });
            const code = res?.voucher?.code;
            setStatusMsg(code ? `Voucher ${code} issued & ready` : 'Voucher issued');
            if (code && onVoucherIssued) {
                onVoucherIssued(code);
            }
        } catch (err: any) {
            setErrorMsg(friendlyErrorMessage(err, 'Could not issue voucher'));
        } finally {
            setIssuingKey(null);
        }
    };

    return (
        <View style={styles.card}>
            <Text style={styles.title}>{LoyaltyStrings.panels.suggestionsTitle}</Text>
            {suggestions.slice(0, 3).map((s, idx) => {
                const key = `${s.reasonCode}_${idx}`;
                const hasCouponCode = Boolean(s.engineAction?.couponCode && onApplyCouponCode);
                const canIssue =
                    canIssueVoucher &&
                    Boolean(customerId) &&
                    (s.engineAction?.kind === 'ISSUE_VOUCHER' ||
                        Boolean(s.engineAction?.voucherKind));
                return (
                    <View key={key} style={styles.itemRow}>
                        <View style={{ flex: 1 }}>
                            <View style={styles.topLine}>
                                <Text style={styles.itemTitle}>{s.title}</Text>
                                {s.estimatedCostINR > 0 && (
                                    <Text style={styles.costBadge}>
                                        ~{formatRupees(s.estimatedCostINR)}
                                    </Text>
                                )}
                            </View>
                            <Text style={styles.reasonText}>{s.reason}</Text>
                        </View>
                        {hasCouponCode && (
                            <TouchableOpacity
                                style={styles.chipBtn}
                                onPress={() => onApplyCouponCode?.(s.engineAction.couponCode!)}
                            >
                                <Text style={styles.chipBtnText}>Use Code</Text>
                            </TouchableOpacity>
                        )}
                        {canIssue && (
                            <TouchableOpacity
                                style={styles.issueBtn}
                                onPress={() => handleIssue(s, idx)}
                                disabled={issuingKey === key}
                            >
                                {issuingKey === key ? (
                                    <ActivityIndicator size="small" color={Colors.white} />
                                ) : (
                                    <Text style={styles.issueBtnText}>
                                        {LoyaltyStrings.labels.issueVoucher}
                                    </Text>
                                )}
                            </TouchableOpacity>
                        )}
                    </View>
                );
            })}
            {statusMsg && <Text style={styles.successText}>{statusMsg}</Text>}
            {errorMsg && <Text style={styles.errorText}>{errorMsg}</Text>}
        </View>
    );
});

const styles = StyleSheet.create({
    card: {
        backgroundColor: Colors.surfaceSubtle,
        borderRadius: Radius.lg,
        borderWidth: 1,
        borderColor: Colors.borderMedium,
        padding: Spacing.md,
        marginTop: Spacing.sm,
    },
    title: { fontSize: FontSize.sm, fontWeight: FontWeight.bold, color: Colors.textPrimary, marginBottom: 4 },
    itemRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: Spacing.xs,
        paddingVertical: 6,
        borderTopWidth: 1,
        borderTopColor: Colors.borderLight,
    },
    topLine: { flexDirection: 'row', alignItems: 'center', gap: Spacing.xs },
    itemTitle: { fontSize: FontSize.xs, fontWeight: FontWeight.bold, color: Colors.textPrimary },
    costBadge: { fontSize: 10, color: Colors.textMuted },
    reasonText: { fontSize: FontSize.xs, color: Colors.textSecondary, marginTop: 2 },
    chipBtn: {
        backgroundColor: Colors.saffronSoft,
        borderRadius: Radius.sm,
        paddingHorizontal: Spacing.sm,
        paddingVertical: 5,
    },
    chipBtnText: { fontSize: FontSize.xs, fontWeight: FontWeight.bold, color: Colors.saffronDark },
    issueBtn: {
        backgroundColor: Colors.maroon,
        borderRadius: Radius.sm,
        paddingHorizontal: Spacing.sm,
        paddingVertical: 5,
    },
    issueBtnText: { fontSize: FontSize.xs, fontWeight: FontWeight.bold, color: Colors.white },
    successText: { fontSize: FontSize.xs, color: Colors.vegGreen, marginTop: 4 },
    errorText: { fontSize: FontSize.xs, color: Colors.error, marginTop: 4 },
});
