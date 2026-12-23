import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ArrowLeft,
  Award,
  Copy,
  Check,
  Share2,
  MessageCircle,
  Clock,
  Sparkles,
  HelpCircle,
  Gift,
  Ticket,
  Stamp,
  Lock,
  X,
} from 'lucide-react';
import { api } from '../services/api';
import { LOYALTY_STRINGS as S } from '../i18n/loyalty';
import { useCartStore } from '../store/cartStore';
import { formatMoney } from '../utils/currency';

type TabKey = 'rewards' | 'vouchers' | 'stamps';

export const Rewards = () => {
  const navigate = useNavigate();
  const outletContext = useCartStore((s) => s.outletContext);
  const [activeTab, setActiveTab] = useState<TabKey>('rewards');
  const [summary, setSummary] = useState<any>(null);
  const [history, setHistory] = useState<any[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [catalogue, setCatalogue] = useState<any[]>([]);
  const [rewardsEnabled, setRewardsEnabled] = useState(true);
  const [vouchers, setVouchers] = useState<any[]>([]);
  const [voucherFilter, setVoucherFilter] = useState<'ACTIVE' | 'USED' | 'EXPIRED'>('ACTIVE');
  const [stampData, setStampData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [copied, setCopied] = useState(false);
  const [copiedCode, setCopiedCode] = useState('');
  const [confirmReward, setConfirmReward] = useState<any>(null);
  const [claiming, setClaiming] = useState(false);
  const [claimError, setClaimError] = useState('');
  const [claimedVoucher, setClaimedVoucher] = useState<any>(null);

  const loadAll = async () => {
    try {
      setLoading(true);
      const [sumRes, histRes, rwRes, vRes, stRes] = await Promise.all([
        api.get('/customer/loyalty/summary'),
        api.get('/customer/loyalty/history'),
        api.get('/customer/rewards').catch(() => ({ data: { rewards: [], rewardsEnabled: true } })),
        api.get('/customer/vouchers').catch(() => ({ data: { vouchers: [] } })),
        api.get('/customer/stamps').catch(() => ({ data: null })),
      ]);
      setSummary(sumRes.data);
      setHistory(histRes.data.items || []);
      setNextCursor(histRes.data.nextCursor || null);
      setHasMore(Boolean(histRes.data.hasMore));
      setCatalogue(rwRes.data.rewards || []);
      setRewardsEnabled(Boolean(rwRes.data.rewardsEnabled));
      setVouchers(vRes.data.vouchers || []);
      setStampData(stRes.data);
    } catch {
      navigate('/login');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAll();
  }, [navigate]);

  const handleLoadMore = async () => {
    if (!nextCursor || loadingMore) return;
    setLoadingMore(true);
    try {
      const res = await api.get(`/customer/loyalty/history?cursor=${encodeURIComponent(nextCursor)}`);
      setHistory((prev) => [...prev, ...(res.data.items || [])]);
      setNextCursor(res.data.nextCursor || null);
      setHasMore(Boolean(res.data.hasMore));
    } finally {
      setLoadingMore(false);
    }
  };

  const handleCopy = async (code: string, isRef = false) => {
    await navigator.clipboard?.writeText(code).catch(() => {});
    if (isRef) {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } else {
      setCopiedCode(code);
      setTimeout(() => setCopiedCode(''), 2000);
    }
  };

  const handleConfirmClaim = async () => {
    if (!confirmReward || claiming) return;
    setClaiming(true);
    setClaimError('');
    try {
      const res = await api.post(`/customer/rewards/${confirmReward._id}/claim`, {
        idempotencyKey: `cust-claim-${confirmReward._id}-${Date.now()}`,
      });
      setConfirmReward(null);
      setClaimedVoucher(res.data.voucher);
      await loadAll();
    } catch (err: any) {
      setClaimError(err?.response?.data?.error || 'Could not claim reward');
    } finally {
      setClaiming(false);
    }
  };

  const shareText = summary?.referral?.code
    ? S.referralShareMessage(
        summary.restaurantName,
        summary.referral.code,
        summary.referral.refereeBonusPoints || summary.referral.referralBonusPoints || 0
      )
    : '';

  const handleNativeShare = async () => {
    if (navigator.share && shareText) {
      await navigator.share({ title: summary?.restaurantName || 'Rewards', text: shareText }).catch(() => {});
    }
  };

  const filteredVouchers = vouchers.filter((v) => {
    if (voucherFilter === 'ACTIVE') return v.status === 'ISSUED' || v.status === 'RESERVED';
    if (voucherFilter === 'USED') return v.status === 'USED';
    return v.status === 'EXPIRED' || v.status === 'VOID';
  });

  if (loading) {
    return (
      <div className="min-h-screen bg-gray-50 flex items-center justify-center text-gray-400">
        Loading rewards...
      </div>
    );
  }

  if (!summary) return null;

  return (
    <div className="min-h-screen bg-gray-50 pb-24">
      <header className="bg-white px-4 py-3.5 border-b border-gray-100 sticky top-0 z-10 space-y-3">
        <div className="flex items-center gap-3">
          <button onClick={() => navigate(-1)} className="p-2 rounded-xl border border-gray-200">
            <ArrowLeft size={18} />
          </button>
          <h1 className="text-lg font-black text-gray-900">{S.programTitle(summary?.programName)}</h1>
        </div>
        <div className="grid grid-cols-3 gap-1.5 bg-gray-100 p-1 rounded-xl">
          <button
            onClick={() => setActiveTab('rewards')}
            className={`py-2 rounded-lg text-xs font-bold flex items-center justify-center gap-1 ${
              activeTab === 'rewards' ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-500'
            }`}
          >
            <Gift size={14} /> {S.tabs.rewards}
          </button>
          <button
            onClick={() => setActiveTab('vouchers')}
            className={`py-2 rounded-lg text-xs font-bold flex items-center justify-center gap-1 ${
              activeTab === 'vouchers' ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-500'
            }`}
          >
            <Ticket size={14} /> {S.tabs.vouchers} ({vouchers.filter((v) => v.status === 'ISSUED' || v.status === 'RESERVED').length})
          </button>
          <button
            onClick={() => setActiveTab('stamps')}
            className={`py-2 rounded-lg text-xs font-bold flex items-center justify-center gap-1 ${
              activeTab === 'stamps' ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-500'
            }`}
          >
            <Stamp size={14} /> {S.tabs.stamps}
          </button>
        </div>
      </header>

      <div className="p-4 space-y-4">
        {activeTab === 'rewards' && (
          <>
            {/* Balance & Tier Card */}
            <div className="bg-gray-900 text-white rounded-2xl p-5 shadow-lg space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Award size={18} className="text-amber-400" />
                  <span className="text-xs font-black tracking-widest text-amber-400">
                    {summary.tier} MEMBER
                  </span>
                </div>
                {summary.isLoyaltyEnabled && summary.redemptionValuePerPoint > 0 && (
                  <span className="text-xs text-gray-300 font-semibold">
                    ≈ {formatMoney(summary.availablePoints * summary.redemptionValuePerPoint, outletContext, { decimals: 0 })}
                  </span>
                )}
              </div>

              <div>
                <p className="text-xs uppercase tracking-wider text-gray-400 font-bold">
                  {S.availablePoints}
                </p>
                <div className="flex items-baseline gap-1.5 mt-0.5">
                  <span className="text-4xl font-black">{summary.availablePoints.toLocaleString()}</span>
                  <span className="text-sm text-gray-400">pts</span>
                </div>
                {summary.heldPoints > 0 && (
                  <p className="text-xs text-amber-300 mt-1">{S.heldPointsNote(summary.heldPoints)}</p>
                )}
              </div>

              {summary.tierProgress && (
                <div className="pt-2 border-t border-gray-700 space-y-1 text-xs text-gray-300">
                  <p>
                    {summary.tierProgress.nextTier
                      ? S.tierProgress.spendMore(summary.tierProgress.spendNeeded, summary.tierProgress.nextTier)
                      : S.tierProgress.topTier}
                  </p>
                  {summary.tierMode === 'ROLLING' && summary.tierValidUntil && (
                    <p className="text-amber-200">
                      {S.tierProgress.rollingNote(
                        new Date(summary.tierValidUntil).toLocaleDateString(),
                        summary.spendNeededToRetain || 0
                      )}
                    </p>
                  )}
                </div>
              )}
            </div>

            {summary.expiringSoon && summary.expiringSoon.points > 0 && summary.expiringSoon.soonestExpiry && (
              <div className="bg-amber-50 border border-amber-200 text-amber-900 rounded-2xl p-3.5 flex items-center gap-3 text-xs font-semibold">
                <Clock size={18} className="text-amber-600 shrink-0" />
                <span>
                  {S.expiringBanner(
                    summary.expiringSoon.points,
                    new Date(summary.expiringSoon.soonestExpiry).toLocaleDateString()
                  )}
                </span>
              </div>
            )}

            {Array.isArray(summary.nudges) && summary.nudges.length > 0 && (
              <div className="bg-white rounded-2xl p-4 shadow-sm border border-amber-100 space-y-2">
                <h3 className="text-xs font-black uppercase tracking-wider text-amber-800 flex items-center gap-1.5">
                  <Sparkles size={14} className="text-amber-600" /> {S.nudges.en.title}
                </h3>
                <div className="space-y-1.5">
                  {summary.nudges.map((n: any) => {
                    const fmt = (S.nudges.en as any)[n.kind];
                    if (typeof fmt !== 'function') return null;
                    return (
                      <div key={n.id} className="text-xs text-gray-800 bg-amber-50/70 rounded-xl px-3 py-2 font-medium">
                        {fmt(n.params || {})}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Rewards Catalogue */}
            {rewardsEnabled && (
              <div className="space-y-3">
                <h2 className="text-sm font-black text-gray-900">{S.catalogue.title}</h2>
                {catalogue.length === 0 ? (
                  <div className="bg-white border border-gray-100 rounded-2xl p-4 text-xs text-gray-500 text-center">
                    {S.catalogue.empty}
                  </div>
                ) : (
                  <div className="grid grid-cols-1 gap-3">
                    {catalogue.map((rw) => (
                      <div key={rw._id} className="bg-white border border-gray-100 rounded-2xl p-4 shadow-sm flex items-center justify-between gap-3">
                        <div className="space-y-1">
                          <div className="flex items-center gap-2">
                            <span className="text-xs font-black text-amber-700 bg-amber-50 px-2 py-0.5 rounded-full">
                              {rw.costPoints} pts
                            </span>
                            {rw.minTier && (
                              <span className="text-[10px] font-bold text-gray-500 bg-gray-100 px-2 py-0.5 rounded-full">
                                {rw.minTier}+
                              </span>
                            )}
                          </div>
                          <h3 className="font-bold text-sm text-gray-900">{rw.name}</h3>
                          <p className="text-[11px] text-gray-500">{rw.description || rw.summary}</p>
                        </div>
                        <button
                          disabled={!rw.canClaim}
                          onClick={() => {
                            setClaimError('');
                            setConfirmReward(rw);
                          }}
                          className={`shrink-0 px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-1 ${
                            rw.canClaim
                              ? 'bg-gray-900 text-white'
                              : 'bg-gray-100 text-gray-400'
                          }`}
                        >
                          {!rw.canClaim && <Lock size={12} />}
                          {rw.canClaim
                            ? S.catalogue.claimBtn(rw.costPoints)
                            : S.catalogue.locked[rw.lockedReason] || rw.lockedMessage || 'Locked'}
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Perks */}
            {summary.perks && summary.perks.length > 0 && (
              <div className="bg-white border border-gray-100 rounded-2xl p-4 shadow-sm space-y-2">
                <h2 className="text-sm font-bold text-gray-900 flex items-center gap-1.5">
                  <Sparkles size={16} className="text-amber-500" />
                  {S.perksTitle}
                </h2>
                <ul className="space-y-1 text-xs text-gray-600 list-disc pl-5">
                  {summary.perks.map((p: string, idx: number) => (
                    <li key={idx}>{p}</li>
                  ))}
                </ul>
              </div>
            )}

            {/* Referral */}
            {summary.referral?.code && (
              <div className="bg-white border border-gray-100 rounded-2xl p-4 shadow-sm space-y-3">
                <div className="flex items-center justify-between">
                  <h2 className="text-sm font-bold text-gray-900">{S.referralTitle}</h2>
                  {summary.referral.referralBonusPoints > 0 && (
                    <span className="bg-green-100 text-green-700 text-xs font-bold px-2 py-0.5 rounded-full">
                      +{summary.referral.referralBonusPoints} pts
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-2 bg-gray-50 border border-gray-200 rounded-xl px-3 py-2">
                  <span className="font-mono font-black text-gray-900 flex-1 tracking-wider">
                    {summary.referral.code}
                  </span>
                  <button
                    onClick={() => handleCopy(summary.referral.code, true)}
                    className="px-2.5 py-1 bg-white border border-gray-200 rounded-lg text-xs font-bold text-gray-700 flex items-center gap-1"
                  >
                    {copied ? <Check size={13} className="text-green-600" /> : <Copy size={13} />}
                    {copied ? S.referralCopied : S.referralCopy}
                  </button>
                </div>
                <div className="flex gap-2">
                  <a
                    href={`https://wa.me/?text=${encodeURIComponent(shareText)}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex-1 py-2.5 bg-green-600 text-white rounded-xl text-xs font-bold flex items-center justify-center gap-1.5"
                  >
                    <MessageCircle size={15} />
                    {S.referralWhatsApp}
                  </a>
                  {typeof navigator !== 'undefined' && 'share' in navigator && (
                    <button
                      onClick={handleNativeShare}
                      className="px-4 py-2.5 bg-gray-900 text-white rounded-xl text-xs font-bold flex items-center gap-1.5"
                    >
                      <Share2 size={15} />
                      {S.referralShare}
                    </button>
                  )}
                </div>
              </div>
            )}

            {/* How It Works */}
            <div className="bg-white border border-gray-100 rounded-2xl p-4 shadow-sm space-y-2">
              <h2 className="text-sm font-bold text-gray-900 flex items-center gap-1.5">
                <HelpCircle size={16} className="text-gray-500" />
                {S.howItWorksTitle}
              </h2>
              <ul className="text-xs text-gray-600 space-y-1">
                <li>• {S.howItWorksEarn(summary.pointsPerRupee || 0.1)}</li>
                <li>
                  •{' '}
                  {S.howItWorksRedeem(
                    summary.redemptionValuePerPoint || 0.1,
                    summary.minimumRedemptionPoints || 100
                  )}
                </li>
                <li>• {S.howItWorksExpiry(summary.expiryMonths ?? 12)}</li>
              </ul>
            </div>

            {/* History */}
            <div className="bg-white border border-gray-100 rounded-2xl p-4 shadow-sm space-y-3">
              <h2 className="text-sm font-bold text-gray-900">{S.historyTitle}</h2>
              {history.length === 0 ? (
                <p className="text-xs text-gray-500 py-4 text-center">{S.noHistory}</p>
              ) : (
                <div className="divide-y divide-gray-100">
                  {history.map((tx: any) => (
                    <div key={tx._id} className="py-3 flex items-center justify-between gap-3">
                      <div>
                        <p className="text-xs font-bold text-gray-900">{S.txLabels[tx.type] || tx.type}</p>
                        <p className="text-[11px] text-gray-500">{tx.description}</p>
                        <p className="text-[10px] text-gray-400 mt-0.5">
                          {new Date(tx.createdAt).toLocaleString()}
                        </p>
                      </div>
                      <span className={`text-sm font-black shrink-0 ${tx.points > 0 ? 'text-green-600' : 'text-red-500'}`}>
                        {tx.points > 0 ? `+${tx.points}` : tx.points}
                      </span>
                    </div>
                  ))}
                </div>
              )}
              {hasMore && (
                <button
                  onClick={handleLoadMore}
                  disabled={loadingMore}
                  className="w-full py-2.5 border border-gray-200 rounded-xl text-xs font-bold text-gray-700 hover:bg-gray-50"
                >
                  {loadingMore ? 'Loading...' : S.loadMore}
                </button>
              )}
            </div>
          </>
        )}

        {activeTab === 'vouchers' && (
          <div className="space-y-4">
            <div className="flex gap-2">
              {(['ACTIVE', 'USED', 'EXPIRED'] as const).map((f) => (
                <button
                  key={f}
                  onClick={() => setVoucherFilter(f)}
                  className={`flex-1 py-2 rounded-xl text-xs font-bold border ${
                    voucherFilter === f ? 'bg-gray-900 text-white border-gray-900' : 'bg-white text-gray-600'
                  }`}
                >
                  {S.vouchers.filters[f]}
                </button>
              ))}
            </div>

            {filteredVouchers.length === 0 ? (
              <div className="bg-white rounded-2xl border p-8 text-center text-xs text-gray-500">
                {S.vouchers.empty}
              </div>
            ) : (
              <div className="space-y-3">
                {filteredVouchers.map((v) => (
                  <div key={v._id} className="bg-white rounded-2xl border border-gray-100 shadow-sm p-4 space-y-2.5">
                    <div className="flex items-start justify-between">
                      <div>
                        <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded-full bg-amber-50 text-amber-800">
                          {v.source}
                        </span>
                        <h3 className="font-bold text-gray-900 mt-1">{v.templateSnapshot?.name}</h3>
                      </div>
                      <span className="text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-gray-100 text-gray-700">
                        {v.status}
                      </span>
                    </div>
                    <div className="flex items-center justify-between bg-gray-50 border border-dashed border-gray-300 rounded-xl px-3 py-2.5">
                      <span className="font-mono text-lg font-black tracking-widest text-gray-900">
                        {v.code}
                      </span>
                      <button
                        onClick={() => handleCopy(v.code)}
                        className="px-3 py-1.5 bg-white border rounded-lg text-xs font-bold flex items-center gap-1"
                      >
                        {copiedCode === v.code ? <Check size={13} className="text-green-600" /> : <Copy size={13} />}
                        {copiedCode === v.code ? S.vouchers.copied : S.vouchers.copyCode}
                      </button>
                    </div>
                    <p className="text-[11px] text-gray-500">
                      {S.vouchers.expiresOn(new Date(v.expiresAt).toLocaleDateString())}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {activeTab === 'stamps' && (
          <div className="space-y-4">
            <h2 className="text-sm font-black text-gray-900">{S.stamps.title}</h2>
            {!stampData?.programs || stampData.programs.length === 0 ? (
              <div className="bg-white rounded-2xl border p-8 text-center text-xs text-gray-500">
                {S.stamps.empty}
              </div>
            ) : (
              <div className="space-y-3">
                {stampData.programs.map((p: any) => {
                  const cur = p.activeCard?.stampCount || 0;
                  const reqCount = p.stampsRequired || 5;
                  return (
                    <div key={p._id} className="bg-white rounded-2xl border border-gray-100 shadow-sm p-4 space-y-3">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <span className="text-2xl">{p.artwork?.emoji || '☕'}</span>
                          <div>
                            <h3 className="font-bold text-gray-900 text-sm">{p.name}</h3>
                            <p className="text-[11px] text-gray-500">{S.stamps.progress(cur, reqCount)}</p>
                          </div>
                        </div>
                      </div>
                      <div className="grid grid-cols-5 gap-2">
                        {Array.from({ length: reqCount }).map((_, idx) => {
                          const filled = idx < cur;
                          return (
                            <div
                              key={idx}
                              className={`aspect-square rounded-full flex items-center justify-center text-xs font-bold border ${
                                filled
                                  ? 'bg-amber-400 text-gray-900 border-amber-500'
                                  : 'bg-gray-50 text-gray-400 border-dashed border-gray-300'
                              }`}
                            >
                              {filled ? (p.artwork?.emoji || '★') : idx + 1}
                            </div>
                          );
                        })}
                      </div>
                      <p className="text-xs font-semibold text-amber-800 bg-amber-50 rounded-xl px-3 py-2">
                        {S.stamps.rewardPrefix} {p.rewardTemplate?.name}
                      </p>
                    </div>
                  );
                })}
              </div>
            )}

            {stampData?.completedCards?.length > 0 && (
              <div className="space-y-2 pt-2">
                <h3 className="text-xs font-bold uppercase text-gray-500">{S.stamps.completedTitle}</h3>
                {stampData.completedCards.map((c: any) => (
                  <div key={c._id} className="bg-white border rounded-xl p-3 flex items-center justify-between text-xs">
                    <span>Card #{c.cardNumber} completed ({new Date(c.completedAt).toLocaleDateString()})</span>
                    {c.voucherId?.code && (
                      <span className="font-mono font-bold text-green-700">{c.voucherId.code}</span>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Confirm Claim Modal */}
      {confirmReward && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-end sm:items-center justify-center p-4">
          <div className="bg-white rounded-2xl w-full max-w-sm p-5 space-y-4">
            <h3 className="font-black text-gray-900">{S.catalogue.confirmTitle}</h3>
            <p className="text-sm text-gray-600">
              {S.catalogue.confirmBody(confirmReward.name, confirmReward.costPoints)}
            </p>
            {claimError && <p className="text-xs font-semibold text-red-600">{claimError}</p>}
            <div className="flex gap-2">
              <button onClick={() => setConfirmReward(null)} className="flex-1 py-2.5 border rounded-xl text-xs font-bold">
                {S.catalogue.cancel}
              </button>
              <button
                onClick={handleConfirmClaim}
                disabled={claiming}
                className="flex-1 py-2.5 bg-gray-900 text-white rounded-xl text-xs font-bold disabled:opacity-50"
              >
                {claiming ? '...' : S.catalogue.confirmAction}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Claim Success Modal */}
      {claimedVoucher && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-end sm:items-center justify-center p-4">
          <div className="bg-white rounded-2xl w-full max-w-sm p-6 space-y-4 text-center relative">
            <button onClick={() => setClaimedVoucher(null)} className="absolute top-3 right-3 text-gray-400">
              <X size={18} />
            </button>
            <div className="w-12 h-12 mx-auto rounded-full bg-green-100 text-green-600 flex items-center justify-center">
              <Ticket size={24} />
            </div>
            <h3 className="font-black text-lg text-gray-900">{S.catalogue.successTitle}</h3>
            <p className="text-sm text-gray-600">{claimedVoucher.templateSnapshot?.name}</p>
            <div className="bg-gray-100 rounded-xl p-3 flex items-center justify-between">
              <span className="font-mono text-xl font-black tracking-widest">{claimedVoucher.code}</span>
              <button onClick={() => handleCopy(claimedVoucher.code)} className="text-xs font-bold text-gray-900">
                {copiedCode === claimedVoucher.code ? S.vouchers.copied : S.vouchers.copyCode}
              </button>
            </div>
            <p className="text-xs text-gray-400">
              {S.vouchers.expiresOn(new Date(claimedVoucher.expiresAt).toLocaleDateString())}
            </p>
          </div>
        </div>
      )}
    </div>
  );
};
