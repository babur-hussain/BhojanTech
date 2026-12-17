import { useCallback, useState } from 'react';
import { api } from '../../utils/api';

export interface AppliedVoucherInfo {
  voucherId: string;
  name: string;
  code: string;
  templateKind: 'FREE_ITEM' | 'FLAT' | 'PERCENT';
  discountINR: number;
}

export interface SuggestedFreeItem {
  menuItemId: string;
  name?: string;
  quantity: number;
}

export interface StampPreviewItem {
  programId: string;
  name: string;
  artwork?: { emoji?: string };
  stampsRequired: number;
  currentStamps: number;
  stampsToAdd: number;
  willComplete: boolean;
  rewardName: string;
}

export function useRewardBilling() {
  const [voucherCodeInput, setVoucherCodeInput] = useState('');
  const [appliedVoucher, setAppliedVoucher] = useState<AppliedVoucherInfo | null>(null);
  const [activeVouchers, setActiveVouchers] = useState<any[]>([]);
  const [claimableRewards, setClaimableRewards] = useState<any[]>([]);
  const [stampsPreview, setStampsPreview] = useState<StampPreviewItem[]>([]);
  const [voucherError, setVoucherError] = useState('');
  const [suggestedAddition, setSuggestedAddition] = useState<SuggestedFreeItem | null>(null);
  const [validatingVoucher, setValidatingVoucher] = useState(false);
  const [claimingRewardId, setClaimingRewardId] = useState<string | null>(null);
  const [voucherPipeline, setVoucherPipeline] = useState<any>(null);

  const resetRewards = useCallback(() => {
    setVoucherCodeInput('');
    setAppliedVoucher(null);
    setActiveVouchers([]);
    setClaimableRewards([]);
    setStampsPreview([]);
    setVoucherError('');
    setSuggestedAddition(null);
    setVoucherPipeline(null);
  }, []);

  const hydrateFromCustomerLookup = useCallback((lookupData: any) => {
    if (!lookupData) return;
    setActiveVouchers(Array.isArray(lookupData.vouchers) ? lookupData.vouchers : []);
    setClaimableRewards(Array.isArray(lookupData.claimableRewards) ? lookupData.claimableRewards : []);
    if (Array.isArray(lookupData.stampsPreview)) {
      setStampsPreview(lookupData.stampsPreview);
    }
  }, []);

  const applyVoucherCode = useCallback(
    async (params: {
      code: string;
      orderId?: string;
      lines?: { menuItemId?: string; categoryId?: string; name?: string; quantity: number; lineTotalINR: number }[];
      subtotalINR?: number;
      customerPhone?: string;
      orderType?: string;
      manualDiscountINR?: number;
      redeemPoints?: number;
    }) => {
      const clean = params.code.trim().toUpperCase();
      if (!clean) {
        setVoucherError('Enter a voucher code');
        return false;
      }
      setValidatingVoucher(true);
      setVoucherError('');
      setSuggestedAddition(null);
      try {
        const res = await api.post('/billing/voucher/validate', {
          code: clean,
          orderId: params.orderId,
          lines: params.lines,
          subtotalINR: params.subtotalINR,
          customerPhone: params.customerPhone,
          orderType: params.orderType,
          manualDiscountINR: params.manualDiscountINR,
          redeemPoints: params.redeemPoints,
        });
        const ev = res.data.evaluation;
        if (!ev?.eligible) {
          setVoucherError(ev?.reasonMessage || 'Voucher is not eligible');
          if (ev?.suggestedAddition) {
            setSuggestedAddition(ev.suggestedAddition);
          }
          setVoucherCodeInput(clean);
          return false;
        }
        setAppliedVoucher({
          voucherId: res.data.voucher._id,
          name: res.data.voucher.name,
          code: res.data.voucher.code,
          templateKind: res.data.voucher.templateSnapshot?.kind || 'FLAT',
          discountINR: res.data.pipeline?.voucherDiscountINR ?? ev.discountINR,
        });
        setVoucherCodeInput(clean);
        setSuggestedAddition(null);
        if (res.data.pipeline) setVoucherPipeline(res.data.pipeline);
        return true;
      } catch (err: any) {
        setVoucherError(err?.response?.data?.error || 'Failed to validate voucher');
        return false;
      } finally {
        setValidatingVoucher(false);
      }
    },
    []
  );

  const claimRewardAtPos = useCallback(
    async (rewardId: string, customerPhone: string) => {
      setClaimingRewardId(rewardId);
      setVoucherError('');
      try {
        const res = await api.post(`/billing/rewards/${rewardId}/claim`, {
          customerPhone,
          idempotencyKey: `pos-claim-${rewardId}-${Date.now()}`,
        });
        const voucher = res.data?.voucher;
        if (voucher) {
          setActiveVouchers((prev) => [voucher, ...prev.filter((v) => v._id !== voucher._id)]);
        }
        return res.data;
      } catch (err: any) {
        setVoucherError(err?.response?.data?.error || 'Failed to claim reward');
        return null;
      } finally {
        setClaimingRewardId(null);
      }
    },
    []
  );

  const clearAppliedVoucher = useCallback(() => {
    setAppliedVoucher(null);
    setVoucherCodeInput('');
    setVoucherError('');
    setSuggestedAddition(null);
    setVoucherPipeline(null);
  }, []);

  return {
    voucherCodeInput,
    setVoucherCodeInput,
    appliedVoucher,
    setAppliedVoucher,
    activeVouchers,
    setActiveVouchers,
    claimableRewards,
    stampsPreview,
    setStampsPreview,
    voucherError,
    setVoucherError,
    suggestedAddition,
    validatingVoucher,
    claimingRewardId,
    voucherPipeline,
    hydrateFromCustomerLookup,
    applyVoucherCode,
    claimRewardAtPos,
    clearAppliedVoucher,
    resetRewards,
  };
}
