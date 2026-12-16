import React from 'react';
import { Gift } from 'lucide-react';
import type { LoyaltyLookupCustomer } from './useLoyaltyBilling';

interface LoyaltyPanelProps {
  customer: LoyaltyLookupCustomer | null;
  customerPhone: string;
  custLoading: boolean;
  isLoyaltyEnabled?: boolean;
  isBilled?: boolean;
  pointValue: number;
  maxRedeemablePoints: number | null;
  earnPreview: { totalPoints: number } | null;
  expiringSoon: { points: number; soonestExpiry?: string | null } | null;
  redeemPoints: string;
  onRedeemPointsChange: (val: string) => void;
  referralCode: string;
  onReferralCodeChange: (val: string) => void;
  loyaltyError?: string;
  onClearCustomer?: () => void;
}

export function LoyaltyPanel({
  customer,
  customerPhone,
  custLoading,
  isLoyaltyEnabled = true,
  isBilled = false,
  pointValue,
  maxRedeemablePoints,
  earnPreview,
  expiringSoon,
  redeemPoints,
  onRedeemPointsChange,
  referralCode,
  onReferralCodeChange,
  loyaltyError,
  onClearCustomer,
}: LoyaltyPanelProps) {
  if (customer) {
    const avail = customer.availablePoints ?? customer.loyaltyPoints ?? 0;
    const maxCap = maxRedeemablePoints !== null ? Math.min(avail, maxRedeemablePoints) : avail;

    return (
      <div className="rounded-xl overflow-hidden border border-red-100">
        <div className="bg-maroon text-white px-4 py-2.5 flex items-center justify-between text-xs">
          <div className="flex items-center gap-2">
            <span className="font-bold">{customer.name}</span>
            <span className="opacity-75">• {customer.totalVisits || 0} visits</span>
          </div>
          <div className="flex items-center gap-2">
            <span className="px-2 py-0.5 rounded-full font-bold bg-white/20 text-white">
              {customer.tier}
            </span>
            {onClearCustomer && (
              <button
                type="button"
                onClick={onClearCustomer}
                className="text-white/70 hover:text-white ml-1"
              >
                ✕
              </button>
            )}
          </div>
        </div>

        {isLoyaltyEnabled ? (
          <>
            <div className="bg-red-50 px-4 py-3 flex items-center gap-3">
              <Gift size={16} className="text-maroon shrink-0" />
              <div className="flex-1">
                <p className="text-xs text-gray-500">Available Loyalty Balance</p>
                <p className="font-black text-maroon">
                  {avail.toLocaleString()} pts
                  <span className="font-normal text-gray-500 ml-1 text-xs">
                    = ₹{(avail / (pointValue || 1)).toFixed(2)}
                  </span>
                </p>
              </div>
              <div className="flex items-center gap-1.5">
                <input
                  type="number"
                  placeholder="Redeem"
                  min={0}
                  max={maxCap}
                  value={redeemPoints}
                  onChange={(e) => onRedeemPointsChange(e.target.value)}
                  className="w-20 text-sm border border-maroon/30 rounded-lg px-2 py-1.5 bg-white text-center font-semibold"
                />
                <button
                  type="button"
                  onClick={() => onRedeemPointsChange(String(maxCap))}
                  className="text-xs font-black bg-maroon text-white px-2.5 py-1.5 rounded-lg hover:bg-opacity-90 transition"
                >
                  MAX
                </button>
              </div>
            </div>

            {(earnPreview || (expiringSoon && expiringSoon.points > 0)) && (
              <div className="bg-amber-50 px-4 py-2 border-t border-amber-100 flex items-center justify-between text-xs">
                {earnPreview && (
                  <span className="font-semibold text-amber-900">
                    Customer will earn <b>{earnPreview.totalPoints}</b> pts on this bill
                  </span>
                )}
                {expiringSoon && expiringSoon.points > 0 && (
                  <span className="text-amber-700 font-medium">
                    {expiringSoon.points} pts expiring soon
                  </span>
                )}
              </div>
            )}

            {loyaltyError && (
              <div className="bg-red-100 text-red-700 px-4 py-2 text-xs font-semibold border-t border-red-200">
                {loyaltyError}
              </div>
            )}
          </>
        ) : (
          <div className="bg-gray-50 px-4 py-2 text-xs text-gray-500">
            Loyalty program is currently disabled.
          </div>
        )}
      </div>
    );
  }

  if (customerPhone.length === 10 && !custLoading && !isBilled) {
    return (
      <div className="bg-gray-50 rounded-lg px-3 py-2.5 space-y-2 border border-gray-100">
        <div className="flex items-center gap-2 text-xs text-gray-500">
          <span className="w-2 h-2 rounded-full bg-gray-300 shrink-0" />
          New customer — profile will be created on payment
        </div>
        <div className="flex items-center gap-2">
          <label className="text-xs font-semibold text-gray-600 shrink-0">
            Referral Code (Optional)
          </label>
          <input
            type="text"
            maxLength={24}
            placeholder="e.g. AB12CD34"
            value={referralCode}
            onChange={(e) => onReferralCodeChange(e.target.value.toUpperCase())}
            className="flex-1 px-2.5 py-1.5 border border-gray-200 rounded-md text-xs font-mono uppercase bg-white focus:ring-2 focus:ring-maroon focus:border-transparent"
          />
        </div>
      </div>
    );
  }

  return null;
}
