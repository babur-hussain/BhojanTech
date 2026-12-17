import { useCallback, useEffect, useState } from 'react';
import { api } from '../../utils/api';

export interface WalletLookupSummary {
  enabled: boolean;
  status: string;
  availableINR: number;
  paidINR: number;
  giftINR: number;
  bonusINR: number;
  heldINR: number;
  maxUsableINR: number;
  branchAllowed: boolean;
  otpRequired: boolean;
  otpThresholdINR: number | null;
}

export function useWalletBilling() {
  const [walletSummary, setWalletSummary] = useState<WalletLookupSummary | null>(null);
  const [useWallet, setUseWallet] = useState(false);
  const [walletAmountINR, setWalletAmountINR] = useState<string>('');
  const [otpRequested, setOtpRequested] = useState(false);
  const [otpInput, setOtpInput] = useState('');
  const [walletOtpToken, setWalletOtpToken] = useState('');
  const [tokenExpiresAt, setTokenExpiresAt] = useState<number | null>(null);
  const [otpCountdownSec, setOtpCountdownSec] = useState(0);
  const [otpLoading, setOtpLoading] = useState(false);
  const [walletError, setWalletError] = useState('');
  const [topupPlans, setTopupPlans] = useState<any[]>([]);

  useEffect(() => {
    if (!tokenExpiresAt) {
      setOtpCountdownSec(0);
      return;
    }
    const tick = () => {
      const rem = Math.max(0, Math.floor((tokenExpiresAt - Date.now()) / 1000));
      setOtpCountdownSec(rem);
      if (rem <= 0) {
        setWalletOtpToken('');
        setTokenExpiresAt(null);
      }
    };
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [tokenExpiresAt]);

  const syncFromWalletPayload = useCallback(
    (wallet: WalletLookupSummary | null | undefined, billTotalINR = 0) => {
      if (!wallet || !wallet.enabled) {
        setWalletSummary(wallet || null);
        setUseWallet(false);
        setWalletAmountINR('');
        return;
      }
      const computedMax =
        wallet.status === 'ACTIVE' && wallet.branchAllowed && billTotalINR > 0
          ? Math.min(wallet.availableINR, +billTotalINR.toFixed(2))
          : wallet.maxUsableINR;
      setWalletSummary({ ...wallet, maxUsableINR: computedMax });
      if (useWallet) {
        const curNum = Number(walletAmountINR || 0);
        if (curNum > computedMax) {
          setWalletAmountINR(String(computedMax));
        }
      }
    },
    [useWallet, walletAmountINR]
  );

  const toggleUseWallet = useCallback(
    (enabled: boolean, billTotalINR: number) => {
      setWalletError('');
      setUseWallet(enabled);
      if (enabled && walletSummary) {
        const cap = Math.min(walletSummary.availableINR, +Math.max(0, billTotalINR).toFixed(2));
        setWalletAmountINR(cap > 0 ? String(cap) : '');
      } else if (!enabled) {
        setWalletAmountINR('');
        setOtpRequested(false);
        setOtpInput('');
        setWalletOtpToken('');
        setTokenExpiresAt(null);
      }
    },
    [walletSummary]
  );

  const resetWalletBilling = useCallback(() => {
    setWalletSummary(null);
    setUseWallet(false);
    setWalletAmountINR('');
    setOtpRequested(false);
    setOtpInput('');
    setWalletOtpToken('');
    setTokenExpiresAt(null);
    setWalletError('');
  }, []);

  const loadTopupPlans = useCallback(async () => {
    try {
      const res = await api.get('/wallet/plans');
      setTopupPlans((res.data?.plans || []).filter((p: any) => p.isActive !== false));
    } catch {
      setTopupPlans([]);
    }
  }, []);

  const requestSpendOtp = useCallback(async (customerPhone: string, amountINR: number) => {
    setWalletError('');
    try {
      setOtpLoading(true);
      await api.post('/billing/wallet/otp/request', { customerPhone, amountINR });
      setOtpRequested(true);
      return true;
    } catch (err: any) {
      setWalletError(err?.response?.data?.error || 'Failed to send wallet OTP');
      return false;
    } finally {
      setOtpLoading(false);
    }
  }, []);

  const verifySpendOtp = useCallback(async (customerPhone: string, amountINR: number, otp: string) => {
    setWalletError('');
    try {
      setOtpLoading(true);
      const res = await api.post('/billing/wallet/otp/verify', { customerPhone, amountINR, otp });
      setWalletOtpToken(res.data.walletOtpToken);
      setTokenExpiresAt(Date.now() + (res.data.expiresInSeconds || 300) * 1000);
      setOtpRequested(false);
      setOtpInput('');
      return true;
    } catch (err: any) {
      setWalletError(err?.response?.data?.error || 'Invalid OTP');
      return false;
    } finally {
      setOtpLoading(false);
    }
  }, []);

  const parsedWalletAmount = useWallet ? Math.max(0, Number(walletAmountINR || 0)) : 0;
  const maxAllowed = walletSummary?.maxUsableINR ?? 0;
  const effectiveWalletAmount = Math.min(parsedWalletAmount, maxAllowed);

  const needsOtp = Boolean(
    useWallet &&
      effectiveWalletAmount > 0 &&
      walletSummary?.otpThresholdINR !== null &&
      walletSummary?.otpThresholdINR !== undefined &&
      effectiveWalletAmount > walletSummary.otpThresholdINR
  );

  return {
    walletSummary,
    useWallet,
    walletAmountINR,
    effectiveWalletAmount,
    setWalletAmountINR: (v: string) => {
      setWalletError('');
      // Clear previous OTP verification if cashier raises wallet amount above verified token
      if (walletOtpToken && Number(v) > effectiveWalletAmount) {
        setWalletOtpToken('');
        setTokenExpiresAt(null);
      }
      setWalletAmountINR(v);
    },
    toggleUseWallet,
    syncFromWalletPayload,
    resetWalletBilling,
    needsOtp,
    otpRequested,
    otpInput,
    setOtpInput,
    walletOtpToken,
    otpCountdownSec,
    otpLoading,
    requestSpendOtp,
    verifySpendOtp,
    walletError,
    setWalletError,
    topupPlans,
    loadTopupPlans,
  };
}
