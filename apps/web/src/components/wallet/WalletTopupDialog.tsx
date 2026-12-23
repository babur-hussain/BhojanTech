import React, { useState } from 'react';
import { X, Loader2, Wallet } from 'lucide-react';
import { api } from '../../utils/api';
import { formatMoney, getActiveCurrencySymbol } from '../../utils/format';

interface WalletTopupDialogProps {
  open: boolean;
  customerPhone: string;
  customerName?: string;
  plans: any[];
  onClose: () => void;
  onSuccess: () => void;
}

export const WalletTopupDialog: React.FC<WalletTopupDialogProps> = ({
  open,
  customerPhone,
  customerName,
  plans,
  onClose,
  onSuccess,
}) => {
  const [selectedPlanId, setSelectedPlanId] = useState<string>('');
  const [customAmount, setCustomAmount] = useState<string>('');
  const [method, setMethod] = useState<'CASH' | 'UPI_COUNTER' | 'CARD_COUNTER'>('CASH');
  const [paymentRef, setPaymentRef] = useState('');
  const [shiftRef, setShiftRef] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (!customerPhone || customerPhone.length < 10) {
      setError('Enter a valid 10-digit customer mobile number first.');
      return;
    }
    if (!selectedPlanId && (!customAmount || Number(customAmount) <= 0)) {
      setError('Select a top-up plan or enter an amount.');
      return;
    }
    if ((method === 'UPI_COUNTER' || method === 'CARD_COUNTER') && !paymentRef.trim()) {
      setError('Payment reference is required for UPI / Card counter top-ups.');
      return;
    }

    try {
      setSubmitting(true);
      await api.post('/wallet/topup/counter', {
        customerPhone,
        customerName: customerName || undefined,
        ...(selectedPlanId ? { planId: selectedPlanId } : { amountINR: Number(customAmount) }),
        method,
        ...(paymentRef.trim() ? { paymentRef: paymentRef.trim() } : {}),
        ...(shiftRef.trim() ? { shiftOrRegisterRef: shiftRef.trim() } : {}),
        idempotencyKey: `cnt_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`,
      });
      setSelectedPlanId('');
      setCustomAmount('');
      setPaymentRef('');
      onSuccess();
      onClose();
    } catch (err: any) {
      setError(err?.response?.data?.error || 'Counter top-up failed');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md overflow-hidden">
        <div className="bg-maroon text-white px-5 py-3.5 flex items-center justify-between">
          <div className="flex items-center gap-2 font-bold">
            <Wallet size={18} /> Counter Wallet Top-Up
          </div>
          <button type="button" onClick={onClose} className="hover:opacity-80">
            <X size={18} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          <div className="text-xs bg-gray-50 border rounded-lg px-3 py-2 text-gray-700">
            Customer: <b>{customerName || 'Guest'}</b> ({customerPhone?.startsWith('+') ? customerPhone : customerPhone})
          </div>

          {plans.length > 0 && (
            <div>
              <label className="text-xs font-bold text-gray-600 uppercase block mb-1.5">
                Top-Up Plans
              </label>
              <div className="grid grid-cols-2 gap-2">
                {plans.map((p) => {
                  const active = selectedPlanId === p._id;
                  return (
                    <button
                      type="button"
                      key={p._id}
                      onClick={() => {
                        setSelectedPlanId(active ? '' : p._id);
                        if (!active) setCustomAmount('');
                      }}
                      className={`text-left p-2.5 rounded-xl border text-xs transition-all ${
                        active
                          ? 'border-maroon bg-red-50 text-maroon font-bold'
                          : 'border-gray-200 hover:border-gray-300'
                      }`}
                    >
                      <div className="font-bold">{formatMoney(p.amountINR)}</div>
                      <div className="text-[11px] text-emerald-700 font-semibold">
                        {p.computedBonusINR > 0 ? `+${formatMoney(p.computedBonusINR)} bonus` : p.name}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <div>
            <label className="text-xs font-bold text-gray-600 uppercase block mb-1">
              {plans.length > 0 ? `Or Custom Amount (${getActiveCurrencySymbol()})` : `Top-Up Amount (${getActiveCurrencySymbol()})`}
            </label>
            <input
              type="number"
              min="1"
              value={customAmount}
              onChange={(e) => {
                setCustomAmount(e.target.value);
                if (e.target.value) setSelectedPlanId('');
              }}
              placeholder="e.g. 1000"
              className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm font-semibold"
            />
          </div>

          <div>
            <label className="text-xs font-bold text-gray-600 uppercase block mb-1">Payment Method</label>
            <div className="grid grid-cols-3 gap-2">
              {([
                { id: 'CASH', label: 'Cash' },
                { id: 'UPI_COUNTER', label: 'UPI' },
                { id: 'CARD_COUNTER', label: 'Card' },
              ] as const).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setMethod(m.id)}
                  className={`py-2 rounded-lg text-xs font-bold border ${
                    method === m.id
                      ? 'bg-maroon text-white border-maroon'
                      : 'bg-white text-gray-700 border-gray-200'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>
          </div>

          {(method === 'UPI_COUNTER' || method === 'CARD_COUNTER') && (
            <div>
              <label className="text-xs font-bold text-gray-600 uppercase block mb-1">
                Payment Reference *
              </label>
              <input
                type="text"
                value={paymentRef}
                onChange={(e) => setPaymentRef(e.target.value)}
                placeholder="UPI UTR / Card Auth Code"
                className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm"
                required
              />
            </div>
          )}

          <div>
            <label className="text-xs font-bold text-gray-600 uppercase block mb-1">
              Shift / Register Ref (Optional)
            </label>
            <input
              type="text"
              value={shiftRef}
              onChange={(e) => setShiftRef(e.target.value)}
              placeholder="e.g. REG-1 / EVENING"
              className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm"
            />
          </div>

          {error && <p className="text-xs text-red-600 font-semibold">{error}</p>}

          <div className="flex gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="flex-1 py-2.5 border border-gray-200 rounded-lg text-sm font-semibold text-gray-600"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="flex-1 py-2.5 bg-maroon text-white rounded-lg text-sm font-bold flex items-center justify-center gap-1.5 disabled:opacity-50"
            >
              {submitting && <Loader2 size={14} className="animate-spin" />}
              Collect & Credit
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
