import type { ILoyaltySettings } from '../models/LoyaltySettings';
import {
  computeMaxRedeemablePoints,
  validateRedemptionRequest,
} from './loyaltyEngine';
import type { CouponEvaluationResult } from './couponEngine/rules';
import type { VoucherEvaluationResult } from './rewardEngine/rules';

export interface DiscountPipelineCouponInput {
  couponId?: string;
  code?: string;
  name?: string;
  type?: 'PERCENT' | 'FLAT' | 'BOGO';
  evaluation: CouponEvaluationResult;
  stacking?: {
    withTierDiscount?: boolean;
    withPointsRedemption?: boolean;
  };
}

export interface DiscountPipelineVoucherInput {
  voucherId?: string;
  code?: string;
  name?: string;
  templateKind?: 'FREE_ITEM' | 'FLAT' | 'PERCENT';
  evaluation: VoucherEvaluationResult;
  stacking?: {
    withTierDiscount?: boolean;
    withPointsRedemption?: boolean;
  };
}

export interface DiscountPipelineInput {
  subtotalINR: number;
  coupon?: DiscountPipelineCouponInput | null;
  voucher?: DiscountPipelineVoucherInput | null;
  tierDiscountPercent?: number;
  applyTierDiscount?: boolean;
  requestedRedeemPoints?: number;
  customerAvailableBalance?: number;
  customerExists?: boolean;
  loyaltySettings?: Pick<
    ILoyaltySettings,
    | 'isEnabled'
    | 'pointsPerRupeeRedemption'
    | 'minimumRedemptionPoints'
    | 'maxRedemptionPercent'
    | 'tierDiscountStacksWithPoints'
  > | null;
  manualDiscountINR?: number;
}

export interface DiscountPipelineOutput {
  subtotalINR: number;
  couponDiscountINR: number;
  couponApplied: boolean;
  voucherDiscountINR: number;
  voucherApplied: boolean;
  offerKind: 'COUPON' | 'VOUCHER' | null;
  offerDiscountINR: number;
  tierDiscountINR: number;
  droppedDiscount: 'TIER' | 'COUPON' | 'VOUCHER' | null;
  pointsDiscountINR: number;
  redeemedPoints: number;
  maxRedeemablePoints: number;
  redemptionError?: string;
  redemptionMaxAllowedPoints?: number;
  manualDiscountINR: number;
  totalDiscountINR: number;
  billAfterCouponAndTierINR: number;
  billAfterOtherDiscountsINR: number;
  netAfterDiscountsINR: number;
}

/**
 * Pure deterministic discount pipeline.
 * Ordering:
 * (1) Offer slot (ONE coupon OR ONE voucher, mutually exclusive) on eligible lines
 * (2) Tier discount on remaining subtotal if offer.stacking.withTierDiscount,
 *     else best-of (offer vs tier), dropping the smaller one
 * (3) Loyalty points redemption cap computed after offer, tier, and manual discounts
 *     (blocked if active offer sets stacking.withPointsRedemption === false)
 * (4) Manual staff discount
 * Total discounts clamped to subtotalINR.
 */
export function computeDiscountPipeline(input: DiscountPipelineInput): DiscountPipelineOutput {
  const subtotalINR = Math.max(0, +Number(input.subtotalINR || 0).toFixed(2));
  const settings = input.loyaltySettings;
  const loyaltyEnabled = settings ? settings.isEnabled !== false : false;

  const tierPct = Math.max(0, Math.min(100, Number(input.tierDiscountPercent || 0)));
  const canTier = loyaltyEnabled && Boolean(input.applyTierDiscount) && tierPct > 0;
  const tierOnFull = canTier ? +(subtotalINR * (tierPct / 100)).toFixed(2) : 0;

  let couponDiscountINR = 0;
  let voucherDiscountINR = 0;
  let tierDiscountINR = tierOnFull;
  let droppedDiscount: 'TIER' | 'COUPON' | 'VOUCHER' | null = null;

  const hasEligibleVoucher = Boolean(
    input.voucher && input.voucher.evaluation.eligible && input.voucher.evaluation.discountINR > 0
  );
  // Mutual exclusivity: voucher and coupon never stack in the same order
  const hasEligibleCoupon = Boolean(
    !hasEligibleVoucher &&
      input.coupon &&
      input.coupon.evaluation.eligible &&
      input.coupon.evaluation.discountINR > 0
  );

  const activeOfferKind: 'VOUCHER' | 'COUPON' | null = hasEligibleVoucher
    ? 'VOUCHER'
    : hasEligibleCoupon
      ? 'COUPON'
      : null;
  const activeOfferEval = hasEligibleVoucher
    ? input.voucher!.evaluation
    : hasEligibleCoupon
      ? input.coupon!.evaluation
      : null;
  const activeOfferStacking = hasEligibleVoucher
    ? input.voucher!.stacking
    : hasEligibleCoupon
      ? input.coupon!.stacking
      : undefined;

  if (activeOfferKind && activeOfferEval) {
    const offerCandidate = Math.min(subtotalINR, +activeOfferEval.discountINR.toFixed(2));
    const withTier = activeOfferStacking?.withTierDiscount === true;

    if (withTier) {
      if (activeOfferKind === 'VOUCHER') voucherDiscountINR = offerCandidate;
      else couponDiscountINR = offerCandidate;
      const remainingAfterOffer = Math.max(0, +(subtotalINR - offerCandidate).toFixed(2));
      tierDiscountINR = canTier ? +(remainingAfterOffer * (tierPct / 100)).toFixed(2) : 0;
    } else if (offerCandidate >= tierOnFull) {
      if (activeOfferKind === 'VOUCHER') voucherDiscountINR = offerCandidate;
      else couponDiscountINR = offerCandidate;
      tierDiscountINR = 0;
      if (tierOnFull > 0) droppedDiscount = 'TIER';
    } else {
      couponDiscountINR = 0;
      voucherDiscountINR = 0;
      tierDiscountINR = tierOnFull;
      droppedDiscount = activeOfferKind === 'VOUCHER' ? 'VOUCHER' : 'COUPON';
    }
  }

  const offerDiscountINR = +(couponDiscountINR + voucherDiscountINR).toFixed(2);

  const billAfterCouponAndTierINR = Math.max(
    0,
    +(subtotalINR - offerDiscountINR - tierDiscountINR).toFixed(2)
  );

  const rawManual = Math.max(0, +Number(input.manualDiscountINR || 0).toFixed(2));
  const manualDiscountINR = Math.min(billAfterCouponAndTierINR, rawManual);

  const billAfterOtherDiscountsINR = Math.max(
    0,
    +(billAfterCouponAndTierINR - manualDiscountINR).toFixed(2)
  );

  const couponApplied = couponDiscountINR > 0;
  const voucherApplied = voucherDiscountINR > 0;
  const offerApplied = couponApplied || voucherApplied;
  const pointsBlockedByOffer =
    offerApplied && activeOfferStacking?.withPointsRedemption === false;
  const pointsBlockedByTier =
    tierDiscountINR > 0 && settings?.tierDiscountStacksWithPoints === false;

  const availBalance = Math.max(0, Number(input.customerAvailableBalance || 0));
  const maxByBill =
    loyaltyEnabled && settings && !pointsBlockedByOffer && !pointsBlockedByTier
      ? computeMaxRedeemablePoints(billAfterOtherDiscountsINR, settings)
      : 0;
  const maxRedeemablePoints = Math.min(availBalance, maxByBill);

  let pointsDiscountINR = 0;
  let redeemedPoints = 0;
  let redemptionError: string | undefined;
  let redemptionMaxAllowedPoints: number | undefined;

  const reqPts = Math.max(0, Math.floor(Number(input.requestedRedeemPoints || 0)));
  if (reqPts > 0) {
    if (!loyaltyEnabled || !settings) {
      redemptionError = 'Loyalty program is currently disabled';
      redemptionMaxAllowedPoints = 0;
    } else if (pointsBlockedByOffer) {
      redemptionError = `Loyalty points cannot be combined with this ${voucherApplied ? 'voucher' : 'coupon'}`;
      redemptionMaxAllowedPoints = 0;
    } else if (pointsBlockedByTier) {
      redemptionError = 'Tier discount cannot be combined with points redemption';
      redemptionMaxAllowedPoints = 0;
    } else if (input.customerExists === false) {
      redemptionError = 'Customer not found for loyalty redemption';
    } else {
      const validation = validateRedemptionRequest({
        pointsToRedeem: reqPts,
        customerBalance: availBalance,
        billAfterOtherDiscountsINR,
        settings,
      });
      if ('error' in validation) {
        redemptionError = validation.error;
        redemptionMaxAllowedPoints = validation.maxAllowedPoints;
      } else {
        pointsDiscountINR = validation.discountINR;
        redeemedPoints = reqPts;
      }
    }
  }

  const totalDiscountINR = Math.min(
    subtotalINR,
    +(offerDiscountINR + tierDiscountINR + pointsDiscountINR + manualDiscountINR).toFixed(2)
  );
  const netAfterDiscountsINR = Math.max(0, +(subtotalINR - totalDiscountINR).toFixed(2));

  return {
    subtotalINR,
    couponDiscountINR,
    couponApplied,
    voucherDiscountINR,
    voucherApplied,
    offerKind: voucherApplied ? 'VOUCHER' : couponApplied ? 'COUPON' : null,
    offerDiscountINR,
    tierDiscountINR,
    droppedDiscount,
    pointsDiscountINR,
    redeemedPoints,
    maxRedeemablePoints,
    ...(redemptionError ? { redemptionError } : {}),
    ...(redemptionMaxAllowedPoints !== undefined ? { redemptionMaxAllowedPoints } : {}),
    manualDiscountINR,
    totalDiscountINR,
    billAfterCouponAndTierINR,
    billAfterOtherDiscountsINR,
    netAfterDiscountsINR,
  };
}
