import React, { useCallback, useEffect, useState } from 'react';
import {
  Award,
  CheckCircle2,
  ClipboardCheck,
  Copy,
  CreditCard,
  Gift,
  PlusCircle,
  Search,
  Share2,
  Wallet,
  X,
} from 'lucide-react';
import { toast } from '../../utils/feedback';
import { api } from '../../utils/api';
import { useLoyaltyClub } from './LoyaltyClubContext';
import { formatMoney, getActiveCurrencySymbol } from '../../utils/format';

interface HubQuickActionsBarProps {
  canWalletTopup: boolean;
  canIssueGiftCard: boolean;
  canAdjustPoints: boolean;
  canGiftVoucher: boolean;
  canApproveWallet: boolean;
  onActionSuccess?: () => void;
}

type ActiveModal = 'topup' | 'giftcard' | 'points' | 'voucher' | null;

interface CustomerOption {
  _id: string;
  name: string;
  phone: string;
  loyaltyPoints?: number;
  tier?: string;
}

function makeIdempotencyKey(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}-${rand}`;
}

export const HubQuickActionsBar: React.FC<HubQuickActionsBarProps> = ({
  canWalletTopup,
  canIssueGiftCard,
  canAdjustPoints,
  canGiftVoucher,
  canApproveWallet,
  onActionSuccess,
}) => {
  const { moduleFlags, programName, restaurantName, navigateToSection } = useLoyaltyClub();
  const [activeModal, setActiveModal] = useState<ActiveModal>(null);
  const [pendingApprovalsCount, setPendingApprovalsCount] = useState<number>(0);

  // Shared lookup lists
  const [walletPlans, setWalletPlans] = useState<any[]>([]);
  const [rewardsList, setRewardsList] = useState<any[]>([]);

  // Counter Top-up state
  const [topupPhone, setTopupPhone] = useState('');
  const [topupName, setTopupName] = useState('');
  const [topupPlanId, setTopupPlanId] = useState<string>('');
  const [topupAmount, setTopupAmount] = useState<string>('1000');
  const [topupMethod, setTopupMethod] = useState<'CASH' | 'UPI_COUNTER' | 'CARD_COUNTER'>('CASH');
  const [topupRef, setTopupRef] = useState('');
  const [topupSubmitting, setTopupSubmitting] = useState(false);
  const [topupReceipt, setTopupReceipt] = useState<any | null>(null);

  // Gift Card state (plaintext code wiped from state on close)
  const [gcAmount, setGcAmount] = useState<string>('1000');
  const [gcRecipientName, setGcRecipientName] = useState('');
  const [gcRecipientPhone, setGcRecipientPhone] = useState('');
  const [gcMessage, setGcMessage] = useState('');
  const [gcPaymentMode, setGcPaymentMode] = useState<'CASH' | 'UPI' | 'CARD' | 'COMPLIMENTARY'>(
    'CASH'
  );
  const [gcPaymentRef, setGcPaymentRef] = useState('');
  const [gcPurchaserPhone, setGcPurchaserPhone] = useState('');
  const [gcSubmitting, setGcSubmitting] = useState(false);
  const [gcResult, setGcResult] = useState<{
    giftCard: any;
    code?: string;
    recipientName: string;
    recipientPhone: string;
  } | null>(null);

  // Customer search for Points & Voucher modals
  const [custQuery, setCustQuery] = useState('');
  const [custResults, setCustResults] = useState<CustomerOption[]>([]);
  const [custSearching, setCustSearching] = useState(false);
  const [selectedCust, setSelectedCust] = useState<CustomerOption | null>(null);

  // Adjust Points state
  const [pointsDelta, setPointsDelta] = useState<string>('100');
  const [pointsReason, setPointsReason] = useState('');
  const [pointsSubmitting, setPointsSubmitting] = useState(false);

  // Gift Voucher state
  const [voucherMode, setVoucherMode] = useState<'reward' | 'custom'>('reward');
  const [selectedRewardId, setSelectedRewardId] = useState<string>('');
  const [customOfferName, setCustomOfferName] = useState('Chef Special Complimentary Treat');
  const [customOfferType, setCustomOfferType] = useState<'FLAT' | 'PERCENT' | 'FREE_ITEM'>('FLAT');
  const [customDiscountValue, setCustomDiscountValue] = useState<string>('200');
  const [voucherValidityDays, setVoucherValidityDays] = useState<string>('30');
  const [voucherReason, setVoucherReason] = useState('');
  const [voucherSubmitting, setVoucherSubmitting] = useState(false);

  const loadPendingApprovals = useCallback(async () => {
    if (!canApproveWallet) return;
    try {
      const res = await api.get('/wallet/approvals?status=PENDING_APPROVAL');
      const refCnt = Array.isArray(res.data?.refundRequests) ? res.data.refundRequests.length : 0;
      const adjCnt = Array.isArray(res.data?.adjustmentRequests)
        ? res.data.adjustmentRequests.length
        : 0;
      setPendingApprovalsCount(refCnt + adjCnt);
    } catch {
      // Ignore if endpoint inaccessible
    }
  }, [canApproveWallet]);

  useEffect(() => {
    loadPendingApprovals();
  }, [loadPendingApprovals]);

  const closeModal = () => {
    setActiveModal(null);
    // Wipe sensitive plaintext gift card code and receipts from memory
    setGcResult(null);
    setTopupReceipt(null);
    setSelectedCust(null);
    setCustQuery('');
    setCustResults([]);
  };

  const openTopupModal = async () => {
    setTopupReceipt(null);
    setTopupPhone('');
    setTopupName('');
    setTopupPlanId('');
    setTopupAmount('1000');
    setTopupRef('');
    setActiveModal('topup');
    try {
      const res = await api.get('/wallet/plans');
      const list = Array.isArray(res.data?.plans) ? res.data.plans : [];
      setWalletPlans(list.filter((p: any) => p.isActive !== false));
    } catch {
      setWalletPlans([]);
    }
  };

  const openGiftCardModal = () => {
    setGcResult(null);
    setGcAmount('1000');
    setGcRecipientName('');
    setGcRecipientPhone('');
    setGcMessage('');
    setGcPaymentMode('CASH');
    setGcPaymentRef('');
    setGcPurchaserPhone('');
    setActiveModal('giftcard');
  };

  const openPointsModal = () => {
    setSelectedCust(null);
    setCustQuery('');
    setCustResults([]);
    setPointsDelta('100');
    setPointsReason('');
    setActiveModal('points');
  };

  const openVoucherModal = async () => {
    setSelectedCust(null);
    setCustQuery('');
    setCustResults([]);
    setVoucherReason('');
    setVoucherValidityDays('30');
    setActiveModal('voucher');
    try {
      const res = await api.get('/rewards');
      const list = Array.isArray(res.data?.rewards) ? res.data.rewards : [];
      const active = list.filter((r: any) => r.isActive !== false);
      setRewardsList(active);
      if (active.length > 0) {
        setSelectedRewardId(active[0]._id);
        setVoucherMode('reward');
      } else {
        setVoucherMode('custom');
      }
    } catch {
      setRewardsList([]);
      setVoucherMode('custom');
    }
  };

  const handleLookupTopupPhone = async () => {
    const clean = topupPhone.replace(/\D/g, '').slice(-10);
    if (clean.length !== 10) return;
    try {
      const res = await api.get(`/customers/lookup/${clean}`);
      if (res.data?.name) setTopupName(res.data.name);
    } catch {
      // Guest may be new; server auto-creates customer on counter top-up
    }
  };

  const handleCustomerSearch = async (q: string) => {
    setCustQuery(q);
    if (q.trim().length < 2) {
      setCustResults([]);
      return;
    }
    setCustSearching(true);
    try {
      const res = await api.get(`/customers?search=${encodeURIComponent(q.trim())}&limit=8`);
      const rows = Array.isArray(res.data?.customers) ? res.data.customers : [];
      setCustResults(rows);
    } catch {
      setCustResults([]);
    } finally {
      setCustSearching(false);
    }
  };

  const handleSubmitTopup = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanPhone = topupPhone.replace(/\D/g, '').slice(-10);
    if (!/^[6-9]\d{9}$/.test(cleanPhone)) {
      toast.error('Enter a valid 10-digit Indian mobile number.');
      return;
    }
    if ((topupMethod === 'UPI_COUNTER' || topupMethod === 'CARD_COUNTER') && !topupRef.trim()) {
      toast.error('Payment reference is required for UPI / Card counter top-ups.');
      return;
    }

    setTopupSubmitting(true);
    try {
      const payload: any = {
        customerPhone: cleanPhone,
        ...(topupName.trim() ? { customerName: topupName.trim() } : {}),
        method: topupMethod,
        ...(topupRef.trim() ? { paymentRef: topupRef.trim() } : {}),
        idempotencyKey: makeIdempotencyKey('topup'),
      };
      if (topupPlanId) {
        payload.planId = topupPlanId;
      } else {
        payload.amountINR = Number(topupAmount);
      }

      const res = await api.post('/wallet/topup/counter', payload);
      setTopupReceipt({
        customerPhone: cleanPhone,
        customerName: topupName.trim() || 'Guest',
        topup: res.data?.topup,
        wallet: res.data?.wallet,
      });
      toast.success('Counter wallet top-up recorded');
      onActionSuccess?.();
    } catch (err: any) {
      toast.error(err?.response?.data?.error || 'Counter top-up failed');
    } finally {
      setTopupSubmitting(false);
    }
  };

  const handleSubmitGiftCard = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanRecipient = gcRecipientPhone.replace(/\D/g, '').slice(-10);
    if (!gcRecipientName.trim()) {
      toast.error('Recipient name is required.');
      return;
    }
    if (!/^[6-9]\d{9}$/.test(cleanRecipient)) {
      toast.error('Enter a valid 10-digit recipient mobile number.');
      return;
    }
    if ((gcPaymentMode === 'UPI' || gcPaymentMode === 'CARD') && !gcPaymentRef.trim()) {
      toast.error('Payment reference is required for UPI / Card issuance.');
      return;
    }
    const cleanPurchaser = gcPurchaserPhone.replace(/\D/g, '').slice(-10);

    setGcSubmitting(true);
    try {
      const res = await api.post('/giftcards/issue', {
        amountINR: Number(gcAmount),
        recipient: {
          name: gcRecipientName.trim(),
          phone: cleanRecipient,
          ...(gcMessage.trim() ? { message: gcMessage.trim() } : {}),
        },
        paymentMode: gcPaymentMode,
        ...(gcPaymentRef.trim() ? { paymentRef: gcPaymentRef.trim() } : {}),
        ...(cleanPurchaser.length === 10 ? { purchaserPhone: cleanPurchaser } : {}),
        idempotencyKey: makeIdempotencyKey('gc'),
      });
      setGcResult({
        giftCard: res.data?.giftCard,
        code: res.data?.code,
        recipientName: gcRecipientName.trim(),
        recipientPhone: cleanRecipient,
      });
      toast.success('Gift Card issued! Save or share the one-time code now.');
      onActionSuccess?.();
    } catch (err: any) {
      toast.error(err?.response?.data?.error || 'Failed to issue gift card');
    } finally {
      setGcSubmitting(false);
    }
  };

  const handleSubmitPoints = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedCust) {
      toast.error('Select a customer first.');
      return;
    }
    const pts = Math.round(Number(pointsDelta));
    if (!Number.isFinite(pts) || pts === 0) {
      toast.error('Enter a non-zero points adjustment.');
      return;
    }
    if (pointsReason.trim().length < 5) {
      toast.error('Reason must be at least 5 characters.');
      return;
    }

    setPointsSubmitting(true);
    try {
      await api.post(`/loyalty/${selectedCust._id}/adjust`, {
        points: pts,
        reason: pointsReason.trim(),
        idempotencyKey: makeIdempotencyKey('ptadj'),
      });
      toast.success(`Adjusted ${pts > 0 ? `+${pts}` : pts} pts for ${selectedCust.name}`);
      closeModal();
      onActionSuccess?.();
    } catch (err: any) {
      toast.error(err?.response?.data?.error || 'Failed to adjust points');
    } finally {
      setPointsSubmitting(false);
    }
  };

  const handleSubmitVoucher = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedCust) {
      toast.error('Select a customer first.');
      return;
    }
    if (voucherReason.trim().length < 5) {
      toast.error('Reason must be at least 5 characters.');
      return;
    }

    setVoucherSubmitting(true);
    try {
      const payload: any = {
        voucherValidityDays: Number(voucherValidityDays) || 30,
        reason: voucherReason.trim(),
        idempotencyKey: makeIdempotencyKey('gvoucher'),
      };
      if (voucherMode === 'reward' && selectedRewardId) {
        payload.rewardId = selectedRewardId;
      } else {
        payload.rewardTemplate = {
          name: customOfferName.trim(),
          type: customOfferType,
          discountValue: Number(customDiscountValue) || 0,
        };
      }

      const res = await api.post(`/customers/${selectedCust._id}/vouchers/issue`, payload);
      const code = res.data?.voucher?.code;
      toast.success(
        code
          ? `Voucher ${code} gifted to ${selectedCust.name}`
          : `Voucher gifted to ${selectedCust.name}`
      );
      closeModal();
      onActionSuccess?.();
    } catch (err: any) {
      toast.error(err?.response?.data?.error || 'Failed to gift voucher');
    } finally {
      setVoucherSubmitting(false);
    }
  };

  const showTopupBtn = canWalletTopup && moduleFlags.wallet;
  const showGiftCardBtn = canIssueGiftCard && moduleFlags.giftcards;
  const showPointsBtn = canAdjustPoints && moduleFlags.loyalty;
  const showVoucherBtn = canGiftVoucher && moduleFlags.rewards;
  const showApprovalsBtn = canApproveWallet;

  if (!showTopupBtn && !showGiftCardBtn && !showPointsBtn && !showVoucherBtn && !showApprovalsBtn) {
    return null;
  }

  return (
    <>
      <div className="bg-white rounded-2xl border border-gray-200/80 shadow-sm p-3.5 flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-2">
          <span className="text-xs font-black uppercase tracking-wider text-gray-500 px-1">
            Quick Actions
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {showTopupBtn && (
            <button
              type="button"
              onClick={openTopupModal}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-600 text-white text-xs font-bold hover:bg-emerald-700 shadow-sm transition"
            >
              <Wallet size={14} /> Counter Wallet Top-up
            </button>
          )}

          {showGiftCardBtn && (
            <button
              type="button"
              onClick={openGiftCardModal}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-indigo-600 text-white text-xs font-bold hover:bg-indigo-700 shadow-sm transition"
            >
              <CreditCard size={14} /> Issue Gift Card
            </button>
          )}

          {showPointsBtn && (
            <button
              type="button"
              onClick={openPointsModal}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-amber-600 text-white text-xs font-bold hover:bg-amber-700 shadow-sm transition"
            >
              <Award size={14} /> Adjust Points
            </button>
          )}

          {showVoucherBtn && (
            <button
              type="button"
              onClick={openVoucherModal}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-rose-600 text-white text-xs font-bold hover:bg-rose-700 shadow-sm transition"
            >
              <Gift size={14} /> Gift Voucher
            </button>
          )}

          {showApprovalsBtn && (
            <button
              type="button"
              onClick={() => navigateToSection('wallet', { subtab: 'approvals' })}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border text-xs font-bold transition ${
                pendingApprovalsCount > 0
                  ? 'border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100'
                  : 'border-gray-200 bg-gray-50 text-gray-700 hover:bg-gray-100'
              }`}
            >
              <ClipboardCheck size={14} />
              Pending Approvals
              <span
                className={`px-1.5 py-0.5 rounded-full text-[10px] font-black ${
                  pendingApprovalsCount > 0
                    ? 'bg-amber-600 text-white'
                    : 'bg-gray-200 text-gray-700'
                }`}
              >
                {pendingApprovalsCount}
              </span>
            </button>
          )}
        </div>
      </div>

      {/* Inline Modals (zero navigation leaves) */}
      {activeModal && (
        <div
          className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={closeModal}
        >
          <div
            className="bg-white rounded-2xl shadow-xl border border-gray-200 w-full max-w-lg overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Modal Header */}
            <div className="px-5 py-4 border-b border-gray-100 flex items-center justify-between bg-gray-50">
              <h3 className="text-base font-black text-gray-900 flex items-center gap-2">
                {activeModal === 'topup' && (
                  <>
                    <Wallet size={17} className="text-emerald-600" /> Counter Wallet Top-up
                  </>
                )}
                {activeModal === 'giftcard' && (
                  <>
                    <CreditCard size={17} className="text-indigo-600" /> Issue Digital Gift Card
                  </>
                )}
                {activeModal === 'points' && (
                  <>
                    <Award size={17} className="text-amber-600" /> Adjust Member Points
                  </>
                )}
                {activeModal === 'voucher' && (
                  <>
                    <Gift size={17} className="text-rose-600" /> Gift Complimentary Voucher
                  </>
                )}
              </h3>
              <button
                type="button"
                onClick={closeModal}
                className="p-1.5 rounded-lg text-gray-400 hover:text-gray-700 hover:bg-gray-100"
                aria-label="Close modal"
              >
                <X size={18} />
              </button>
            </div>

            <div className="p-5 max-h-[80vh] overflow-y-auto">
              {/* 1. COUNTER TOP-UP */}
              {activeModal === 'topup' && (
                topupReceipt ? (
                  <div className="space-y-4">
                    <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 space-y-2 text-xs">
                      <div className="flex items-center gap-2 text-emerald-800 font-black text-sm">
                        <CheckCircle2 size={18} /> Wallet Top-up Receipt
                      </div>
                      <p className="text-gray-700">
                        <strong>{restaurantName}</strong> · {programName}
                      </p>
                      <div className="grid grid-cols-2 gap-2 pt-2 border-t border-emerald-200/70">
                        <div>
                          <span className="text-gray-500">Customer:</span>{' '}
                          <strong>{topupReceipt.customerName}</strong> ({topupReceipt.customerPhone})
                        </div>
                        <div>
                          <span className="text-gray-500">Method:</span>{' '}
                          <strong>{topupReceipt.topup?.method}</strong>
                        </div>
                        <div>
                          <span className="text-gray-500">Paid Credited:</span>{' '}
                          <strong>{formatMoney(topupReceipt.topup?.amountINR ?? 0)}</strong>
                        </div>
                        <div>
                          <span className="text-gray-500">Bonus Credited:</span>{' '}
                          <strong>{formatMoney(topupReceipt.topup?.bonusINR ?? 0)}</strong>
                        </div>
                      </div>
                      {topupReceipt.wallet && (
                        <div className="pt-2 border-t border-emerald-200/70 font-bold text-emerald-900">
                          Updated Wallet Balance:{' '}
                          {formatMoney(
                            Number(topupReceipt.wallet.paidINR || 0) +
                              Number(topupReceipt.wallet.giftINR || 0) +
                              Number(topupReceipt.wallet.bonusINR || 0)
                          )}
                        </div>
                      )}
                    </div>
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          const txt = `${restaurantName} Wallet Receipt: ${topupReceipt.customerName} (${topupReceipt.customerPhone}) topped up ${formatMoney(topupReceipt.topup?.amountINR || 0)} + ${formatMoney(topupReceipt.topup?.bonusINR || 0)} bonus via ${topupReceipt.topup?.method}.`;
                          navigator.clipboard?.writeText(txt);
                          toast.success('Receipt copied');
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-gray-200 text-xs font-bold text-gray-700 hover:bg-gray-50"
                      >
                        <Copy size={13} /> Copy Receipt
                      </button>
                      <button
                        type="button"
                        onClick={closeModal}
                        className="px-4 py-2 rounded-xl bg-maroon text-white text-xs font-bold"
                      >
                        Done
                      </button>
                    </div>
                  </div>
                ) : (
                  <form onSubmit={handleSubmitTopup} className="space-y-3.5 text-xs">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block font-bold text-gray-700 mb-1">
                          Customer Phone (10 digits)*
                        </label>
                        <input
                          type="tel"
                          required
                          maxLength={10}
                          value={topupPhone}
                          onChange={(e) => setTopupPhone(e.target.value)}
                          onBlur={handleLookupTopupPhone}
                          placeholder="9876543210"
                          className="w-full border border-gray-200 rounded-xl px-3 py-2 text-sm font-mono"
                        />
                      </div>
                      <div>
                        <label className="block font-bold text-gray-700 mb-1">Guest Name</label>
                        <input
                          type="text"
                          value={topupName}
                          onChange={(e) => setTopupName(e.target.value)}
                          placeholder="Auto-filled or new guest name"
                          className="w-full border border-gray-200 rounded-xl px-3 py-2 text-sm"
                        />
                      </div>
                    </div>

                    {walletPlans.length > 0 && (
                      <div>
                        <label className="block font-bold text-gray-700 mb-1">
                          Bonus Top-up Plan (optional)
                        </label>
                        <select
                          value={topupPlanId}
                          onChange={(e) => setTopupPlanId(e.target.value)}
                          className="w-full border border-gray-200 rounded-xl px-3 py-2 text-xs font-bold"
                        >
                          <option value="">Custom Amount (no plan)</option>
                          {walletPlans.map((p) => (
                            <option key={p._id} value={p._id}>
                              {p.name} — Pay {formatMoney(p.amountINR)}
                              {p.bonusINR ? ` (+${formatMoney(p.bonusINR)} bonus)` : ''}
                              {p.bonusPercent ? ` (+${p.bonusPercent}% bonus)` : ''}
                            </option>
                          ))}
                        </select>
                      </div>
                    )}

                    {!topupPlanId && (
                      <div>
                        <label className="block font-bold text-gray-700 mb-1">
                          Custom Top-up Amount ({getActiveCurrencySymbol()})*
                        </label>
                        <input
                          type="number"
                          min={1}
                          required
                          value={topupAmount}
                          onChange={(e) => setTopupAmount(e.target.value)}
                          className="w-full border border-gray-200 rounded-xl px-3 py-2 text-sm font-bold"
                        />
                      </div>
                    )}

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block font-bold text-gray-700 mb-1">Payment Method*</label>
                        <select
                          value={topupMethod}
                          onChange={(e) => setTopupMethod(e.target.value as any)}
                          className="w-full border border-gray-200 rounded-xl px-3 py-2 text-xs font-bold"
                        >
                          <option value="CASH">Cash Counter</option>
                          <option value="UPI_COUNTER">UPI Counter</option>
                          <option value="CARD_COUNTER">Card Terminal</option>
                        </select>
                      </div>
                      <div>
                        <label className="block font-bold text-gray-700 mb-1">
                          Payment Ref {topupMethod !== 'CASH' ? '*' : '(optional)'}
                        </label>
                        <input
                          type="text"
                          value={topupRef}
                          onChange={(e) => setTopupRef(e.target.value)}
                          placeholder="UPI UTR / Card Slip #"
                          className="w-full border border-gray-200 rounded-xl px-3 py-2 text-sm"
                        />
                      </div>
                    </div>

                    <div className="flex justify-end gap-2 pt-2">
                      <button
                        type="button"
                        onClick={closeModal}
                        className="px-4 py-2 rounded-xl border border-gray-200 font-bold text-gray-700"
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        disabled={topupSubmitting}
                        className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 text-white font-bold hover:bg-emerald-700 disabled:opacity-50"
                      >
                        <PlusCircle size={14} />
                        {topupSubmitting ? 'Processing...' : 'Record Top-up'}
                      </button>
                    </div>
                  </form>
                )
              )}

              {/* 2. ISSUE GIFT CARD */}
              {activeModal === 'giftcard' && (
                gcResult ? (
                  <div className="space-y-4 text-xs">
                    <div className="rounded-xl border border-indigo-200 bg-indigo-50 p-4 space-y-2.5">
                      <p className="text-sm font-black text-indigo-950">
                        One-Time Gift Card Code (Wiped When Closed)
                      </p>
                      <div className="bg-white border border-indigo-200 rounded-xl px-4 py-3 text-center">
                        <p className="font-mono text-xl font-black tracking-widest text-indigo-700 select-all">
                          {gcResult.code || `****${gcResult.giftCard?.codeLast4 || ''}`}
                        </p>
                        <p className="text-[11px] text-gray-500 mt-1">
                          Value: {formatMoney(gcResult.giftCard?.faceValueINR ?? 0)} · Recipient: {gcResult.recipientName} (
                          {gcResult.recipientPhone})
                        </p>
                      </div>
                      <p className="text-[11px] text-amber-800 font-semibold">
                        Copy or share this code now. Plaintext code is never stored in readable form and is cleared from memory once you close this window.
                      </p>
                    </div>
                    <div className="flex flex-wrap justify-end gap-2">
                      {gcResult.code && (
                        <>
                          <button
                            type="button"
                            onClick={() => {
                              navigator.clipboard?.writeText(gcResult.code!);
                              toast.success('Gift card code copied');
                            }}
                            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-gray-200 font-bold text-gray-700 hover:bg-gray-50"
                          >
                            <Copy size={13} /> Copy Code
                          </button>
                          <a
                            href={`https://wa.me/${gcResult.recipientPhone?.replace(/\D/g, '')}?text=${encodeURIComponent(
                              `Hi ${gcResult.recipientName}, you've received a ${formatMoney(gcResult.giftCard?.faceValueINR ?? 0)} ${programName} Gift Card from ${restaurantName}! Redeem code: ${gcResult.code}`
                            )}`}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-emerald-600 text-white font-bold hover:bg-emerald-700"
                          >
                            <Share2 size={13} /> Share on WhatsApp
                          </a>
                        </>
                      )}
                      <button
                        type="button"
                        onClick={closeModal}
                        className="px-4 py-2 rounded-xl bg-gray-900 text-white font-bold"
                      >
                        Close &amp; Clear Code
                      </button>
                    </div>
                  </div>
                ) : (
                  <form onSubmit={handleSubmitGiftCard} className="space-y-3.5 text-xs">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block font-bold text-gray-700 mb-1">Face Value ({getActiveCurrencySymbol()})*</label>
                        <input
                          type="number"
                          min={1}
                          required
                          value={gcAmount}
                          onChange={(e) => setGcAmount(e.target.value)}
                          className="w-full border border-gray-200 rounded-xl px-3 py-2 text-sm font-bold"
                        />
                      </div>
                      <div>
                        <label className="block font-bold text-gray-700 mb-1">Payment Mode*</label>
                        <select
                          value={gcPaymentMode}
                          onChange={(e) => setGcPaymentMode(e.target.value as any)}
                          className="w-full border border-gray-200 rounded-xl px-3 py-2 text-xs font-bold"
                        >
                          <option value="CASH">Cash</option>
                          <option value="UPI">UPI</option>
                          <option value="CARD">Card</option>
                          <option value="COMPLIMENTARY">Complimentary</option>
                        </select>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block font-bold text-gray-700 mb-1">Recipient Name*</label>
                        <input
                          type="text"
                          required
                          value={gcRecipientName}
                          onChange={(e) => setGcRecipientName(e.target.value)}
                          className="w-full border border-gray-200 rounded-xl px-3 py-2 text-sm"
                        />
                      </div>
                      <div>
                        <label className="block font-bold text-gray-700 mb-1">
                          Recipient Phone (10 digits)*
                        </label>
                        <input
                          type="tel"
                          required
                          maxLength={10}
                          value={gcRecipientPhone}
                          onChange={(e) => setGcRecipientPhone(e.target.value)}
                          placeholder="9876543210"
                          className="w-full border border-gray-200 rounded-xl px-3 py-2 text-sm font-mono"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block font-bold text-gray-700 mb-1">
                          Payment Ref {gcPaymentMode === 'UPI' || gcPaymentMode === 'CARD' ? '*' : '(optional)'}
                        </label>
                        <input
                          type="text"
                          value={gcPaymentRef}
                          onChange={(e) => setGcPaymentRef(e.target.value)}
                          className="w-full border border-gray-200 rounded-xl px-3 py-2 text-sm"
                        />
                      </div>
                      <div>
                        <label className="block font-bold text-gray-700 mb-1">
                          Purchaser Phone (optional)
                        </label>
                        <input
                          type="tel"
                          maxLength={10}
                          value={gcPurchaserPhone}
                          onChange={(e) => setGcPurchaserPhone(e.target.value)}
                          className="w-full border border-gray-200 rounded-xl px-3 py-2 text-sm font-mono"
                        />
                      </div>
                    </div>

                    <div>
                      <label className="block font-bold text-gray-700 mb-1">Personal Message (optional)</label>
                      <input
                        type="text"
                        maxLength={300}
                        value={gcMessage}
                        onChange={(e) => setGcMessage(e.target.value)}
                        placeholder="Happy Birthday! Enjoy dinner with us."
                        className="w-full border border-gray-200 rounded-xl px-3 py-2 text-sm"
                      />
                    </div>

                    <div className="flex justify-end gap-2 pt-2">
                      <button
                        type="button"
                        onClick={closeModal}
                        className="px-4 py-2 rounded-xl border border-gray-200 font-bold text-gray-700"
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        disabled={gcSubmitting}
                        className="px-4 py-2 rounded-xl bg-indigo-600 text-white font-bold hover:bg-indigo-700 disabled:opacity-50"
                      >
                        {gcSubmitting ? 'Issuing...' : 'Issue Gift Card'}
                      </button>
                    </div>
                  </form>
                )
              )}

              {/* 3 & 4 SHARED CUSTOMER PICKER */}
              {(activeModal === 'points' || activeModal === 'voucher') && (
                <div className="space-y-4 text-xs">
                  <div>
                    <label className="block font-bold text-gray-700 mb-1">
                      Find Member (Name or Phone)*
                    </label>
                    <div className="relative">
                      <Search size={14} className="absolute left-3 top-2.5 text-gray-400" />
                      <input
                        type="text"
                        value={custQuery}
                        onChange={(e) => handleCustomerSearch(e.target.value)}
                        placeholder="Type name or 10-digit phone..."
                        className="w-full border border-gray-200 rounded-xl pl-8 pr-3 py-2 text-sm"
                      />
                    </div>
                    {custSearching && <p className="text-[11px] text-gray-400 mt-1">Searching...</p>}
                    {!selectedCust && custResults.length > 0 && (
                      <div className="mt-1.5 border border-gray-200 rounded-xl divide-y divide-gray-100 max-h-40 overflow-y-auto">
                        {custResults.map((c) => (
                          <button
                            key={c._id}
                            type="button"
                            onClick={() => {
                              setSelectedCust(c);
                              setCustQuery(`${c.name} (${c.phone})`);
                              setCustResults([]);
                            }}
                            className="w-full text-left px-3 py-2 hover:bg-gray-50 flex items-center justify-between"
                          >
                            <span className="font-bold text-gray-800">{c.name}</span>
                            <span className="text-gray-500 font-mono">
                              {c.phone} · {Number(c.loyaltyPoints || 0)} pts
                            </span>
                          </button>
                        ))}
                      </div>
                    )}
                    {selectedCust && (
                      <div className="mt-1.5 flex items-center justify-between px-3 py-2 rounded-xl bg-amber-50 border border-amber-200">
                        <span className="font-bold text-amber-900">
                          Selected: {selectedCust.name} ({selectedCust.phone}) —{' '}
                          {Number(selectedCust.loyaltyPoints || 0)} pts
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedCust(null);
                            setCustQuery('');
                          }}
                          className="text-xs font-bold text-maroon underline"
                        >
                          Change
                        </button>
                      </div>
                    )}
                  </div>

                  {activeModal === 'points' && (
                    <form onSubmit={handleSubmitPoints} className="space-y-3">
                      <div>
                        <label className="block font-bold text-gray-700 mb-1">
                          Points Delta (+ to credit, - to debit)*
                        </label>
                        <input
                          type="number"
                          required
                          value={pointsDelta}
                          onChange={(e) => setPointsDelta(e.target.value)}
                          className="w-full border border-gray-200 rounded-xl px-3 py-2 text-sm font-bold"
                        />
                      </div>
                      <div>
                        <label className="block font-bold text-gray-700 mb-1">
                          Mandatory Audit Reason (min 5 chars)*
                        </label>
                        <input
                          type="text"
                          required
                          minLength={5}
                          value={pointsReason}
                          onChange={(e) => setPointsReason(e.target.value)}
                          placeholder="e.g., Service recovery for delayed order #1042"
                          className="w-full border border-gray-200 rounded-xl px-3 py-2 text-sm"
                        />
                      </div>
                      <div className="flex justify-end gap-2 pt-2">
                        <button
                          type="button"
                          onClick={closeModal}
                          className="px-4 py-2 rounded-xl border border-gray-200 font-bold text-gray-700"
                        >
                          Cancel
                        </button>
                        <button
                          type="submit"
                          disabled={pointsSubmitting || !selectedCust}
                          className="px-4 py-2 rounded-xl bg-amber-600 text-white font-bold hover:bg-amber-700 disabled:opacity-50"
                        >
                          {pointsSubmitting ? 'Saving...' : 'Apply Points Adjustment'}
                        </button>
                      </div>
                    </form>
                  )}

                  {activeModal === 'voucher' && (
                    <form onSubmit={handleSubmitVoucher} className="space-y-3">
                      <div className="flex gap-2">
                        {rewardsList.length > 0 && (
                          <button
                            type="button"
                            onClick={() => setVoucherMode('reward')}
                            className={`px-3 py-1.5 rounded-lg font-bold border ${
                              voucherMode === 'reward'
                                ? 'border-maroon bg-maroon/10 text-maroon'
                                : 'border-gray-200 text-gray-600'
                            }`}
                          >
                            Catalogue Reward
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setVoucherMode('custom')}
                          className={`px-3 py-1.5 rounded-lg font-bold border ${
                            voucherMode === 'custom'
                              ? 'border-maroon bg-maroon/10 text-maroon'
                              : 'border-gray-200 text-gray-600'
                          }`}
                        >
                          Custom Gift Offer
                        </button>
                      </div>

                      {voucherMode === 'reward' && rewardsList.length > 0 ? (
                        <div>
                          <label className="block font-bold text-gray-700 mb-1">Reward*</label>
                          <select
                            value={selectedRewardId}
                            onChange={(e) => setSelectedRewardId(e.target.value)}
                            className="w-full border border-gray-200 rounded-xl px-3 py-2 text-xs font-bold"
                          >
                            {rewardsList.map((r) => (
                              <option key={r._id} value={r._id}>
                                {r.name} ({r.pointsCost} pts value)
                              </option>
                            ))}
                          </select>
                        </div>
                      ) : (
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                          <div className="sm:col-span-3">
                            <label className="block font-bold text-gray-700 mb-1">Offer Name*</label>
                            <input
                              type="text"
                              required
                              value={customOfferName}
                              onChange={(e) => setCustomOfferName(e.target.value)}
                              className="w-full border border-gray-200 rounded-xl px-3 py-2 text-sm"
                            />
                          </div>
                          <div>
                            <label className="block font-bold text-gray-700 mb-1">Type</label>
                            <select
                              value={customOfferType}
                              onChange={(e) => setCustomOfferType(e.target.value as any)}
                              className="w-full border border-gray-200 rounded-xl px-2 py-2 text-xs font-bold"
                            >
                              <option value="FLAT">Flat {getActiveCurrencySymbol()} Off</option>
                              <option value="PERCENT">Percent % Off</option>
                              <option value="FREE_ITEM">Complimentary Item</option>
                            </select>
                          </div>
                          <div>
                            <label className="block font-bold text-gray-700 mb-1">Value</label>
                            <input
                              type="number"
                              min={0}
                              value={customDiscountValue}
                              onChange={(e) => setCustomDiscountValue(e.target.value)}
                              className="w-full border border-gray-200 rounded-xl px-2 py-2 text-xs font-bold"
                            />
                          </div>
                          <div>
                            <label className="block font-bold text-gray-700 mb-1">Valid (Days)</label>
                            <input
                              type="number"
                              min={1}
                              max={365}
                              value={voucherValidityDays}
                              onChange={(e) => setVoucherValidityDays(e.target.value)}
                              className="w-full border border-gray-200 rounded-xl px-2 py-2 text-xs font-bold"
                            />
                          </div>
                        </div>
                      )}

                      <div>
                        <label className="block font-bold text-gray-700 mb-1">
                          Mandatory Audit Reason (min 5 chars)*
                        </label>
                        <input
                          type="text"
                          required
                          minLength={5}
                          value={voucherReason}
                          onChange={(e) => setVoucherReason(e.target.value)}
                          placeholder="e.g., VIP anniversary apology voucher"
                          className="w-full border border-gray-200 rounded-xl px-3 py-2 text-sm"
                        />
                      </div>

                      <div className="flex justify-end gap-2 pt-2">
                        <button
                          type="button"
                          onClick={closeModal}
                          className="px-4 py-2 rounded-xl border border-gray-200 font-bold text-gray-700"
                        >
                          Cancel
                        </button>
                        <button
                          type="submit"
                          disabled={voucherSubmitting || !selectedCust}
                          className="px-4 py-2 rounded-xl bg-rose-600 text-white font-bold hover:bg-rose-700 disabled:opacity-50"
                        >
                          {voucherSubmitting ? 'Gifting...' : 'Gift Voucher'}
                        </button>
                      </div>
                    </form>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
};
