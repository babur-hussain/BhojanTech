import React, { useState } from 'react';
import { Sparkles, Gift, MessageSquare, Store } from 'lucide-react';
import { Permission, UserRole } from '@restaurant/types';
import { useAuth } from '../../context/AuthContext';
import { api } from '../../utils/api';

export interface CustomerSuggestionItem {
  reasonCode: string;
  title: string;
  reason: string;
  estimatedCostINR: number;
  deliveryMode: 'MESSAGEABLE' | 'IN_PERSON_ONLY';
  engineAction: {
    kind: string;
    voucherKind?: 'FLAT' | 'PERCENT';
    voucherValue?: number;
    voucherName?: string;
  };
}

interface CustomerSuggestionsProps {
  customerId?: string;
  suggestions?: CustomerSuggestionItem[] | null;
  onVoucherIssued?: (code: string) => void;
}

export function CustomerSuggestions({
  customerId,
  suggestions,
  onVoucherIssued,
}: CustomerSuggestionsProps) {
  const { user } = useAuth();
  const [issuingIdx, setIssuingIdx] = useState<number | null>(null);
  const [issuedMsg, setIssuedMsg] = useState('');
  const [errMsg, setErrMsg] = useState('');

  if (!suggestions || suggestions.length === 0) return null;

  const isOwner = user?.role === UserRole.SUPER_OWNER || user?.role === UserRole.OWNER;
  const perms = user?.permissions || [];
  const canIssueManualVoucher =
    isOwner || perms.includes(Permission.LOYALTY_MANAGE) || perms.includes(Permission.SETTINGS_MANAGE);

  const handleIssueVoucher = async (s: CustomerSuggestionItem, idx: number) => {
    if (!customerId || issuingIdx !== null) return;
    setIssuingIdx(idx);
    setIssuedMsg('');
    setErrMsg('');
    try {
      const res = await api.post('/vouchers/manual', {
        customerId,
        template: {
          name: s.engineAction.voucherName || s.title,
          kind: s.engineAction.voucherKind || 'FLAT',
          value: s.engineAction.voucherValue || Math.max(50, s.estimatedCostINR || 50),
        },
        validityDays: 14,
        reason: `POS NBO suggestion: ${s.reasonCode}`,
      });
      const code = res.data?.voucher?.code;
      setIssuedMsg(code ? `Voucher ${code} issued` : 'Voucher issued');
      if (code && onVoucherIssued) onVoucherIssued(code);
    } catch (err: any) {
      setErrMsg(err?.response?.data?.error || 'Could not issue voucher');
    } finally {
      setIssuingIdx(null);
    }
  };

  return (
    <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-3 space-y-2">
      <div className="flex items-center justify-between">
        <span className="text-xs font-bold text-amber-900 flex items-center gap-1.5">
          <Sparkles size={13} className="text-amber-600" /> Next-Best-Offer Suggestions
        </span>
        {issuedMsg && <span className="text-[11px] font-bold text-emerald-700">{issuedMsg}</span>}
        {errMsg && <span className="text-[11px] font-bold text-red-600">{errMsg}</span>}
      </div>

      <div className="flex flex-wrap gap-2">
        {suggestions.map((s, idx) => (
          <div
            key={`${s.reasonCode}-${idx}`}
            className="flex items-center gap-2 bg-white border border-amber-200 rounded-lg px-2.5 py-1.5 text-xs shadow-xs"
            title={s.reason}
          >
            <div className="space-y-0.5">
              <div className="font-bold text-gray-900 flex items-center gap-1.5">
                {s.title}
                <span className="inline-flex items-center gap-0.5 text-[10px] px-1.5 py-0.5 rounded bg-gray-100 text-gray-600 font-semibold">
                  {s.deliveryMode === 'MESSAGEABLE' ? <MessageSquare size={9} /> : <Store size={9} />}
                  {s.deliveryMode === 'MESSAGEABLE' ? 'Messageable' : 'In-person only'}
                </span>
              </div>
              <div className="text-[11px] text-gray-500">{s.reason}</div>
            </div>
            {canIssueManualVoucher && customerId && s.engineAction.kind === 'ISSUE_VOUCHER' && (
              <button
                type="button"
                disabled={issuingIdx === idx}
                onClick={() => handleIssueVoucher(s, idx)}
                className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-maroon text-white text-[11px] font-bold hover:opacity-90 disabled:opacity-50 shrink-0"
              >
                <Gift size={11} />
                {issuingIdx === idx ? 'Issuing…' : 'Issue Voucher'}
              </button>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
