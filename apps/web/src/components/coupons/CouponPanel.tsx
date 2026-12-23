import { Ticket, Sparkles, X } from 'lucide-react';
import type { AppliedCouponInfo, CouponPipelineSummary, CouponSuggestionItem } from './useCouponBilling';
import { formatMoney } from '../../utils/format';

interface CouponPanelProps {
  couponCodeInput: string;
  onCouponCodeInputChange: (val: string) => void;
  appliedCoupon: AppliedCouponInfo | null;
  suggestions: CouponSuggestionItem[];
  couponError: string;
  validatingCoupon: boolean;
  pipeline: CouponPipelineSummary | null;
  onApply: (code: string) => void;
  onRemove: () => void;
  disabled?: boolean;
}

export function CouponPanel({
  couponCodeInput,
  onCouponCodeInputChange,
  appliedCoupon,
  suggestions,
  couponError,
  validatingCoupon,
  pipeline,
  onApply,
  onRemove,
  disabled = false,
}: CouponPanelProps) {
  return (
    <div className="bg-white rounded-xl border border-gray-200 p-3.5 space-y-2.5">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2 text-xs font-bold text-gray-800 uppercase tracking-wide">
          <Ticket size={14} className="text-maroon" />
          Promo Coupon
        </div>
        {appliedCoupon && (
          <span
            className={`text-[11px] font-bold px-2 py-0.5 rounded-full flex items-center gap-1 ${
              appliedCoupon.autoApplied
                ? 'bg-emerald-100 text-emerald-800'
                : 'bg-red-100 text-maroon'
            }`}
          >
            {appliedCoupon.autoApplied && <Sparkles size={11} />}
            {appliedCoupon.autoApplied ? 'Auto-Applied' : 'Applied'}: {appliedCoupon.code} (−
            {formatMoney(appliedCoupon.discountINR)})
            {!disabled && (
              <button
                type="button"
                onClick={onRemove}
                title="Remove coupon"
                className="ml-1 hover:opacity-75"
              >
                <X size={12} />
              </button>
            )}
          </span>
        )}
      </div>

      {!disabled && (
        <div className="flex gap-2">
          <input
            type="text"
            value={couponCodeInput}
            onChange={(e) => onCouponCodeInputChange(e.target.value.toUpperCase())}
            placeholder="Enter promo code (e.g. SAVE20)"
            maxLength={24}
            className="flex-1 px-3 py-1.5 border border-gray-200 rounded-lg text-xs font-mono uppercase focus:ring-2 focus:ring-maroon/30 outline-none"
          />
          <button
            type="button"
            disabled={validatingCoupon || !couponCodeInput.trim()}
            onClick={() => onApply(couponCodeInput)}
            className="px-3.5 py-1.5 bg-maroon text-white rounded-lg text-xs font-bold disabled:opacity-50 hover:bg-opacity-90"
          >
            {validatingCoupon ? 'Checking...' : 'Apply'}
          </button>
        </div>
      )}

      {couponError && (
        <div className="text-xs font-semibold text-red-600 bg-red-50 border border-red-200 rounded-lg px-2.5 py-1.5">
          {couponError}
        </div>
      )}

      {!disabled && suggestions.length > 0 && !appliedCoupon && (
        <div className="flex flex-wrap gap-1.5">
          {suggestions.map((s) => (
            <button
              key={s.couponId}
              type="button"
              onClick={() => onApply(s.code || s.name)}
              className="text-[11px] font-semibold bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-200 rounded-full px-2.5 py-1 transition"
            >
              {s.code || s.name} · Save {formatMoney(s.discountINR)}
            </button>
          ))}
        </div>
      )}

      {pipeline && (pipeline.couponDiscountINR > 0 || pipeline.tierDiscountINR > 0) && (
        <div className="text-[11px] text-gray-500 bg-gray-50 rounded-lg px-2.5 py-1.5 flex flex-wrap gap-x-3 gap-y-0.5">
          <span>Coupon: −{formatMoney(pipeline.couponDiscountINR)}</span>
          {pipeline.tierDiscountINR > 0 && (
            <span>Tier: −{formatMoney(pipeline.tierDiscountINR)}</span>
          )}
          {pipeline.pointsDiscountINR > 0 && (
            <span>Points: −{formatMoney(pipeline.pointsDiscountINR)}</span>
          )}
          {pipeline.manualDiscountINR > 0 && (
            <span>Manual: −{formatMoney(pipeline.manualDiscountINR)}</span>
          )}
        </div>
      )}
    </div>
  );
}
