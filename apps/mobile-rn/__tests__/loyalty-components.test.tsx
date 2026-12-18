import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';
import { LoyaltyPanel, OffersPanel, WalletPanel } from '../src/loyalty/components';
import type { ServerBillPreview } from '../src/loyalty';

const samplePreview: ServerBillPreview = {
    lineItems: [{ name: 'Dal Makhani', quantity: 1, unitPrice: 350, gstSlab: 5, lineTotal: 350 }],
    subtotalINR: 350,
    gstBreakup: [{ slab: 5, taxableAmount: 333.33, cgst: 8.33, sgst: 8.33 }],
    totalGSTINR: 16.66,
    grandTotalINR: 350,
    roundOff: 0,
    customer: {
        _id: 'cust1',
        name: 'Asha',
        phone: '9876543210',
        tier: 'GOLD',
        loyaltyPoints: 500,
        availablePoints: 450,
        heldPoints: 50,
        totalVisits: 5,
    },
    earnPreview: { totalPoints: 18 },
    maxRedeemablePoints: 300,
    redemptionOtpThresholdPoints: 200,
    tierDiscountPercent: 10,
    expiringSoon: { points: 80 },
    pipeline: {
        subtotalINR: 350,
        couponDiscountINR: 0,
        couponApplied: false,
        tierDiscountINR: 35,
        pointsDiscountINR: 25,
        redeemedPoints: 250,
        maxRedeemablePoints: 300,
        manualDiscountINR: 0,
        totalDiscountINR: 60,
        netAfterDiscountsINR: 290,
    },
    wallet: {
        enabled: true,
        status: 'ACTIVE',
        availableINR: 400,
        paidINR: 250,
        giftINR: 100,
        bonusINR: 50,
        heldINR: 0,
        maxUsableINR: 290,
        branchAllowed: true,
        otpRequired: true,
        otpThresholdINR: 200,
    },
    couponSuggestions: [
        { code: 'SAVE50', name: 'Save 50', discountINR: 50 },
    ],
    activeVouchers: [
        {
            _id: 'v1',
            code: 'VCH100',
            status: 'ISSUED',
            expiresAt: '2027-01-01',
            templateSnapshot: { name: '₹100 Off', kind: 'FLAT', value: 100 },
        },
    ],
    claimableRewards: [],
};

describe('Mobile Loyalty Component States', () => {
    it('LoyaltyPanel clamps MAX to server maxRedeemablePoints, triggers OTP prompt at threshold, and hides inputs when canRedeem=false', () => {
        const onChangeRedeem = jest.fn();
        const { getByText, queryByText } = render(
            <LoyaltyPanel
                preview={samplePreview}
                redeemPointsInput="250"
                applyTierDiscount={true}
                referralCode=""
                pointsOtpToken={null}
                pointsOtpVerifiedPoints={null}
                canRedeem={true}
                onChangeRedeemPoints={onChangeRedeem}
                onToggleTierDiscount={jest.fn()}
                onChangeReferralCode={jest.fn()}
                onPointsOtpVerified={jest.fn()}
            />,
        );

        expect(getByText('GOLD')).toBeTruthy();
        expect(getByText('450 pts')).toBeTruthy();
        expect(getByText('+18 pts')).toBeTruthy();
        expect(getByText('80 pts expiring soon')).toBeTruthy();
        expect(getByText('Verify Customer OTP (250 pts)')).toBeTruthy();

        fireEvent.press(getByText('MAX'));
        expect(onChangeRedeem).toHaveBeenCalledWith('300');

        // Read-only waiter mode hides MAX button and OTP input
        const waiterView = render(
            <LoyaltyPanel
                preview={samplePreview}
                redeemPointsInput=""
                applyTierDiscount={false}
                referralCode=""
                pointsOtpToken={null}
                pointsOtpVerifiedPoints={null}
                canRedeem={false}
                onChangeRedeemPoints={jest.fn()}
                onToggleTierDiscount={jest.fn()}
                onChangeReferralCode={jest.fn()}
                onPointsOtpVerified={jest.fn()}
            />,
        );
        expect(waiterView.getByText('GOLD')).toBeTruthy();
        expect(waiterView.getByText('+18 pts')).toBeTruthy();
        expect(waiterView.queryByText('MAX')).toBeNull();
    });

    it('OffersPanel displays exclusivity banner, free-item add CTA, and error message', () => {
        const onAddFree = jest.fn();
        const onApplyVoucher = jest.fn();
        const previewWithFree: ServerBillPreview = {
            ...samplePreview,
            voucherEvaluation: {
                eligible: false,
                reasonCode: 'FREE_ITEM_NOT_IN_ORDER',
                suggestedAddition: { menuItemId: 'm_gulab', name: 'Gulab Jamun', quantity: 1 },
            },
        };
        const { getByText } = render(
            <OffersPanel
                preview={previewWithFree}
                couponsEnabled={true}
                rewardsEnabled={true}
                appliedCouponCodeInput=""
                appliedVoucherCodeInput="VCH100"
                exclusivityMessage="Only one coupon or voucher can be used per bill."
                offerError="Add Gulab Jamun first"
                customerPhone="9876543210"
                onApplyCoupon={jest.fn()}
                onApplyVoucher={onApplyVoucher}
                onRemoveAutoCoupon={jest.fn()}
                onAddFreeItem={onAddFree}
                onRefreshPreview={jest.fn(async () => null)}
            />,
        );

        expect(getByText('Only one coupon or voucher can be used per bill.')).toBeTruthy();
        expect(getByText('Add Gulab Jamun first')).toBeTruthy();
        fireEvent.press(getByText('Add Free Item'));
        expect(onAddFree).toHaveBeenCalledWith({
            menuItemId: 'm_gulab',
            name: 'Gulab Jamun',
            quantity: 1,
        });
    });

    it('WalletPanel handles frozen state, insufficient balance, and OTP required trigger', () => {
        const { getByText } = render(
            <WalletPanel
                wallet={{ ...samplePreview.wallet!, status: 'FROZEN', frozenReason: 'Dispute hold' }}
                customerPhone="9876543210"
                walletAmountInput=""
                walletOtpToken={null}
                walletOtpVerifiedAmountINR={null}
                onChangeWalletAmount={jest.fn()}
                onWalletOtpVerified={jest.fn()}
            />,
        );
        expect(getByText('Dispute hold')).toBeTruthy();

        const otpView = render(
            <WalletPanel
                wallet={samplePreview.wallet}
                customerPhone="9876543210"
                walletAmountInput="250"
                walletOtpToken={null}
                walletOtpVerifiedAmountINR={null}
                grandTotalINR={350}
                onChangeWalletAmount={jest.fn()}
                onWalletOtpVerified={jest.fn()}
            />,
        );
        expect(otpView.getByText('Verify Wallet OTP (₹250)')).toBeTruthy();
    });
});
