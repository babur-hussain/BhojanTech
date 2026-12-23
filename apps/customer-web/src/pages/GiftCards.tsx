import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowLeft, Gift, Copy, Check, MessageCircle, Loader2 } from 'lucide-react';
import { api, loadRazorpay } from '../services/api';
import { LOYALTY_STRINGS as S } from '../i18n/loyalty';
import { useCartStore } from '../store/cartStore';
import { formatMoney } from '../utils/currency';

export const GiftCards = () => {
  const navigate = useNavigate();
  const outletContext = useCartStore((s) => s.outletContext);
  const fmt = (n: number, decimals?: number) => formatMoney(n, outletContext, decimals !== undefined ? { decimals } : undefined);
  const [walletInfo, setWalletInfo] = useState<any>(null);
  const [loading, setLoading] = useState(true);

  const [redeemCode, setRedeemCode] = useState('');
  const [redeeming, setRedeeming] = useState(false);
  const [redeemError, setRedeemError] = useState('');
  const [redeemResult, setRedeemResult] = useState<string>('');

  const [amountINR, setAmountINR] = useState('500');
  const [recipientName, setRecipientName] = useState('');
  const [recipientPhone, setRecipientPhone] = useState('');
  const [message, setMessage] = useState('');
  const [buying, setBuying] = useState(false);
  const [buyError, setBuyError] = useState('');
  const [revealedCard, setRevealedCard] = useState<any>(null);
  const [pollingReveal, setPollingReveal] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const paymentStatus = params.get('payment');
    const gcId = params.get('giftCardId');
    api
      .get('/customer/wallet')
      .then((res) => {
        setWalletInfo(res.data);
        if (paymentStatus === 'success' && gcId) {
          void pollReveal(gcId);
        } else if (paymentStatus === 'cancelled') {
          setBuyError('Gift card payment was cancelled.');
        }
      })
      .catch((err) => {
        if (err?.response?.status === 401) navigate('/login');
      })
      .finally(() => setLoading(false));
  }, [navigate]);

  const handleRedeem = async (e: React.FormEvent) => {
    e.preventDefault();
    setRedeemError('');
    setRedeemResult('');
    if (!redeemCode.trim()) return;
    try {
      setRedeeming(true);
      const res = await api.post('/customer/giftcards/redeem', {
        code: redeemCode.trim().toUpperCase(),
        idempotencyKey: `gcred_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`,
      });
      setRedeemResult(S.giftCards.redeemedSuccess(res.data.creditedINR, res.data.wallet?.availableINR || 0));
      setRedeemCode('');
    } catch (err: any) {
      setRedeemError(err?.response?.data?.error || 'Could not redeem gift card.');
    } finally {
      setRedeeming(false);
    }
  };

  const pollReveal = async (giftCardId: string) => {
    setPollingReveal(true);
    for (let i = 0; i < 8; i++) {
      try {
        const res = await api.get(`/customer/giftcards/${giftCardId}/reveal`);
        if (res.data?.code) {
          setRevealedCard(res.data);
          setPollingReveal(false);
          return;
        }
      } catch (err: any) {
        const code = err?.response?.data?.code || err?.response?.data?.errorCode;
        if (code === 'REVEAL_FAILED_CONTACT_RESTAURANT') {
          setPollingReveal(false);
          setBuyError(
            'Payment received! Code display expired or was unavailable. Please contact the restaurant with your payment confirmation so they can reissue your gift card code.'
          );
          return;
        }
      }
      await new Promise((r) => setTimeout(r, 1500));
    }
    setPollingReveal(false);
    setBuyError(
      'Payment received — your gift card code is not immediately available to view here. Please contact the restaurant so they can reissue your gift card.'
    );
  };

  const handleBuy = async (e: React.FormEvent) => {
    e.preventDefault();
    setBuyError('');
    setRevealedCard(null);
    const amt = Number(amountINR || 0);
    if (!amt || amt <= 0) return setBuyError('Enter a valid gift card amount');
    if (!recipientName.trim() || recipientPhone.replace(/\D/g, '').length < 10) {
      return setBuyError('Recipient name and 10-digit phone are required');
    }
    try {
      setBuying(true);
      const res = await api.post('/customer/giftcards/purchase', {
        amountINR: amt,
        recipient: {
          name: recipientName.trim(),
          phone: recipientPhone.replace(/\D/g, '').slice(-10),
          ...(message.trim() ? { message: message.trim() } : {}),
        },
        returnBaseUrl: typeof window !== 'undefined' ? window.location.origin : undefined,
        idempotencyKey: `gcbuy_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`,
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
        name: 'Gift Card Purchase',
        description: `${fmt(amt, 0)} Gift Card for ${recipientName.trim()}`,
        order_id: res.data.razorpayOrderId,
        handler: async () => {
          await pollReveal(res.data.giftCardId);
        },
        modal: {
          ondismiss: () => setBuying(false),
        },
        theme: { color: '#B91C1C' },
      });
      rzp.open();
      setBuying(false);
    } catch (err: any) {
      setBuyError(err?.response?.data?.error || err?.message || 'Purchase failed');
      setBuying(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-gray-50 flex items-center justify-center">
        <Loader2 className="animate-spin text-brand-600" size={28} />
      </div>
    );
  }

  const limits = walletInfo?.limits || {};

  return (
    <div className="bg-gray-50 min-h-screen pb-24">
      <header className="bg-white px-4 py-4 shadow-sm flex items-center justify-between sticky top-0 z-10">
        <div className="flex items-center gap-3">
          <button onClick={() => navigate(-1)} className="p-2 border rounded-xl hover:bg-gray-50">
            <ArrowLeft size={18} />
          </button>
          <h1 className="text-lg font-bold text-gray-900">{S.giftCards.title}</h1>
        </div>
        <button
          onClick={() => navigate('/wallet')}
          className="text-xs font-bold text-emerald-700 bg-emerald-50 px-3 py-1.5 rounded-full"
        >
          {S.wallet.title}
        </button>
      </header>

      <div className="p-4 space-y-4">
        {walletInfo && !walletInfo.giftCardsEnabled ? (
          <div className="bg-white rounded-2xl p-6 text-center text-gray-500 text-sm border">
            {S.giftCards.disabled}
          </div>
        ) : (
          <>
            {/* Redeem Card */}
            <form onSubmit={handleRedeem} className="bg-white rounded-2xl p-4 shadow-sm border border-gray-100 space-y-3">
              <div className="flex items-center gap-2 font-bold text-gray-900 text-sm">
                <Gift size={17} className="text-brand-600" /> {S.giftCards.redeemTitle}
              </div>
              <input
                type="text"
                value={redeemCode}
                onChange={(e) => setRedeemCode(e.target.value.toUpperCase())}
                placeholder={S.giftCards.redeemPlaceholder}
                className="w-full border border-gray-200 rounded-xl px-3 py-2.5 text-sm font-mono font-bold tracking-wider bg-gray-50 focus:outline-none focus:border-brand-600"
              />
              {redeemError && <p className="text-xs font-semibold text-red-600">{redeemError}</p>}
              {redeemResult && <p className="text-xs font-semibold text-emerald-700 bg-emerald-50 p-2.5 rounded-xl">{redeemResult}</p>}
              <button
                type="submit"
                disabled={redeeming || !redeemCode.trim()}
                className="w-full py-2.5 bg-gray-900 text-white rounded-xl font-bold text-sm disabled:opacity-50"
              >
                {redeeming ? 'Redeeming...' : S.giftCards.redeemBtn}
              </button>
            </form>

            {/* Revealed Gift Card (One-time display after purchase) */}
            {(pollingReveal || revealedCard) && (
              <div className="bg-gradient-to-br from-rose-600 to-red-700 text-white rounded-2xl p-5 shadow-lg space-y-3">
                {pollingReveal ? (
                  <div className="flex items-center gap-2 text-sm font-semibold">
                    <Loader2 size={18} className="animate-spin" /> Confirming gift card activation...
                  </div>
                ) : (
                  <>
                    <div className="font-bold text-base">{S.giftCards.revealTitle}</div>
                    <p className="text-xs text-rose-100">{S.giftCards.revealCopyOnce}</p>
                    <div className="bg-white/15 rounded-xl p-3 flex items-center justify-between gap-2">
                      <span className="font-mono font-black text-lg tracking-wider">{revealedCard.code}</span>
                      <button
                        type="button"
                        onClick={() => {
                          navigator.clipboard?.writeText(revealedCard.code);
                          setCopied(true);
                          setTimeout(() => setCopied(false), 2000);
                        }}
                        className="bg-white text-rose-700 px-2.5 py-1 rounded-lg text-xs font-bold flex items-center gap-1"
                      >
                        {copied ? <Check size={13} /> : <Copy size={13} />} {copied ? 'Copied' : 'Copy'}
                      </button>
                    </div>
                    <div className="text-xs text-rose-100">
                      For {revealedCard.recipient?.name} · {fmt(revealedCard.faceValueINR)} · Valid until{' '}
                      {new Date(revealedCard.expiresAt).toLocaleDateString()}
                    </div>
                    <a
                      href={`https://wa.me/${revealedCard.recipient?.phone ? revealedCard.recipient.phone.replace(/\D/g, '') : ''}?text=${encodeURIComponent(
                        `Here is a ${fmt(revealedCard.faceValueINR)} Gift Card for you! Redeem code ${revealedCard.code} in your restaurant wallet.`
                      )}`}
                      target="_blank"
                      rel="noreferrer"
                      className="w-full py-2.5 bg-green-500 hover:bg-green-600 text-white rounded-xl font-bold text-xs flex items-center justify-center gap-1.5"
                    >
                      <MessageCircle size={15} /> {S.giftCards.shareWhatsApp}
                    </a>
                  </>
                )}
              </div>
            )}

            {/* Buy Card */}
            <form onSubmit={handleBuy} className="bg-white rounded-2xl p-4 shadow-sm border border-gray-100 space-y-3">
              <div className="font-bold text-gray-900 text-sm">{S.giftCards.buyTitle}</div>
              <div className="grid grid-cols-4 gap-2">
                {[500, 1000, 2000, 5000].map((v) => (
                  <button
                    key={v}
                    type="button"
                    onClick={() => setAmountINR(String(v))}
                    className={`py-2 rounded-xl border text-xs font-bold ${
                      Number(amountINR) === v
                        ? 'border-brand-600 bg-brand-50 text-brand-700'
                        : 'border-gray-200 text-gray-700'
                    }`}
                  >
                    {fmt(v, 0)}
                  </button>
                ))}
              </div>
              <input
                type="number"
                min={limits.giftCardMinINR || 100}
                max={limits.giftCardMaxINR || 10000}
                value={amountINR}
                onChange={(e) => setAmountINR(e.target.value)}
                className="w-full border border-gray-200 rounded-xl px-3 py-2 text-sm font-semibold bg-gray-50"
              />
              <input
                type="text"
                value={recipientName}
                onChange={(e) => setRecipientName(e.target.value)}
                placeholder={S.giftCards.recipientName}
                className="w-full border border-gray-200 rounded-xl px-3 py-2 text-sm bg-gray-50"
              />
              <input
                type="tel"
                maxLength={10}
                value={recipientPhone}
                onChange={(e) => setRecipientPhone(e.target.value.replace(/\D/g, ''))}
                placeholder={S.giftCards.recipientPhone}
                className="w-full border border-gray-200 rounded-xl px-3 py-2 text-sm bg-gray-50"
              />
              <input
                type="text"
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                placeholder={S.giftCards.messagePlaceholder}
                className="w-full border border-gray-200 rounded-xl px-3 py-2 text-sm bg-gray-50"
              />
              {buyError && <p className="text-xs font-semibold text-red-600">{buyError}</p>}
              <button
                type="submit"
                disabled={buying}
                className="w-full py-3 rounded-xl bg-brand-600 hover:bg-brand-700 text-white font-bold text-sm disabled:opacity-50"
              >
                {buying ? 'Starting Checkout...' : S.giftCards.buyBtn(Number(amountINR) || 0)}
              </button>
            </form>
          </>
        )}
      </div>
    </div>
  );
};
