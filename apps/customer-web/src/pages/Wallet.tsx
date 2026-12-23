import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowLeft, Wallet as WalletIcon, Lock, Clock, Gift, ShieldCheck, Info, Loader2, X } from 'lucide-react';
import { api, loadRazorpay } from '../services/api';
import { LOYALTY_STRINGS as S } from '../i18n/loyalty';
import { useCartStore } from '../store/cartStore';
import { formatMoney } from '../utils/currency';

const TX_LABELS: Record<string, string> = {
  TOPUP: 'Wallet Top-up',
  BONUS: 'Bonus Credit',
  SPEND: 'Order Payment',
  SPEND_REVERSAL: 'Order Refund / Reversal',
  GIFTCARD_REDEEM: 'Gift Card Redeemed',
  REFUND_PAYOUT: 'Refund Payout',
  BONUS_EXPIRY: 'Bonus Expired',
  ADJUSTMENT: 'Balance Adjustment',
  TOPUP_REVERSAL: 'Top-up Reversed',
};

export const Wallet = () => {
  const navigate = useNavigate();
  const outletContext = useCartStore((s) => s.outletContext);
  const fmt = (n: number | undefined | null, decimals?: number) => formatMoney(n, outletContext, decimals !== undefined ? { decimals } : undefined);
  const [data, setData] = useState<any>(null);
  const [plans, setPlans] = useState<any[]>([]);
  const [history, setHistory] = useState<any[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);

  const [selectedPlanId, setSelectedPlanId] = useState<string>('');
  const [customAmount, setCustomAmount] = useState<string>('');
  const [paying, setPaying] = useState(false);
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');
  const [showTerms, setShowTerms] = useState(false);

  const loadAll = async () => {
    try {
      setLoading(true);
      const [wRes, pRes, hRes] = await Promise.all([
        api.get('/customer/wallet'),
        api.get('/customer/wallet/plans').catch(() => ({ data: { plans: [] } })),
        api.get('/customer/wallet/history').catch(() => ({ data: { items: [], nextCursor: null } })),
      ]);
      setData(wRes.data);
      setPlans(pRes.data?.plans || []);
      setHistory(hRes.data?.items || []);
      setNextCursor(hRes.data?.nextCursor || null);
    } catch (err: any) {
      if (err?.response?.status === 401) navigate('/login');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('payment') === 'success') {
      setSuccessMsg('Payment completed! Updating your wallet balance...');
    } else if (params.get('payment') === 'cancelled') {
      setError('Payment was cancelled.');
    }
    loadAll();
  }, []);

  const loadMoreHistory = async () => {
    if (!nextCursor || loadingMore) return;
    setLoadingMore(true);
    try {
      const res = await api.get(`/customer/wallet/history?cursor=${encodeURIComponent(nextCursor)}`);
      setHistory((prev) => [...prev, ...(res.data?.items || [])]);
      setNextCursor(res.data?.nextCursor || null);
    } finally {
      setLoadingMore(false);
    }
  };

  const selectedPlan = plans.find((p) => p._id === selectedPlanId);
  const topupAmountINR = selectedPlan ? Number(selectedPlan.amountINR) : Number(customAmount || 0);

  const handleTopup = async () => {
    setError('');
    setSuccessMsg('');
    if (!topupAmountINR || topupAmountINR <= 0) {
      setError('Select a plan or enter a valid top-up amount.');
      return;
    }
    try {
      setPaying(true);
      const res = await api.post('/customer/wallet/topup', {
        ...(selectedPlan ? { planId: selectedPlan._id } : { amountINR: topupAmountINR }),
        returnBaseUrl: typeof window !== 'undefined' ? window.location.origin : undefined,
        idempotencyKey: `cwtop_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`,
      });
      if (res.data?.checkoutUrl) {
        window.location.assign(res.data.checkoutUrl);
        return;
      }
      const loaded = await loadRazorpay();
      if (!loaded) throw new Error('Razorpay failed to load');

      const rzp = new (window as any).Razorpay({
        key: import.meta.env.VITE_RAZORPAY_KEY_ID || '',
        amount: res.data.amountPaise,
        currency: outletContext?.currencyCode || 'INR',
        name: 'Store Wallet Top-Up',
        description: selectedPlan ? selectedPlan.name : `Add ${fmt(topupAmountINR, 0)}`,
        order_id: res.data.razorpayOrderId,
        handler: async () => {
          setSuccessMsg('Payment received! Refreshing wallet balance...');
          setSelectedPlanId('');
          setCustomAmount('');
          // Wait briefly for Razorpay webhook confirmation
          setTimeout(() => {
            loadAll();
          }, 1500);
        },
        modal: {
          ondismiss: () => setPaying(false),
        },
        theme: { color: '#059669' },
      });
      rzp.open();
      setPaying(false);
    } catch (err: any) {
      setError(err?.response?.data?.error || err?.message || 'Failed to initiate top-up');
      setPaying(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-gray-50 flex items-center justify-center">
        <Loader2 className="animate-spin text-emerald-600" size={28} />
      </div>
    );
  }

  const wallet = data?.wallet;
  const limits = data?.limits || {};

  return (
    <div className="bg-gray-50 min-h-screen pb-24">
      <header className="bg-white px-4 py-4 shadow-sm flex items-center justify-between sticky top-0 z-10">
        <div className="flex items-center gap-3">
          <button onClick={() => navigate(-1)} className="p-2 border rounded-xl hover:bg-gray-50">
            <ArrowLeft size={18} />
          </button>
          <h1 className="text-lg font-bold text-gray-900">{S.wallet.title}</h1>
        </div>
        <button
          onClick={() => navigate('/gift-cards')}
          className="inline-flex items-center gap-1.5 text-xs font-bold text-brand-700 bg-brand-50 px-3 py-1.5 rounded-full"
        >
          <Gift size={14} /> {S.giftCards.title}
        </button>
      </header>

      <div className="p-4 space-y-4">
        {!data?.enabled ? (
          <div className="bg-white rounded-2xl p-6 text-center text-gray-500 text-sm border">
            {S.wallet.disabled}
          </div>
        ) : (
          <>
            {wallet?.status === 'FROZEN' && (
              <div className="bg-red-50 border border-red-200 rounded-2xl p-3.5 text-xs font-semibold text-red-700 flex items-center gap-2">
                <Lock size={16} className="shrink-0" />
                <span>{S.wallet.frozenBanner} {wallet.frozenReason ? `(${wallet.frozenReason})` : ''}</span>
              </div>
            )}

            {/* Balance Card */}
            <div className="bg-gradient-to-br from-emerald-700 to-teal-800 text-white rounded-2xl p-5 shadow-lg space-y-4">
              <div className="flex items-start justify-between">
                <div>
                  <p className="text-xs uppercase tracking-wider text-emerald-100 font-semibold">
                    {S.wallet.availableLabel}
                  </p>
                  <p className="text-3xl font-black mt-1">{fmt(wallet?.availableINR || 0)}</p>
                  {wallet?.heldINR > 0 && (
                    <p className="text-xs text-amber-200 mt-1">{S.wallet.heldNote(wallet.heldINR)}</p>
                  )}
                </div>
                <WalletIcon size={28} className="text-emerald-200" />
              </div>

              <div className="grid grid-cols-3 gap-2 pt-3 border-t border-white/15 text-center">
                <div className="bg-white/10 rounded-xl p-2">
                  <div className="text-[11px] text-emerald-100">{S.wallet.paidLabel}</div>
                  <div className="font-bold text-sm">{fmt(wallet?.paidINR || 0)}</div>
                </div>
                <div className="bg-white/10 rounded-xl p-2">
                  <div className="text-[11px] text-emerald-100">{S.wallet.giftLabel}</div>
                  <div className="font-bold text-sm">{fmt(wallet?.giftINR || 0)}</div>
                </div>
                <div className="bg-white/10 rounded-xl p-2">
                  <div className="text-[11px] text-emerald-100">{S.wallet.bonusLabel}</div>
                  <div className="font-bold text-sm">{fmt(wallet?.bonusINR || 0)}</div>
                </div>
              </div>

              <div className="flex items-center justify-between text-[11px] text-emerald-100">
                <span className="flex items-center gap-1">
                  <ShieldCheck size={13} /> {S.wallet.spendOrderHint}
                </span>
                {data?.termsText && (
                  <button
                    type="button"
                    onClick={() => setShowTerms(true)}
                    className="underline font-semibold flex items-center gap-1"
                  >
                    <Info size={12} /> Terms
                  </button>
                )}
              </div>
            </div>

            {/* Expiring Bonus Lots */}
            {Array.isArray(data?.bonusExpirySchedule) && data.bonusExpirySchedule.length > 0 && (
              <div className="bg-amber-50 border border-amber-200 rounded-2xl p-3.5 space-y-1.5">
                <div className="text-xs font-bold text-amber-900 flex items-center gap-1.5">
                  <Clock size={14} /> {S.wallet.bonusExpiryTitle}
                </div>
                {data.bonusExpirySchedule.slice(0, 4).map((lot: any) => (
                  <div key={lot.lotId} className="flex justify-between text-xs text-amber-800">
                    <span>{fmt(lot.remainingINR)} bonus</span>
                    <span>
                      {lot.expiresAt ? `Expires ${new Date(lot.expiresAt).toLocaleDateString()}` : 'No expiry'}
                    </span>
                  </div>
                ))}
              </div>
            )}

            {/* Top-Up Section */}
            {wallet?.status !== 'FROZEN' && (
              <div className="bg-white rounded-2xl p-4 shadow-sm border border-gray-100 space-y-3">
                <h2 className="font-bold text-gray-900 text-sm">{S.wallet.topupTitle}</h2>

                {plans.length > 0 && (
                  <div className="grid grid-cols-2 gap-2">
                    {plans.map((p) => {
                      const active = selectedPlanId === p._id;
                      return (
                        <button
                          key={p._id}
                          type="button"
                          onClick={() => {
                            setSelectedPlanId(active ? '' : p._id);
                            setCustomAmount('');
                            setError('');
                          }}
                          className={`p-3 rounded-xl border text-left transition-all ${
                            active
                              ? 'border-emerald-600 bg-emerald-50 ring-2 ring-emerald-200'
                              : 'border-gray-200 hover:border-gray-300'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-1">
                            <span className="font-black text-gray-900">{fmt(p.amountINR, 0)}</span>
                            {p.badgeText && (
                              <span className="text-[10px] font-bold bg-amber-100 text-amber-800 px-1.5 py-0.5 rounded-full">
                                {p.badgeText}
                              </span>
                            )}
                          </div>
                          <div className="text-xs font-semibold text-emerald-700 mt-0.5">
                            {p.bonusINR > 0 ? `+${fmt(p.bonusINR, 0)} Bonus` : p.name}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}

                {limits.allowCustomTopupAmount !== false && (
                  <div>
                    <input
                      type="number"
                      min={limits.minTopupINR || 1}
                      max={limits.maxTopupPerTransactionINR || 10000}
                      value={customAmount}
                      onChange={(e) => {
                        setCustomAmount(e.target.value);
                        setSelectedPlanId('');
                        setError('');
                      }}
                      placeholder={`${S.wallet.customPlaceholder} (${fmt(limits.minTopupINR || 100, 0)}–${fmt(limits.maxTopupPerTransactionINR || 10000, 0)})`}
                      className="w-full border border-gray-200 rounded-xl px-3 py-2.5 text-sm font-semibold bg-gray-50 focus:outline-none focus:border-emerald-600"
                    />
                  </div>
                )}

                {error && <p className="text-xs font-semibold text-red-600">{error}</p>}
                {successMsg && <p className="text-xs font-semibold text-emerald-700">{successMsg}</p>}

                <button
                  type="button"
                  disabled={paying || !topupAmountINR || topupAmountINR <= 0}
                  onClick={handleTopup}
                  className="w-full py-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-sm disabled:opacity-50"
                >
                  {paying ? 'Starting Checkout...' : S.wallet.addMoneyBtn(topupAmountINR || 0)}
                </button>
              </div>
            )}

            {/* Transactions */}
            <div className="bg-white rounded-2xl p-4 shadow-sm border border-gray-100 space-y-3">
              <h2 className="font-bold text-gray-900 text-sm">{S.wallet.historyTitle}</h2>
              {history.length === 0 ? (
                <p className="text-xs text-gray-400 py-4 text-center">{S.wallet.emptyHistory}</p>
              ) : (
                <div className="divide-y">
                  {history.map((tx: any) => {
                    const netDelta =
                      Number(tx.deltasINR?.paid || 0) +
                      Number(tx.deltasINR?.gift || 0) +
                      Number(tx.deltasINR?.bonus || 0);
                    return (
                      <div key={tx._id} className="py-2.5 flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-xs font-bold text-gray-900">
                            {TX_LABELS[tx.type] || tx.type}
                          </div>
                          <div className="text-[11px] text-gray-500 truncate">
                            {new Date(tx.at).toLocaleString()} {tx.reason ? `· ${tx.reason}` : ''}
                          </div>
                        </div>
                        <div
                          className={`text-sm font-black shrink-0 ${
                            netDelta >= 0 ? 'text-emerald-600' : 'text-red-600'
                          }`}
                        >
                          {netDelta >= 0 ? `+${fmt(netDelta)}` : `−${fmt(Math.abs(netDelta))}`}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
              {nextCursor && (
                <button
                  type="button"
                  disabled={loadingMore}
                  onClick={loadMoreHistory}
                  className="w-full py-2 text-xs font-bold text-emerald-700 border border-emerald-200 rounded-xl hover:bg-emerald-50"
                >
                  {loadingMore ? 'Loading...' : S.wallet.loadMore}
                </button>
              )}
            </div>
          </>
        )}
      </div>

      {showTerms && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-end sm:items-center justify-center p-4">
          <div className="bg-white rounded-2xl w-full max-w-md p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-gray-900">{S.wallet.termsTitle}</h3>
              <button onClick={() => setShowTerms(false)} className="text-gray-400">
                <X size={18} />
              </button>
            </div>
            <p className="text-xs text-gray-600 whitespace-pre-wrap leading-relaxed">
              {data?.termsText || 'Standard restaurant wallet terms apply.'}
            </p>
          </div>
        </div>
      )}
    </div>
  );
};
