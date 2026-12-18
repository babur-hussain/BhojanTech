import { useCallback, useState } from 'react';
import { api } from '../../utils/api';

export interface LoyaltyLookupCustomer {
  _id: string;
  name: string;
  phone: string;
  dob?: string;
  tier: string;
  segment: string;
  loyaltyPoints: number;
  heldPoints?: number;
  availablePoints?: number;
  tierValidUntil?: string | null;
  totalVisits?: number;
  totalSpend?: number;
}

export function useLoyaltyBilling() {
  const [customer, setCustomer] = useState<LoyaltyLookupCustomer | null>(null);
  const [custLoading, setCustLoading] = useState(false);
  const [isLoyaltyEnabled, setIsLoyaltyEnabled] = useState(true);
  const [pointValue, setPointValue] = useState(1);
  const [tierDiscountPct, setTierDiscountPct] = useState(0);
  const [maxRedeemablePoints, setMaxRedeemablePoints] = useState<number | null>(null);
  const [earnPreview, setEarnPreview] = useState<{ totalPoints: number } | null>(null);
  const [expiringSoon, setExpiringSoon] = useState<{ points: number; soonestExpiry?: string | null } | null>(null);
  const [redeemPoints, setRedeemPoints] = useState('');
  const [referralCode, setReferralCode] = useState('');
  const [loyaltyError, setLoyaltyError] = useState('');
  const [lastLookupData, setLastLookupData] = useState<any>(null);
  const [suggestions, setSuggestions] = useState<any[]>([]);
  const [redemptionOtpThresholdPoints, setRedemptionOtpThresholdPoints] = useState<number | null>(null);
  const [pointsOtpToken, setPointsOtpToken] = useState('');

  const resetLoyalty = useCallback(() => {
    setCustomer(null);
    setMaxRedeemablePoints(null);
    setEarnPreview(null);
    setExpiringSoon(null);
    setTierDiscountPct(0);
    setRedeemPoints('');
    setReferralCode('');
    setLoyaltyError('');
    setLastLookupData(null);
    setSuggestions([]);
    setRedemptionOtpThresholdPoints(null);
    setPointsOtpToken('');
  }, []);

  const lookupCustomer = useCallback(async (phone: string, subtotalHint = 0): Promise<LoyaltyLookupCustomer | null> => {
    setLoyaltyError('');
    if (!phone || phone.length < 10) {
      setCustomer(null);
      setMaxRedeemablePoints(null);
      setEarnPreview(null);
      setExpiringSoon(null);
      setTierDiscountPct(0);
      return null;
    }
    try {
      setCustLoading(true);
      const res = await api.get(
        `/billing/customer/${phone}${subtotalHint > 0 ? `?subtotalINR=${subtotalHint}` : ''}`
      );
      if (res.data.found) {
        setCustomer(res.data.customer);
        setIsLoyaltyEnabled(res.data.isLoyaltyEnabled !== false);
        setPointValue(res.data.pointsPerRupeeRedemption || 1);
        setTierDiscountPct(res.data.tierDiscountPercent || 0);
        setMaxRedeemablePoints(
          typeof res.data.maxRedeemablePoints === 'number' ? res.data.maxRedeemablePoints : null
        );
        setEarnPreview(res.data.earnPreview || null);
        setExpiringSoon(res.data.expiringSoon || null);
        setLastLookupData(res.data);
        setSuggestions(Array.isArray(res.data.suggestions) ? res.data.suggestions : []);
        setRedemptionOtpThresholdPoints(
          typeof res.data.redemptionOtpThresholdPoints === 'number'
            ? res.data.redemptionOtpThresholdPoints
            : null
        );
        setPointsOtpToken('');
        return res.data.customer;
      }
      setCustomer(null);
      setMaxRedeemablePoints(null);
      setEarnPreview(null);
      setExpiringSoon(null);
      return null;
    } catch {
      setCustomer(null);
      setMaxRedeemablePoints(null);
      return null;
    } finally {
      setCustLoading(false);
    }
  }, []);

  const handleLoyaltyApiError = useCallback((err: any): string | null => {
    const data = err?.response?.data;
    if (!data) return null;
    if (typeof data.maxAllowedPoints === 'number') {
      const msg = `${data.error || 'Redemption exceeds allowed cap'} (Max allowed: ${data.maxAllowedPoints} pts)`;
      setLoyaltyError(msg);
      return msg;
    }
    if (data.code === 'REDEMPTION_FAILED' || String(data.error || '').toLowerCase().includes('redeem')) {
      setLoyaltyError(data.error);
      return data.error;
    }
    return null;
  }, []);

  const computePointsDiscount = useCallback(
    (maxBillINR: number) => {
      if (!customer || !redeemPoints) return 0;
      const pts = Number(redeemPoints);
      if (!Number.isFinite(pts) || pts <= 0) return 0;
      return Math.min(pts / (pointValue || 1), Math.max(0, maxBillINR));
    },
    [customer, redeemPoints, pointValue]
  );

  return {
    customer,
    setCustomer,
    custLoading,
    isLoyaltyEnabled,
    pointValue,
    tierDiscountPct,
    maxRedeemablePoints,
    earnPreview,
    expiringSoon,
    redeemPoints,
    setRedeemPoints,
    referralCode,
    setReferralCode,
    loyaltyError,
    lastLookupData,
    suggestions,
    redemptionOtpThresholdPoints,
    pointsOtpToken,
    setPointsOtpToken,
    setLoyaltyError,
    lookupCustomer,
    resetLoyalty,
    handleLoyaltyApiError,
    computePointsDiscount,
  };
}
