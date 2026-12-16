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
} from 'lucide-react';
import { api } from '../services/api';
import { LOYALTY_STRINGS as S } from '../i18n/loyalty';

export const Rewards = () => {
  const navigate = useNavigate();
  const [summary, setSummary] = useState<any>(null);
  const [history, setHistory] = useState<any[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    (async () => {
      try {
        setLoading(true);
        const [sumRes, histRes] = await Promise.all([
          api.get('/customer/loyalty/summary'),
          api.get('/customer/loyalty/history'),
        ]);
        setSummary(sumRes.data);
        setHistory(histRes.data.items || []);
        setNextCursor(histRes.data.nextCursor || null);
        setHasMore(Boolean(histRes.data.hasMore));
      } catch {
        navigate('/login');
      } finally {
        setLoading(false);
      }
    })();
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

  const handleCopyCode = async () => {
    if (!summary?.referral?.code) return;
    await navigator.clipboard?.writeText(summary.referral.code).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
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
      <header className="bg-white px-4 py-3.5 border-b border-gray-100 flex items-center gap-3 sticky top-0 z-10">
        <button onClick={() => navigate(-1)} className="p-2 rounded-xl border border-gray-200">
          <ArrowLeft size={18} />
        </button>
        <h1 className="text-lg font-black text-gray-900">{S.rewardsTitle}</h1>
      </header>

      <div className="p-4 space-y-4">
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
                ≈ ₹{(summary.availablePoints * summary.redemptionValuePerPoint).toFixed(0)}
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

        {/* Expiring Soon Banner */}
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

        {/* Referral Card */}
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
                onClick={handleCopyCode}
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
                    <p className="text-xs font-bold text-gray-900">
                      {S.txLabels[tx.type] || tx.type}
                    </p>
                    <p className="text-[11px] text-gray-500">{tx.description}</p>
                    <p className="text-[10px] text-gray-400 mt-0.5">
                      {new Date(tx.createdAt).toLocaleString()}
                    </p>
                  </div>
                  <span
                    className={`text-sm font-black shrink-0 ${
                      tx.points > 0 ? 'text-green-600' : 'text-red-500'
                    }`}
                  >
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
      </div>
    </div>
  );
};
