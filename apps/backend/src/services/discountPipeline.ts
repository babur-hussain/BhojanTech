import type { ILoyaltySettings } from '../models/LoyaltySettings';
import {
  computeMaxRedeemablePoints,
  validateRedemptionRequest,
} from './loyaltyEngine';
import type { CouponEvaluationResult } from './couponEngine/rules';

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

export interface DiscountPipelineInput {
  subtotalINR: number;
  coupon?: DiscountPipelineCouponInput | null;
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
  tierDiscountINR: number;
  droppedDiscount: 'TIER' | 'COUPON' | null;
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
 * (1) Coupon on eligible lines
 * (2) Tier discount on remaining subtotal if coupon.stacking.withTierDiscount,
 *     else best-of (coupon vs tier), dropping the smaller one
 * (3) Loyalty points redemption cap computed after coupon, tier, and manual discounts
 *     (blocked if active coupon sets stacking.withPointsRedemption === false)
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
  let tierDiscountINR = tierOnFull;
  let droppedDiscount: 'TIER' | 'COUPON' | null = null;

  const hasEligibleCoupon = Boolean(
    input.coupon && input.coupon.evaluation.eligible && input.coupon.evaluation.discountINR > 0
  );

  if (hasEligibleCoupon && input.coupon) {
    const couponCandidate = Math.min(subtotalINR, +input.coupon.evaluation.discountINR.toFixed(2));
    const withTier = input.coupon.stacking?.withTierDiscount === true;

    if (withTier) {
      couponDiscountINR = couponCandidate;
      const remainingAfterCoupon = Math.max(0, +(subtotalINR - couponDiscountINR).toFixed(2));
      tierDiscountINR = canTier ? +(remainingAfterCoupon * (tierPct / 100)).toFixed(2) : 0;
    } else if (couponCandidate >= tierOnFull) {
      couponDiscountINR = couponCandidate;
      tierDiscountINR = 0;
      if (tierOnFull > 0) droppedDiscount = 'TIER';
    } else {
      couponDiscountINR = 0;
      tierDiscountINR = tierOnFull;
      droppedDiscount = 'COUPON';
    }
  }

  const billAfterCouponAndTierINR = Math.max(
    0,
    +(subtotalINR - couponDiscountINR - tierDiscountINR).toFixed(2)
  );

  const rawManual = Math.max(0, +Number(input.manualDiscountINR || 0).toFixed(2));
  const manualDiscountINR = Math.min(billAfterCouponAndTierINR, rawManual);

  const billAfterOtherDiscountsINR = Math.max(
    0,
    +(billAfterCouponAndTierINR - manualDiscountINR).toFixed(2)
  );

  const couponApplied = couponDiscountINR > 0;
  const pointsBlockedByCoupon =
    couponApplied && input.coupon?.stacking?.withPointsRedemption === false;
  const pointsBlockedByTier =
    tierDiscountINR > 0 && settings?.tierDiscountStacksWithPoints === false;

  const availBalance = Math.max(0, Number(input.customerAvailableBalance || 0));
  const maxByBill =
    loyaltyEnabled && settings && !pointsBlockedByCoupon && !pointsBlockedByTier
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
    } else if (pointsBlockedByCoupon) {
      redemptionError = 'Loyalty points cannot be combined with this coupon';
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
    +(couponDiscountINR + tierDiscountINR + pointsDiscountINR + manualDiscountINR).toFixed(2)
  );
  const netAfterDiscountsINR = Math.max(0, +(subtotalINR - totalDiscountINR).toFixed(2));

  return {
    subtotalINR,
    couponDiscountINR,
    couponApplied,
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
