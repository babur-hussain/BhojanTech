import { useState } from 'react';
import { Gift, Plus, Sparkles, X, ChevronDown, ChevronUp } from 'lucide-react';
import type { AppliedVoucherInfo, SuggestedFreeItem } from './useRewardBilling';
import { formatMoney } from '../../utils/format';

interface VoucherPanelProps {
  voucherCodeInput: string;
  onVoucherCodeInputChange: (val: string) => void;
  appliedVoucher: AppliedVoucherInfo | null;
  hasActiveCoupon: boolean;
  activeVouchers: any[];
  claimableRewards: any[];
  customerPhone: string;
  voucherError: string;
  suggestedAddition: SuggestedFreeItem | null;
  validatingVoucher: boolean;
  claimingRewardId: string | null;
  onApply: (code: string) => void;
  onRemove: () => void;
  onAddFreeItem?: (item: SuggestedFreeItem) => void;
  onClaimReward?: (rewardId: string) => void;
  disabled?: boolean;
}

export function VoucherPanel({
  voucherCodeInput,
  onVoucherCodeInputChange,
  appliedVoucher,
  hasActiveCoupon,
  activeVouchers,
  claimableRewards,
  customerPhone,
  voucherError,
  suggestedAddition,
  validatingVoucher,
  claimingRewardId,
  onApply,
  onRemove,
  onAddFreeItem,
  onClaimReward,
  disabled = false,
}: VoucherPanelProps) {
  const [showClaimable, setShowClaimable] = useState(false);

  return (
    <div className="bg-white rounded-xl border border-gray-200 p-3.5 space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs font-bold text-gray-800 uppercase tracking-wide">
          <Gift size={14} className="text-amber-600" />
          Reward Vouchers
        </div>
        {appliedVoucher && (
          <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 flex items-center gap-1">
            <Sparkles size={11} />
            {appliedVoucher.code} (−{formatMoney(appliedVoucher.discountINR)})
            {!disabled && (
              <button type="button" onClick={onRemove} title="Remove voucher" className="ml-1 hover:opacity-75">
                <X size={12} />
              </button>
            )}
          </span>
        )}
      </div>

      {hasActiveCoupon && !appliedVoucher && (
        <p className="text-[11px] text-amber-700 bg-amber-50 rounded-lg px-2.5 py-1">
          One offer per order: applying a voucher will replace the active coupon.
        </p>
      )}

      {!disabled && (
        <div className="flex gap-2">
          <input
            type="text"
            value={voucherCodeInput}
            onChange={(e) => onVoucherCodeInputChange(e.target.value.toUpperCase())}
            placeholder="Enter voucher code"
            maxLength={24}
            className="flex-1 px-3 py-1.5 border border-gray-200 rounded-lg text-xs font-mono uppercase focus:ring-2 focus:ring-amber-500/30 outline-none"
          />
          <button
            type="button"
            disabled={validatingVoucher || !voucherCodeInput.trim()}
            onClick={() => onApply(voucherCodeInput)}
            className="px-3.5 py-1.5 bg-amber-600 text-white rounded-lg text-xs font-bold disabled:opacity-50 hover:bg-amber-700"
          >
            {validatingVoucher ? 'Checking...' : 'Apply'}
          </button>
        </div>
      )}

      {voucherError && (
        <div className="text-xs font-semibold text-red-600 bg-red-50 border border-red-200 rounded-lg px-2.5 py-1.5 flex items-center justify-between gap-2">
          <span>{voucherError}</span>
          {suggestedAddition && onAddFreeItem && (
            <button
              type="button"
              onClick={() => onAddFreeItem(suggestedAddition)}
              className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1 bg-maroon text-white rounded-md text-[11px] font-bold"
            >
              <Plus size={11} /> Add Free Item
            </button>
          )}
        </div>
      )}

      {!disabled && activeVouchers.length > 0 && !appliedVoucher && (
        <div className="flex flex-wrap gap-1.5">
          {activeVouchers.map((v: any) => (
            <button
              key={v._id || v.code}
              type="button"
              onClick={() => onApply(v.code)}
              className="text-[11px] font-semibold bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-200 rounded-full px-2.5 py-1 transition"
            >
              {v.code} · {v.templateSnapshot?.name || 'Voucher'}
            </button>
          ))}
        </div>
      )}

      {!disabled && customerPhone && claimableRewards.length > 0 && onClaimReward && (
        <div className="pt-1 border-t border-gray-100">
          <button
            type="button"
            onClick={() => setShowClaimable((s) => !s)}
            className="flex items-center justify-between w-full text-[11px] font-bold text-gray-600 hover:text-maroon"
          >
            <span>Claim Points for Reward ({claimableRewards.filter((r) => r.canClaim).length} available)</span>
            {showClaimable ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
          </button>
          {showClaimable && (
            <div className="mt-2 space-y-1.5 max-h-40 overflow-y-auto">
              {claimableRewards.map((rw: any) => (
                <div key={rw._id} className="flex items-center justify-between text-xs bg-gray-50 rounded-lg px-2.5 py-1.5">
                  <div>
                    <div className="font-semibold text-gray-800">{rw.name}</div>
                    <div className="text-[10px] text-gray-500">
                      {rw.costPoints} pts {!rw.canClaim && rw.lockedMessage ? `· ${rw.lockedMessage}` : ''}
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={!rw.canClaim || claimingRewardId === rw._id}
                    onClick={() => onClaimReward(rw._id)}
                    className="px-2.5 py-1 rounded-md text-[11px] font-bold bg-maroon text-white disabled:opacity-40"
                  >
                    {claimingRewardId === rw._id ? '...' : 'Claim'}
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
