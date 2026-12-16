import { useCallback, useState } from 'react';
import { api } from '../../utils/api';

export interface AppliedCouponInfo {
  couponId: string;
  name: string;
  code: string;
  type: 'PERCENT' | 'FLAT' | 'BOGO';
  discountINR: number;
  autoApplied?: boolean;
}

export interface CouponSuggestionItem {
  couponId: string;
  name: string;
  code?: string;
  description?: string;
  type: 'PERCENT' | 'FLAT' | 'BOGO';
  discountINR: number;
}

export interface CouponPipelineSummary {
  subtotalINR: number;
  couponDiscountINR: number;
  couponApplied: boolean;
  tierDiscountINR: number;
  droppedDiscount: 'TIER' | 'COUPON' | null;
  pointsDiscountINR: number;
  redeemedPoints: number;
  maxRedeemablePoints: number;
  manualDiscountINR: number;
  totalDiscountINR: number;
  netAfterDiscountsINR: number;
}

export function useCouponBilling() {
  const [couponCodeInput, setCouponCodeInput] = useState('');
  const [appliedCoupon, setAppliedCoupon] = useState<AppliedCouponInfo | null>(null);
  const [removeAutoCoupon, setRemoveAutoCoupon] = useState(false);
  const [suggestions, setSuggestions] = useState<CouponSuggestionItem[]>([]);
  const [couponError, setCouponError] = useState('');
  const [validatingCoupon, setValidatingCoupon] = useState(false);
  const [pipeline, setPipeline] = useState<CouponPipelineSummary | null>(null);

  const resetCoupon = useCallback(() => {
    setCouponCodeInput('');
    setAppliedCoupon(null);
    setRemoveAutoCoupon(false);
    setSuggestions([]);
    setCouponError('');
    setPipeline(null);
  }, []);

  const fetchEligibleCoupons = useCallback(
    async (params: {
      orderId?: string;
      customerPhone?: string;
      subtotalINR?: number;
      orderType?: string;
      forceAuto?: boolean;
    }) => {
      try {
        const qs = new URLSearchParams();
        if (params.orderId) qs.set('orderId', params.orderId);
        if (params.customerPhone) qs.set('customerPhone', params.customerPhone);
        if (params.subtotalINR !== undefined) qs.set('subtotalINR', String(params.subtotalINR));
        if (params.orderType) qs.set('orderType', params.orderType);

        const res = await api.get(`/billing/coupons/eligible?${qs.toString()}`);
        setSuggestions(res.data.suggestions || []);

        if (
          res.data.autoApply &&
          (!appliedCoupon || appliedCoupon.autoApplied) &&
          (!removeAutoCoupon || params.forceAuto)
        ) {
          setAppliedCoupon({
            ...res.data.autoApply,
            autoApplied: true,
          });
          setCouponError('');
        }
      } catch {
        // Non-fatal
      }
    },
    [appliedCoupon, removeAutoCoupon]
  );

  const applyCouponCode = useCallback(
    async (params: {
      code: string;
      orderId?: string;
      lines?: { menuItemId?: string; categoryId?: string; name?: string; quantity: number; lineTotalINR: number }[];
      subtotalINR?: number;
      customerPhone?: string;
      orderType?: string;
      applyTierDiscount?: boolean;
      manualDiscountINR?: number;
      redeemPoints?: number;
    }) => {
      const clean = params.code.trim().toUpperCase();
      if (!clean) {
        setCouponError('Please enter a coupon code');
        return false;
      }
      setValidatingCoupon(true);
      setCouponError('');
      try {
        const res = await api.post('/billing/coupon/validate', {
          code: clean,
          orderId: params.orderId,
          lines: params.lines,
          subtotalINR: params.subtotalINR,
          customerPhone: params.customerPhone,
          orderType: params.orderType,
          applyTierDiscount: params.applyTierDiscount,
          manualDiscountINR: params.manualDiscountINR,
          redeemPoints: params.redeemPoints,
        });
        if (!res.data.evaluation?.eligible) {
          setCouponError(res.data.evaluation?.reasonMessage || 'Coupon is not eligible');
          return false;
        }
        setAppliedCoupon({
          couponId: res.data.coupon.couponId,
          name: res.data.coupon.name,
          code: res.data.coupon.code,
          type: res.data.coupon.type,
          discountINR: res.data.pipeline?.couponDiscountINR ?? res.data.evaluation.discountINR,
          autoApplied: false,
        });
        setCouponCodeInput(clean);
        setRemoveAutoCoupon(false);
        if (res.data.pipeline) setPipeline(res.data.pipeline);
        return true;
      } catch (err: any) {
        setCouponError(err?.response?.data?.error || 'Failed to validate coupon');
        return false;
      } finally {
        setValidatingCoupon(false);
      }
    },
    []
  );

  const clearAppliedCoupon = useCallback(() => {
    if (appliedCoupon?.autoApplied) {
      setRemoveAutoCoupon(true);
    }
    setAppliedCoupon(null);
    setCouponCodeInput('');
    setCouponError('');
    setPipeline(null);
  }, [appliedCoupon]);

  return {
    couponCodeInput,
    setCouponCodeInput,
    appliedCoupon,
    setAppliedCoupon,
    removeAutoCoupon,
    setRemoveAutoCoupon,
    suggestions,
    couponError,
    setCouponError,
    validatingCoupon,
    pipeline,
    setPipeline,
    fetchEligibleCoupons,
    applyCouponCode,
    clearAppliedCoupon,
    resetCoupon,
  };
}
