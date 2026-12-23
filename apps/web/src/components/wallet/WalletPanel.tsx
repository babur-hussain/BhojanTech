import React from 'react';
import { Wallet, ShieldCheck, AlertCircle, PlusCircle, Lock } from 'lucide-react';
import type { WalletLookupSummary } from './useWalletBilling';
import { formatMoney, getActiveCurrencySymbol } from '../../utils/format';

interface WalletPanelProps {
  walletSummary: WalletLookupSummary | null;
  customerPhone: string;
  billTotalINR: number;
  useWallet: boolean;
  walletAmountINR: string;
  effectiveWalletAmount: number;
  needsOtp: boolean;
  otpRequested: boolean;
  otpInput: string;
  walletOtpToken: string;
  otpCountdownSec: number;
  otpLoading: boolean;
  walletError: string;
  canTopup: boolean;
  disabled?: boolean;
  onToggleUseWallet: (enabled: boolean) => void;
  onWalletAmountChange: (val: string) => void;
  onOtpInputChange: (val: string) => void;
  onRequestOtp: () => void;
  onVerifyOtp: () => void;
  onOpenTopup: () => void;
}

export const WalletPanel: React.FC<WalletPanelProps> = ({
  walletSummary,
  customerPhone,
  billTotalINR,
  useWallet,
  walletAmountINR,
  effectiveWalletAmount,
  needsOtp,
  otpRequested,
  otpInput,
  walletOtpToken,
  otpCountdownSec,
  otpLoading,
  walletError,
  canTopup,
  disabled,
  onToggleUseWallet,
  onWalletAmountChange,
  onOtpInputChange,
  onRequestOtp,
  onVerifyOtp,
  onOpenTopup,
}) => {
  if (!walletSummary || !walletSummary.enabled) return null;
  if (!customerPhone || customerPhone.length < 10) return null;

  const isFrozen = walletSummary.status === 'FROZEN';
  const branchBlocked = !walletSummary.branchAllowed;
  const maxUsable = Math.min(walletSummary.availableINR, +Math.max(0, billTotalINR).toFixed(2));
  const remainingBill = Math.max(0, +(billTotalINR - effectiveWalletAmount).toFixed(2));
  const mins = Math.floor(otpCountdownSec / 60);
  const secs = String(otpCountdownSec % 60).padStart(2, '0');

  return (
    <div className="bg-white rounded-xl border border-emerald-200 p-3.5 space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <Wallet size={16} className="text-emerald-700 shrink-0" />
          <div className="min-w-0">
            <div className="text-xs font-bold text-gray-900 flex items-center gap-1.5">
              Store Wallet
              <span className="text-emerald-700">{formatMoney(walletSummary.availableINR)} avail</span>
              {isFrozen && (
                <span className="inline-flex items-center gap-0.5 text-[10px] bg-red-100 text-red-700 px-1.5 py-0.5 rounded font-bold">
                  <Lock size={10} /> FROZEN
                </span>
              )}
            </div>
            <div className="text-[11px] text-gray-500">
              Paid {formatMoney(walletSummary.paidINR)} · Gift {formatMoney(walletSummary.giftINR)} · Bonus {formatMoney(walletSummary.bonusINR)}
              {walletSummary.heldINR > 0 ? ` · Held ${formatMoney(walletSummary.heldINR)}` : ''}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {canTopup && !isFrozen && (
            <button
              type="button"
              disabled={disabled}
              onClick={onOpenTopup}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-50 text-emerald-700 border border-emerald-200 text-xs font-bold hover:bg-emerald-100"
            >
              <PlusCircle size={12} /> Top Up
            </button>
          )}
          <label className="inline-flex items-center gap-1.5 text-xs font-bold text-gray-700 cursor-pointer">
            <input
              type="checkbox"
              checked={useWallet}
              disabled={disabled || isFrozen || branchBlocked || maxUsable <= 0}
              onChange={(e) => onToggleUseWallet(e.target.checked)}
              className="w-4 h-4 accent-emerald-700"
            />
            Pay with Wallet
          </label>
        </div>
      </div>

      {branchBlocked && (
        <div className="flex items-center gap-1.5 text-[11px] text-amber-700 bg-amber-50 px-2.5 py-1.5 rounded-lg">
          <AlertCircle size={13} /> Wallet spending is restricted to selected branches.
        </div>
      )}

      {useWallet && !isFrozen && !branchBlocked && (
        <div className="pt-2 border-t border-gray-100 space-y-2">
          <div className="flex items-center gap-2">
            <label className="text-xs font-semibold text-gray-600 shrink-0">Use Amount ({getActiveCurrencySymbol()})</label>
            <input
              type="number"
              min="0"
              max={maxUsable}
              step="0.01"
              disabled={disabled}
              value={walletAmountINR}
              onChange={(e) => {
                const n = Number(e.target.value);
                if (e.target.value === '' || (Number.isFinite(n) && n >= 0 && n <= maxUsable)) {
                  onWalletAmountChange(e.target.value);
                } else if (Number.isFinite(n) && n > maxUsable) {
                  onWalletAmountChange(String(maxUsable));
                }
              }}
              className="w-28 border border-gray-300 rounded-lg px-2.5 py-1 text-xs font-bold"
            />
            <button
              type="button"
              onClick={() => onWalletAmountChange(String(maxUsable))}
              className="text-[11px] font-bold text-emerald-700 bg-emerald-50 px-2 py-1 rounded border border-emerald-200"
            >
              Max ({formatMoney(maxUsable)})
            </button>
            <span className="ml-auto text-xs font-semibold text-gray-600">
              Remaining due: <b className="text-gray-900">{formatMoney(remainingBill)}</b>
            </span>
          </div>

          {needsOtp && (
            <div className="bg-amber-50 border border-amber-200 rounded-lg p-2.5 space-y-2">
              {walletOtpToken ? (
                <div className="flex items-center justify-between text-xs text-emerald-800 font-bold">
                  <span className="flex items-center gap-1">
                    <ShieldCheck size={14} className="text-emerald-700" /> Customer OTP Verified
                  </span>
                  <span className="font-mono">{mins}:{secs}</span>
                </div>
              ) : !otpRequested ? (
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] text-amber-900 font-semibold">
                    OTP required above {formatMoney(walletSummary.otpThresholdINR ?? 0)} wallet spend
                  </span>
                  <button
                    type="button"
                    disabled={otpLoading || effectiveWalletAmount <= 0}
                    onClick={onRequestOtp}
                    className="px-3 py-1 bg-amber-600 text-white rounded-lg text-xs font-bold hover:bg-amber-700 disabled:opacity-50"
                  >
                    {otpLoading ? 'Sending…' : 'Send OTP'}
                  </button>
                </div>
              ) : (
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    maxLength={6}
                    value={otpInput}
                    onChange={(e) => onOtpInputChange(e.target.value.replace(/\D/g, ''))}
                    placeholder="6-digit OTP"
                    className="w-32 border border-amber-300 bg-white rounded-lg px-2.5 py-1 text-xs font-mono font-bold tracking-widest"
                  />
                  <button
                    type="button"
                    disabled={otpLoading || otpInput.length !== 6}
                    onClick={onVerifyOtp}
                    className="px-3 py-1 bg-emerald-700 text-white rounded-lg text-xs font-bold hover:bg-emerald-800 disabled:opacity-50"
                  >
                    {otpLoading ? 'Verifying…' : 'Verify OTP'}
                  </button>
                  <button
                    type="button"
                    disabled={otpLoading}
                    onClick={onRequestOtp}
                    className="text-[11px] text-amber-800 underline"
                  >
                    Resend
                  </button>
                </div>
              )}
            </div>
          )}

          {walletError && <p className="text-xs text-red-600 font-semibold">{walletError}</p>}
        </div>
      )}
    </div>
  );
};
