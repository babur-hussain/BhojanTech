import React, { memo, useCallback, useState } from 'react';
import {
    ActivityIndicator,
    ScrollView,
    StyleSheet,
    Text,
    TextInput,
    TouchableOpacity,
    View,
} from 'react-native';
import { Colors, FontSize, FontWeight, Radius, Spacing } from '../../constants/theme';
import { claimBillingReward } from '../api';
import { formatRupees } from '../money';
import { friendlyErrorMessage, LoyaltyStrings } from '../strings';
import {
    ActiveVoucherItem,
    ClaimableRewardItem,
    CouponSuggestionItem,
    ServerBillPreview,
    SuggestedFreeItem,
} from '../types';
import { generateBillIdempotencyKey } from '../useBillOffers';

export interface OffersPanelProps {
    preview: ServerBillPreview | null;
    couponsEnabled: boolean;
    rewardsEnabled: boolean;
    appliedCouponCodeInput: string;
    appliedVoucherCodeInput: string;
    exclusivityMessage: string | null;
    offerError: string | null;
    customerPhone: string;
    disabled?: boolean;
    onApplyCoupon: (code: string) => void;
    onApplyVoucher: (code: string) => void;
    onRemoveAutoCoupon: () => void;
    onAddFreeItem?: (item: SuggestedFreeItem) => void;
    onRefreshPreview: () => Promise<any>;
}

export const OffersPanel = memo(function OffersPanel({
    preview,
    couponsEnabled,
    rewardsEnabled,
    appliedCouponCodeInput,
    appliedVoucherCodeInput,
    exclusivityMessage,
    offerError,
    customerPhone,
    disabled = false,
    onApplyCoupon,
    onApplyVoucher,
    onRemoveAutoCoupon,
    onAddFreeItem,
    onRefreshPreview,
}: OffersPanelProps) {
    const [codeInput, setCodeInput] = useState('');
    const [claimingId, setClaimingId] = useState<string | null>(null);
    const [localError, setLocalError] = useState<string | null>(null);

    const appliedCoupon = preview?.appliedCoupon;
    const appliedVoucher = preview?.appliedVoucher;
    const suggestedAddition =
        preview?.voucherEvaluation?.suggestedAddition || preview?.suggestedAddition || null;
    const couponSuggestions: CouponSuggestionItem[] = preview?.couponSuggestions || [];
    const activeVouchers: ActiveVoucherItem[] = preview?.activeVouchers || [];
    const claimableRewards: ClaimableRewardItem[] = preview?.claimableRewards || [];

    const handleClaimReward = useCallback(
        async (reward: ClaimableRewardItem) => {
            if (!customerPhone) return;
            const rewardId = reward._id || reward.id || '';
            if (!rewardId) return;
            setClaimingId(rewardId);
            setLocalError(null);
            try {
                const res = await claimBillingReward(rewardId, {
                    customerPhone,
                    idempotencyKey: generateBillIdempotencyKey(`claim_${rewardId}`),
                });
                if (res.voucher?.code) {
                    onApplyVoucher(res.voucher.code);
                }
                await onRefreshPreview();
            } catch (err: any) {
                setLocalError(friendlyErrorMessage(err, 'Could not claim reward'));
            } finally {
                setClaimingId(null);
            }
        },
        [customerPhone, onApplyVoucher, onRefreshPreview],
    );

    if (!couponsEnabled && !rewardsEnabled) return null;

    const displayedError = localError || offerError;

    return (
        <View style={styles.card}>
            <Text style={styles.title}>{LoyaltyStrings.panels.offersTitle}</Text>

            {exclusivityMessage && (
                <View style={styles.infoBanner}>
                    <Text style={styles.infoText}>{exclusivityMessage}</Text>
                </View>
            )}

            <View style={styles.inputRow}>
                <TextInput
                    style={styles.input}
                    value={codeInput}
                    onChangeText={(txt) => {
                        setLocalError(null);
                        setCodeInput(txt.toUpperCase());
                    }}
                    placeholder={LoyaltyStrings.labels.couponPlaceholder}
                    placeholderTextColor={Colors.textMuted}
                    autoCapitalize="characters"
                    editable={!disabled}
                />
                {couponsEnabled && (
                    <TouchableOpacity
                        style={[styles.applyBtn, (!codeInput.trim() || disabled) && styles.btnDisabled]}
                        onPress={() => {
                            if (!codeInput.trim()) return;
                            onApplyCoupon(codeInput.trim());
                            setCodeInput('');
                        }}
                        disabled={!codeInput.trim() || disabled}
                    >
                        <Text style={styles.applyText}>Coupon</Text>
                    </TouchableOpacity>
                )}
                {rewardsEnabled && (
                    <TouchableOpacity
                        style={[styles.voucherBtn, (!codeInput.trim() || disabled) && styles.btnDisabled]}
                        onPress={() => {
                            if (!codeInput.trim()) return;
                            onApplyVoucher(codeInput.trim());
                            setCodeInput('');
                        }}
                        disabled={!codeInput.trim() || disabled}
                    >
                        <Text style={styles.applyText}>Voucher</Text>
                    </TouchableOpacity>
                )}
            </View>

            {appliedCoupon && (
                <View style={styles.appliedPill}>
                    <View style={{ flex: 1 }}>
                        <Text style={styles.appliedTitle}>
                            {appliedCoupon.code} — {appliedCoupon.name} (-{formatRupees(appliedCoupon.discountINR)})
                        </Text>
                        {appliedCoupon.autoApplied && (
                            <Text style={styles.autoTag}>{LoyaltyStrings.labels.autoAppliedBadge}</Text>
                        )}
                    </View>
                    <TouchableOpacity
                        onPress={() => {
                            if (appliedCoupon.autoApplied && !appliedCouponCodeInput) {
                                onRemoveAutoCoupon();
                            } else {
                                onApplyCoupon('');
                            }
                        }}
                        disabled={disabled}
                    >
                        <Text style={styles.removeText}>{LoyaltyStrings.labels.removeOffer}</Text>
                    </TouchableOpacity>
                </View>
            )}

            {appliedVoucher && (
                <View style={styles.appliedPill}>
                    <View style={{ flex: 1 }}>
                        <Text style={styles.appliedTitle}>
                            {appliedVoucher.code} — {appliedVoucher.name} (-{formatRupees(appliedVoucher.discountINR)})
                        </Text>
                    </View>
                    <TouchableOpacity onPress={() => onApplyVoucher('')} disabled={disabled}>
                        <Text style={styles.removeText}>{LoyaltyStrings.labels.removeOffer}</Text>
                    </TouchableOpacity>
                </View>
            )}

            {suggestedAddition && onAddFreeItem && (
                <View style={styles.freeItemBanner}>
                    <Text style={styles.freeItemText}>
                        Add {suggestedAddition.name || 'free item'} to unlock this voucher
                    </Text>
                    <TouchableOpacity
                        style={styles.addFreeBtn}
                        onPress={() => onAddFreeItem(suggestedAddition)}
                        disabled={disabled}
                    >
                        <Text style={styles.addFreeText}>{LoyaltyStrings.labels.addFreeItem}</Text>
                    </TouchableOpacity>
                </View>
            )}

            {couponsEnabled && couponSuggestions.length > 0 && (
                <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    style={styles.chipRow}
                >
                    {couponSuggestions.map((item, idx) => {
                        const code = item.coupon?.code || item.code || '';
                        const name = item.coupon?.name || item.name || code;
                        const disc = item.evaluation?.discountINR ?? item.discountINR ?? 0;
                        if (!code) return null;
                        const isSelected = appliedCoupon?.code === code || appliedCouponCodeInput === code;
                        return (
                            <TouchableOpacity
                                key={`${code}_${idx}`}
                                style={[styles.chip, isSelected && styles.chipActive]}
                                onPress={() => onApplyCoupon(isSelected ? '' : code)}
                                disabled={disabled}
                            >
                                <Text style={[styles.chipTitle, isSelected && styles.chipTextActive]}>
                                    {code}
                                </Text>
                                <Text style={styles.chipSub} numberOfLines={1}>
                                    {disc > 0 ? `Save ${formatRupees(disc)}` : name}
                                </Text>
                            </TouchableOpacity>
                        );
                    })}
                </ScrollView>
            )}

            {rewardsEnabled && activeVouchers.length > 0 && (
                <View style={styles.subSection}>
                    <Text style={styles.subLabel}>Active Vouchers ({activeVouchers.length})</Text>
                    <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                        {activeVouchers.map((v) => {
                            const selected = appliedVoucher?.code === v.code || appliedVoucherCodeInput === v.code;
                            return (
                                <TouchableOpacity
                                    key={v._id || v.code}
                                    style={[styles.chip, selected && styles.chipActive]}
                                    onPress={() => onApplyVoucher(selected ? '' : v.code)}
                                    disabled={disabled}
                                >
                                    <Text style={[styles.chipTitle, selected && styles.chipTextActive]}>
                                        {v.templateSnapshot?.name || v.code}
                                    </Text>
                                    <Text style={styles.chipSub}>{v.code}</Text>
                                </TouchableOpacity>
                            );
                        })}
                    </ScrollView>
                </View>
            )}

            {rewardsEnabled && claimableRewards.length > 0 && (
                <View style={styles.subSection}>
                    <Text style={styles.subLabel}>Claimable Rewards</Text>
                    {claimableRewards.slice(0, 4).map((r) => {
                        const rId = r._id || r.id || r.name;
                        const canClaim = r.canClaim !== false;
                        return (
                            <View key={rId} style={styles.rewardRow}>
                                <View style={{ flex: 1 }}>
                                    <Text style={styles.rewardName}>{r.name}</Text>
                                    <Text style={styles.rewardCost}>
                                        {r.costPoints} pts{r.lockedMessage ? ` • ${r.lockedMessage}` : ''}
                                    </Text>
                                </View>
                                <TouchableOpacity
                                    style={[
                                        styles.claimBtn,
                                        (!canClaim || disabled || claimingId === rId) && styles.btnDisabled,
                                    ]}
                                    onPress={() => handleClaimReward(r)}
                                    disabled={!canClaim || disabled || claimingId === rId}
                                >
                                    {claimingId === rId ? (
                                        <ActivityIndicator size="small" color={Colors.white} />
                                    ) : (
                                        <Text style={styles.claimText}>{LoyaltyStrings.labels.claimReward}</Text>
                                    )}
                                </TouchableOpacity>
                            </View>
                        );
                    })}
                </View>
            )}

            {displayedError && <Text style={styles.errorText}>{displayedError}</Text>}
        </View>
    );
});

const styles = StyleSheet.create({
    card: {
        backgroundColor: Colors.white,
        borderRadius: Radius.lg,
        borderWidth: 1,
        borderColor: Colors.borderMedium,
        padding: Spacing.md,
        marginTop: Spacing.sm,
    },
    title: { fontSize: FontSize.sm, fontWeight: FontWeight.bold, color: Colors.textPrimary, marginBottom: Spacing.xs },
    infoBanner: {
        backgroundColor: '#EFF6FF',
        borderRadius: Radius.sm,
        padding: Spacing.xs,
        marginBottom: Spacing.xs,
    },
    infoText: { fontSize: FontSize.xs, color: Colors.info },
    inputRow: { flexDirection: 'row', gap: Spacing.xs, alignItems: 'center' },
    input: {
        flex: 1,
        height: 38,
        borderWidth: 1,
        borderColor: Colors.gray300,
        borderRadius: Radius.md,
        paddingHorizontal: Spacing.sm,
        fontSize: FontSize.sm,
        color: Colors.textPrimary,
        backgroundColor: Colors.surfaceSubtle,
    },
    applyBtn: {
        backgroundColor: Colors.saffron,
        borderRadius: Radius.md,
        paddingHorizontal: Spacing.sm,
        height: 38,
        justifyContent: 'center',
    },
    voucherBtn: {
        backgroundColor: Colors.maroon,
        borderRadius: Radius.md,
        paddingHorizontal: Spacing.sm,
        height: 38,
        justifyContent: 'center',
    },
    btnDisabled: { opacity: 0.45 },
    applyText: { color: Colors.white, fontSize: FontSize.xs, fontWeight: FontWeight.bold },
    appliedPill: {
        flexDirection: 'row',
        alignItems: 'center',
        backgroundColor: '#DCFCE7',
        borderRadius: Radius.md,
        padding: Spacing.sm,
        marginTop: Spacing.xs,
    },
    appliedTitle: { fontSize: FontSize.xs, fontWeight: FontWeight.bold, color: '#166534' },
    autoTag: { fontSize: FontSize.xs, color: '#15803D', marginTop: 2 },
    removeText: { fontSize: FontSize.xs, fontWeight: FontWeight.bold, color: Colors.error, marginLeft: Spacing.sm },
    freeItemBanner: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        backgroundColor: '#FFF7ED',
        borderRadius: Radius.md,
        padding: Spacing.sm,
        marginTop: Spacing.xs,
    },
    freeItemText: { flex: 1, fontSize: FontSize.xs, color: Colors.saffronDark, fontWeight: FontWeight.medium },
    addFreeBtn: {
        backgroundColor: Colors.saffronDark,
        borderRadius: Radius.sm,
        paddingHorizontal: Spacing.sm,
        paddingVertical: Spacing.xs,
        marginLeft: Spacing.xs,
    },
    addFreeText: { color: Colors.white, fontSize: FontSize.xs, fontWeight: FontWeight.bold },
    chipRow: { marginTop: Spacing.xs },
    chip: {
        borderWidth: 1,
        borderColor: Colors.gray300,
        borderRadius: Radius.md,
        paddingHorizontal: Spacing.sm,
        paddingVertical: Spacing.xs,
        marginRight: Spacing.xs,
        backgroundColor: Colors.gray50,
    },
    chipActive: { borderColor: Colors.saffron, backgroundColor: Colors.saffronSoft },
    chipTitle: { fontSize: FontSize.xs, fontWeight: FontWeight.bold, color: Colors.textPrimary },
    chipTextActive: { color: Colors.saffronDark },
    chipSub: { fontSize: 10, color: Colors.textMuted },
    subSection: { marginTop: Spacing.sm },
    subLabel: { fontSize: FontSize.xs, fontWeight: FontWeight.semibold, color: Colors.textSecondary, marginBottom: 4 },
    rewardRow: {
        flexDirection: 'row',
        alignItems: 'center',
        paddingVertical: 4,
        borderBottomWidth: 1,
        borderBottomColor: Colors.borderLight,
    },
    rewardName: { fontSize: FontSize.xs, fontWeight: FontWeight.semibold, color: Colors.textPrimary },
    rewardCost: { fontSize: 10, color: Colors.textMuted },
    claimBtn: {
        backgroundColor: Colors.saffron,
        borderRadius: Radius.sm,
        paddingHorizontal: Spacing.sm,
        paddingVertical: 4,
    },
    claimText: { color: Colors.white, fontSize: FontSize.xs, fontWeight: FontWeight.bold },
    errorText: { color: Colors.error, fontSize: FontSize.xs, marginTop: Spacing.xs },
});
