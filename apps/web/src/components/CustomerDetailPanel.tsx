import { useEffect, useMemo, useState } from 'react';
import { api } from '../utils/api';
import { useAuth } from '../context/AuthContext';
import { useNavigate } from 'react-router-dom';
import { Permission } from '@restaurant/types';
import { resolveEffectivePermissions } from '../config/navigation';
import { toast } from '../utils/feedback';
import { useLoyaltyClubOptional } from './loyaltyClub/LoyaltyClubContext';
import { 
  X, User, Phone, Calendar, Crown,
  ShoppingBag, Award, Clock, Receipt, IndianRupee,
  Activity, MapPin, Hash, ShieldCheck, Sparkles,
  Wallet as WalletIcon, Lock, Unlock
} from 'lucide-react';
import { formatMoney, getActiveCurrencySymbol } from '../utils/format';
import { CustomerSuggestions } from './insights/CustomerSuggestions';

interface CustomerDetailPanelProps {
  customerId: string;
  onClose: () => void;
  embedded?: boolean;
  maskPhones?: boolean;
}

export default function CustomerDetailPanel({
  customerId,
  onClose,
  embedded,
  maskPhones,
}: CustomerDetailPanelProps) {
  const { user } = useAuth();
  const clubCtx = useLoyaltyClubOptional();
  const isEmbedded = Boolean(embedded || clubCtx);
  const isOwner = user?.role === 'OWNER' || user?.role === 'SUPER_OWNER';
  const effectivePerms = useMemo(() => resolveEffectivePermissions(user), [user]);
  const hasAny = (perms: Permission[]) => isOwner || perms.some((p) => effectivePerms.includes(p));

  const canManageLoyalty = hasAny([Permission.LOYALTY_MANAGE, Permission.SETTINGS_MANAGE]);
  const canManageWallet = hasAny([Permission.WALLET_MANAGE, Permission.SETTINGS_MANAGE]);
  const canRefundWallet = hasAny([Permission.WALLET_REFUND, Permission.WALLET_MANAGE, Permission.SETTINGS_MANAGE]);
  const canUpdateConsent = hasAny([
    Permission.MARKETING_MANAGE,
    Permission.SETTINGS_MANAGE,
    Permission.INVOICE_CREATE,
    Permission.POS_ACCESS,
  ]);
  const canUnmaskPhone = hasAny([Permission.ANALYTICS_EXPORT]);
  const shouldMaskPhones = Boolean(maskPhones ?? isEmbedded) && !canUnmaskPhone;

  const navigate = useNavigate();
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [activeTab, setActiveTab] = useState<'orders' | 'loyalty' | 'wallet' | 'consent'>('orders');
  const [loyaltyDetails, setLoyaltyDetails] = useState<any>(null);
  const [walletDetails, setWalletDetails] = useState<any>(null);
  const [consentData, setConsentData] = useState<any>(null);

  // Wallet modal states
  const [showWalletFreeze, setShowWalletFreeze] = useState(false);
  const [walletFreezeReason, setWalletFreezeReason] = useState('');
  const [showWalletAdjust, setShowWalletAdjust] = useState(false);
  const [walletAdjForm, setWalletAdjForm] = useState({
    bucket: 'BONUS' as 'PAID' | 'GIFT' | 'BONUS',
    amountINR: '',
    reason: '',
  });
  const [showWalletRefund, setShowWalletRefund] = useState(false);
  const [walletRefundForm, setWalletRefundForm] = useState({
    amountINR: '',
    payoutMode: 'CASH' as 'CASH' | 'UPI_MANUAL' | 'BANK_MANUAL',
    reason: '',
  });
  const [walletActionBusy, setWalletActionBusy] = useState(false);
  const [showConsentModal, setShowConsentModal] = useState(false);
  const [consentDraft, setConsentDraft] = useState({
    whatsappMarketing: false,
    whatsappLoyaltyUpdates: false,
    smsMarketing: false,
    smsLoyaltyUpdates: false,
    preferredLanguage: 'en' as 'en' | 'hi',
  });
  const [consentSaving, setConsentSaving] = useState(false);
  const [showAdjust, setShowAdjust] = useState(false);
  const [adjPoints, setAdjPoints] = useState('');
  const [adjReason, setAdjReason] = useState('');
  const [adjError, setAdjError] = useState('');
  const [adjSubmitting, setAdjSubmitting] = useState(false);

  const [showGift, setShowGift] = useState(false);
  const [giftKind, setGiftKind] = useState<'FLAT' | 'PERCENT'>('FLAT');
  const [giftName, setGiftName] = useState('Thank You Gift');
  const [giftValue, setGiftValue] = useState('100');
  const [giftReason, setGiftReason] = useState('');
  const [giftError, setGiftError] = useState('');
  const [giftSubmitting, setGiftSubmitting] = useState(false);

  const [exportingDsr, setExportingDsr] = useState(false);
  const [showAnonymizeModal, setShowAnonymizeModal] = useState(false);
  const [anonReason, setAnonReason] = useState('');
  const [anonConfirmed, setAnonConfirmed] = useState(false);
  const [anonError, setAnonError] = useState('');
  const [anonSubmitting, setAnonSubmitting] = useState(false);
  const [dsrBanner, setDsrBanner] = useState('');

  const loadCustomer = async () => {
    try {
      setLoading(true);
      setError('');
      const custUrl = shouldMaskPhones
        ? `/customers/${customerId}?maskPhones=1`
        : `/customers/${customerId}`;
      const [custRes, loyRes, conRes, walRes] = await Promise.all([
        api.get(custUrl),
        api.get(`/loyalty/${customerId}/transactions`).catch(() => ({ data: null })),
        api.get(`/customers/${customerId}/consent`).catch(() => ({ data: null })),
        canManageWallet
          ? api.get(`/wallet/${customerId}`).catch(() => ({ data: null }))
          : Promise.resolve({ data: null }),
      ]);
      setData(custRes.data);
      setLoyaltyDetails(loyRes.data);
      setConsentData(conRes.data);
      setWalletDetails(walRes.data);
    } catch (err: any) {
      setError(err.response?.data?.error || 'Failed to load details');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    let isMounted = true;
    setDsrBanner('');
    setShowAnonymizeModal(false);
    setAnonReason('');
    setAnonConfirmed(false);
    setAnonError('');
    const fetchDetail = async () => {
      try {
        setLoading(true);
        setError('');
        const custUrl = shouldMaskPhones
          ? `/customers/${customerId}?maskPhones=1`
          : `/customers/${customerId}`;
        const [custRes, loyRes, conRes, walRes] = await Promise.all([
          api.get(custUrl),
          api.get(`/loyalty/${customerId}/transactions`).catch(() => ({ data: null })),
          api.get(`/customers/${customerId}/consent`).catch(() => ({ data: null })),
          canManageWallet
            ? api.get(`/wallet/${customerId}`).catch(() => ({ data: null }))
            : Promise.resolve({ data: null }),
        ]);
        if (isMounted) {
          setData(custRes.data);
          setLoyaltyDetails(loyRes.data);
          setConsentData(conRes.data);
          setWalletDetails(walRes.data);
        }
      } catch (err: any) {
        if (isMounted) setError(err.response?.data?.error || 'Failed to load details');
      } finally {
        if (isMounted) setLoading(false);
      }
    };
    fetchDetail();
    return () => { isMounted = false; };
  }, [customerId, shouldMaskPhones, canManageWallet]);

  const handleAdjustSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAdjError('');
    const pts = Math.trunc(Number(adjPoints));
    if (!Number.isFinite(pts) || pts === 0) {
      setAdjError('Enter a non-zero integer point adjustment (+/-)');
      return;
    }
    if (adjReason.trim().length < 5) {
      setAdjError('Reason must be at least 5 characters');
      return;
    }
    setAdjSubmitting(true);
    try {
      await api.post(`/loyalty/${customerId}/adjust`, {
        points: pts,
        reason: adjReason.trim(),
        idempotencyKey: `ui-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      });
      setShowAdjust(false);
      setAdjPoints('');
      setAdjReason('');
      await loadCustomer();
    } catch (err: any) {
      setAdjError(err?.response?.data?.error || 'Adjustment failed');
    } finally {
      setAdjSubmitting(false);
    }
  };

  const handleGiftSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setGiftError('');
    if (!giftName.trim()) {
      setGiftError('Voucher title is required');
      return;
    }
    const val = Number(giftValue);
    if (!Number.isFinite(val) || val <= 0) {
      setGiftError('Value must be greater than 0');
      return;
    }
    if (giftReason.trim().length < 5) {
      setGiftError('Reason must be at least 5 characters');
      return;
    }
    setGiftSubmitting(true);
    try {
      await api.post(`/customers/${customerId}/vouchers/issue`, {
        rewardTemplate: {
          name: giftName.trim(),
          kind: giftKind,
          value: val,
        },
        voucherValidityDays: 30,
        reason: giftReason.trim(),
        idempotencyKey: `gift-${customerId}-${Date.now()}`,
      });
      setShowGift(false);
      setGiftReason('');
      await loadCustomer();
    } catch (err: any) {
      setGiftError(err?.response?.data?.error || 'Failed to gift voucher');
    } finally {
      setGiftSubmitting(false);
    }
  };

  // Handle escape key
  useEffect(() => {
    const handleEsc = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', handleEsc);
    return () => window.removeEventListener('keydown', handleEsc);
  }, [onClose]);

  if (!customerId) return null;

  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      {/* Backdrop */}
      <div 
        className="absolute inset-0 bg-gray-900/40 backdrop-blur-sm transition-opacity"
        onClick={onClose}
      />

      {/* Slide-over panel */}
      <div className="relative w-full max-w-xl h-full bg-gray-50 flex flex-col shadow-2xl animate-in slide-in-from-right duration-300 z-10 border-l border-gray-200">
        
        {loading ? (
          <div className="flex-1 flex items-center justify-center">
            <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-maroon"></div>
          </div>
        ) : error ? (
          <div className="flex-1 flex flex-col items-center justify-center text-center p-8">
            <p className="text-red-500 font-semibold mb-4">{error}</p>
            <button onClick={onClose} className="px-4 py-2 bg-gray-200 rounded-lg font-medium text-sm hover:bg-gray-300">Close</button>
          </div>
        ) : data ? (
          <>
            {/* Header Section */}
            <div className="bg-white px-6 py-8 border-b border-gray-200 relative">
              <button 
                onClick={onClose} 
                className="absolute top-4 right-4 p-2 rounded-full hover:bg-gray-100 text-gray-500 transition-colors"
              >
                <X size={20} />
              </button>

              <div className="flex items-start justify-between">
                <div>
                  <h2 className="text-2xl font-black text-gray-900 flex items-center gap-2">
                    {data.customer.name}
                  </h2>
                  <div className="flex items-center gap-3 mt-2">
                    <span className="flex items-center gap-1.5 text-sm font-medium text-gray-600 bg-gray-100 px-3 py-1 rounded-full">
                      <Phone size={14} /> {data.customer.phone}
                    </span>
                    {data.customer.dob && (
                      <span className="flex items-center gap-1.5 text-sm font-medium text-gray-600 bg-gray-100 px-3 py-1 rounded-full">
                        <Calendar size={14} /> {new Date(data.customer.dob).toLocaleDateString()}
                      </span>
                    )}
                  </div>
                </div>
                
                <div className="text-right">
                  <div className="text-3xl font-black text-maroon">
                    {data.customer.loyaltyPoints?.toLocaleString() || 0}
                  </div>
                  <div className="text-xs font-bold text-gray-400 uppercase tracking-widest mt-0.5">Points</div>
                </div>
              </div>

              {/* Badges */}
              <div className="flex flex-wrap gap-2 mt-6">
                <span className={`flex items-center gap-1.5 px-3 py-1 rounded text-xs font-bold tracking-widest ${
                  data.customer.tier === 'PLATINUM' ? 'bg-gray-800 text-gray-100' :
                  data.customer.tier === 'GOLD' ? 'bg-yellow-100 text-yellow-800' :
                  data.customer.tier === 'SILVER' ? 'bg-gray-200 text-gray-700' :
                  'bg-orange-100 text-orange-800'
                }`}>
                  <Crown size={12} /> {data.customer.tier}
                </span>
                <span className={`px-3 py-1 rounded-full text-xs font-semibold ${
                  data.customer.segment === 'VIP' ? 'bg-purple-100 text-purple-700' :
                  data.customer.segment === 'NEW' ? 'bg-green-100 text-green-700' :
                  data.customer.segment === 'LAPSED' ? 'bg-gray-100 text-gray-600' :
                  'bg-blue-100 text-blue-700'
                }`}>
                  {data.customer.segment} Segment
                </span>
                {data.customer.isAnonymized && (
                  <span className="px-3 py-1 rounded-full text-xs font-bold bg-red-100 text-red-700">
                    Anonymized (DPDP)
                  </span>
                )}
              </div>
              {isOwner && (
                <div className="mt-4 pt-3 border-t border-gray-100 flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={exportingDsr}
                    onClick={async () => {
                      setExportingDsr(true);
                      setDsrBanner('');
                      try {
                        const res = await api.get(`/customers/${customerId}/data-export`);
                        const blob = new Blob([JSON.stringify(res.data, null, 2)], { type: 'application/json' });
                        const url = URL.createObjectURL(blob);
                        const a = document.createElement('a');
                        a.href = url;
                        a.download = `customer-dpdp-export-${customerId.slice(-6)}.json`;
                        a.click();
                        URL.revokeObjectURL(url);
                        setDsrBanner('Customer data export downloaded.');
                      } catch (e: any) {
                        setDsrBanner(e?.response?.data?.error || 'Export failed.');
                      } finally {
                        setExportingDsr(false);
                      }
                    }}
                    className="px-3 py-1.5 text-xs font-semibold border border-gray-300 rounded-lg hover:bg-gray-50 text-gray-700 disabled:opacity-50"
                  >
                    {exportingDsr ? 'Exporting...' : 'Export DPDP Data (JSON)'}
                  </button>
                  {!data.customer.isAnonymized && (
                    <button
                      type="button"
                      onClick={() => {
                        setAnonReason('');
                        setAnonConfirmed(false);
                        setAnonError('');
                        setShowAnonymizeModal(true);
                      }}
                      className="px-3 py-1.5 text-xs font-semibold border border-red-300 text-red-700 rounded-lg hover:bg-red-50"
                    >
                      Anonymize Customer (DPDP)
                    </button>
                  )}
                  {dsrBanner && <span className="text-xs text-gray-600">{dsrBanner}</span>}
                </div>
              )}
            </div>

            {/* Quick Stats Grid */}
            <div className="grid grid-cols-3 divide-x divide-gray-200 border-b border-gray-200 bg-white">
              <div className="p-4 text-center">
                <div className="text-sm font-medium text-gray-500 mb-1 flex items-center justify-center gap-1.5">
                  <ShoppingBag size={14} /> Visits
                </div>
                <div className="font-bold text-lg text-gray-900">{data.customer.totalVisits || 0}</div>
              </div>
              <div className="p-4 text-center">
                <div className="text-sm font-medium text-gray-500 mb-1 flex items-center justify-center gap-1.5">
                  <IndianRupee size={14} /> Lifetime Spend
                </div>
                <div className="font-bold text-lg text-gray-900">{formatMoney(data.customer.totalSpend || 0)}</div>
              </div>
              <div className="p-4 text-center">
                <div className="text-sm font-medium text-gray-500 mb-1 flex items-center justify-center gap-1.5">
                  <Clock size={14} /> Last Visit
                </div>
                <div className="font-bold text-sm text-gray-900 mt-1.5">
                  {data.customer.lastVisitDate ? new Date(data.customer.lastVisitDate).toLocaleDateString() : 'Never'}
                </div>
              </div>
            </div>

            {/* Customer Insights & Next-Best-Offer Card */}
            {(data.insights || (data.suggestions && data.suggestions.length > 0)) && (
              <div className="p-4 bg-white border-b border-gray-200 space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-black uppercase tracking-wider text-gray-600 flex items-center gap-1.5">
                    <Sparkles size={13} className="text-maroon" /> Customer Insights
                  </h3>
                  {data.insights?.rfm?.segment && (
                    <span className="text-xs font-bold px-2.5 py-0.5 rounded-full bg-red-50 text-maroon border border-red-200">
                      {data.insights.rfm.segment} (R{data.insights.rfm.r}·F{data.insights.rfm.f}·M{data.insights.rfm.m})
                    </span>
                  )}
                </div>
                {data.insights && (
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-xs">
                    <div className="bg-gray-50 rounded-lg p-2.5">
                      <div className="text-gray-500">Churn Risk</div>
                      <div className="font-bold text-gray-900">
                        {data.insights.churn?.level} ({data.insights.churn?.score}/100)
                      </div>
                      {data.insights.churn?.expectedNextVisitAt && (
                        <div className="text-[11px] text-gray-500">
                          Next visit ~{new Date(data.insights.churn.expectedNextVisitAt).toLocaleDateString()}
                        </div>
                      )}
                    </div>
                    <div className="bg-gray-50 rounded-lg p-2.5">
                      <div className="text-gray-500">Est. 12m Revenue</div>
                      <div className="font-bold text-gray-900">
                        {formatMoney(Number(data.insights.clv12mINR || 0))}
                      </div>
                      <div className="text-[11px] text-gray-500">
                        AOV {formatMoney(Number(data.insights.aovINR || 0))} · {data.insights.preferredDaypart}
                      </div>
                    </div>
                    <div className="bg-gray-50 rounded-lg p-2.5 col-span-2 sm:col-span-1">
                      <div className="text-gray-500">Favourites</div>
                      <div className="font-semibold text-gray-800 truncate">
                        {(data.insights.favoriteItems || []).slice(0, 2).map((i: any) => i.name).join(', ') || '—'}
                      </div>
                      <div className="text-[11px] text-gray-500 truncate">
                        {(data.insights.favoriteCategories || []).slice(0, 2).map((c: any) => c.name).join(', ') || '—'}
                      </div>
                    </div>
                  </div>
                )}
                <CustomerSuggestions
                  customerId={data.customer._id}
                  suggestions={data.suggestions}
                  onVoucherIssued={() => loadCustomer()}
                />
              </div>
            )}

            {/* Tabs */}
            <div className="flex border-b border-gray-200 bg-white px-4 overflow-x-auto">
              <button
                onClick={() => setActiveTab('orders')}
                className={`px-4 py-3.5 text-xs sm:text-sm font-semibold border-b-2 whitespace-nowrap transition-colors flex items-center gap-1.5 ${
                  activeTab === 'orders' 
                    ? 'border-maroon text-maroon' 
                    : 'border-transparent text-gray-500 hover:text-gray-700'
                }`}
              >
                <Receipt size={15} /> Order History
              </button>
              <button
                onClick={() => setActiveTab('loyalty')}
                className={`px-4 py-3.5 text-xs sm:text-sm font-semibold border-b-2 whitespace-nowrap transition-colors flex items-center gap-1.5 ${
                  activeTab === 'loyalty' 
                    ? 'border-maroon text-maroon' 
                    : 'border-transparent text-gray-500 hover:text-gray-700'
                }`}
              >
                <Award size={15} /> Points &amp; Rewards
              </button>
              <button
                onClick={() => setActiveTab('wallet')}
                className={`px-4 py-3.5 text-xs sm:text-sm font-semibold border-b-2 whitespace-nowrap transition-colors flex items-center gap-1.5 ${
                  activeTab === 'wallet'
                    ? 'border-maroon text-maroon'
                    : 'border-transparent text-gray-500 hover:text-gray-700'
                }`}
              >
                <WalletIcon size={15} /> Wallet
              </button>
              <button
                onClick={() => setActiveTab('consent')}
                className={`px-4 py-3.5 text-xs sm:text-sm font-semibold border-b-2 whitespace-nowrap transition-colors flex items-center gap-1.5 ${
                  activeTab === 'consent'
                    ? 'border-maroon text-maroon'
                    : 'border-transparent text-gray-500 hover:text-gray-700'
                }`}
              >
                <ShieldCheck size={15} /> Consent Ledger
              </button>
              {!isEmbedded && (
                <button
                  onClick={() => { onClose(); navigate(`/customer-ledger/${customerId}`); }}
                  className="px-4 py-3.5 text-xs sm:text-sm font-semibold border-b-2 border-transparent whitespace-nowrap text-gray-500 hover:text-maroon transition-colors flex items-center gap-1.5"
                >
                  <IndianRupee size={15} /> Financial Ledger
                </button>
              )}
            </div>

            {/* Content Area */}
            <div className="flex-1 overflow-y-auto bg-gray-50 p-6 space-y-4">
              
              {activeTab === 'orders' && (
                <div className="space-y-4">
                  {data.orders?.length === 0 ? (
                    <div className="text-center text-gray-500 py-8 bg-white rounded-xl border border-dashed border-gray-300">
                      No orders found for this customer.
                    </div>
                  ) : (
                    data.orders?.map((order: any) => (
                      <div key={order._id} className="bg-white border border-gray-200 rounded-xl p-4 shadow-sm hover:shadow-md transition-shadow">
                        <div className="flex justify-between items-start mb-3">
                          <div>
                            <div className="flex items-center gap-2 text-sm font-semibold text-gray-900">
                              <Hash size={14} className="text-gray-400" />
                              {order._id.slice(-6).toUpperCase()}
                              <span className="text-gray-300">•</span>
                              {new Date(order.createdAt).toLocaleDateString()}
                            </div>
                            <div className="text-xs text-gray-500 mt-1 flex items-center gap-1.5">
                              {order.tableNumber !== 'TAKEAWAY' ? <MapPin size={12} /> : <ShoppingBag size={12} />}
                              {order.tableNumber === 'TAKEAWAY' ? 'Takeaway' : `Table ${order.tableNumber}`}
                              {order.waiterName && <><span className="text-gray-300 mx-1">•</span> <User size={12} /> {order.waiterName}</>}
                            </div>
                          </div>
                          <div className="font-bold text-gray-900 bg-gray-100 px-3 py-1 rounded-lg">
                            {formatMoney(order.totalAmountINR)}
                          </div>
                        </div>
                        <div className="bg-gray-50 rounded-lg p-3 text-sm text-gray-600 mt-3">
                          <p className="line-clamp-2">
                            {order.items.map((item: any) => `${item.quantity}x ${item.name}`).join(', ')}
                          </p>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              )}

              {activeTab === 'loyalty' && (
                <div className="space-y-4">
                  {/* Store Wallet Summary */}
                  {data.wallet?.enabled && (
                    <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <div className="text-xs font-bold uppercase text-emerald-800">
                          Store Wallet ({data.wallet.status})
                        </div>
                        <div className="text-lg font-black text-emerald-900">
                          {formatMoney(Number(data.wallet.availableINR || 0))} available
                        </div>
                        <div className="text-[11px] text-emerald-800 mt-0.5">
                          Paid {formatMoney(data.wallet.paidINR)} · Gift {formatMoney(data.wallet.giftINR)} · Bonus {formatMoney(data.wallet.bonusINR)}
                          {data.wallet.heldINR > 0 ? ` · Held ${formatMoney(data.wallet.heldINR)}` : ''}
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Balance, Tier Validity & Manual Adjustment */}
                  <div className="bg-white border border-gray-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <div className="text-xs text-gray-500">Available / Held Balance</div>
                      <div className="text-lg font-black text-maroon">
                        {Math.max(0, (data.customer?.loyaltyPoints || 0) - (loyaltyDetails?.heldPoints || 0)).toLocaleString()} pts
                        {(loyaltyDetails?.heldPoints || 0) > 0 && (
                          <span className="text-xs font-semibold text-amber-600 ml-2">
                            ({loyaltyDetails.heldPoints} held)
                          </span>
                        )}
                      </div>
                      {loyaltyDetails?.tierValidUntil && (
                        <div className="text-xs text-gray-500 mt-0.5">
                          Tier ({loyaltyDetails.tier}) valid until{' '}
                          <b>{new Date(loyaltyDetails.tierValidUntil).toLocaleDateString()}</b>
                        </div>
                      )}
                    </div>
                    {canManageLoyalty && (
                      <div className="flex gap-2">
                        <button
                          onClick={() => { setGiftError(''); setShowGift(true); }}
                          className="px-3.5 py-2 bg-amber-600 text-white rounded-lg text-xs font-bold hover:bg-amber-700"
                        >
                          Gift Voucher
                        </button>
                        <button
                          onClick={() => { setAdjError(''); setShowAdjust(true); }}
                          className="px-3.5 py-2 bg-maroon text-white rounded-lg text-xs font-bold hover:bg-maroon/90"
                        >
                          Adjust Points
                        </button>
                      </div>
                    )}
                  </div>

                  {/* Vouchers */}
                  {loyaltyDetails?.vouchers && loyaltyDetails.vouchers.length > 0 && (
                    <div className="bg-white border border-gray-200 rounded-xl p-4 space-y-2">
                      <div className="text-xs font-bold uppercase text-gray-500">Vouchers</div>
                      <div className="space-y-1.5">
                        {loyaltyDetails.vouchers.map((v: any) => (
                          <div key={v._id} className="flex justify-between items-center text-xs bg-gray-50 px-3 py-2 rounded-lg">
                            <div>
                              <span className="font-mono font-bold text-gray-900">{v.code}</span>
                              <span className="ml-2 text-gray-700">{v.templateSnapshot?.name}</span>
                              <span className="ml-2 text-[10px] text-gray-400">({v.source})</span>
                            </div>
                            <div className="text-right">
                              <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                                v.status === 'ISSUED' ? 'bg-green-100 text-green-700' :
                                v.status === 'USED' ? 'bg-blue-100 text-blue-700' :
                                'bg-gray-200 text-gray-600'
                              }`}>{v.status}</span>
                              <span className="block text-[10px] text-gray-400 mt-0.5">
                                Exp {new Date(v.expiresAt).toLocaleDateString()}
                              </span>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Stamp Cards */}
                  {loyaltyDetails?.stampCards && loyaltyDetails.stampCards.length > 0 && (
                    <div className="bg-white border border-gray-200 rounded-xl p-4 space-y-2">
                      <div className="text-xs font-bold uppercase text-gray-500">Stamp Cards</div>
                      <div className="space-y-2">
                        {loyaltyDetails.stampCards.map((sc: any) => {
                          const reqStamps = sc.programId?.stampsRequired || 10;
                          const pct = Math.min(100, Math.round((sc.stampCount / reqStamps) * 100));
                          return (
                            <div key={sc._id} className="bg-gray-50 p-3 rounded-lg space-y-1.5 text-xs">
                              <div className="flex justify-between items-center">
                                <span className="font-bold text-gray-800">
                                  {sc.programId?.artwork?.emoji || '☕'} {sc.programId?.name || 'Stamp Card'} #{sc.cardNumber}
                                </span>
                                <span className="font-bold text-maroon">
                                  {sc.stampCount}/{reqStamps} · {sc.status}
                                </span>
                              </div>
                              <div className="w-full h-1.5 bg-gray-200 rounded-full overflow-hidden">
                                <div className="h-full bg-maroon" style={{ width: `${pct}%` }} />
                              </div>
                              {sc.voucherId?.code && (
                                <p className="text-[11px] text-emerald-700 font-semibold">
                                  Reward Voucher: <span className="font-mono">{sc.voucherId.code}</span> ({sc.voucherId.status})
                                </p>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* Milestone Grants */}
                  {loyaltyDetails?.milestoneGrants && loyaltyDetails.milestoneGrants.length > 0 && (
                    <div className="bg-white border border-gray-200 rounded-xl p-4 space-y-2">
                      <div className="text-xs font-bold uppercase text-gray-500">Milestones Unlocked</div>
                      <div className="flex flex-wrap gap-1.5">
                        {loyaltyDetails.milestoneGrants.map((mg: any) => (
                          <span key={mg._id} className="text-xs bg-purple-50 text-purple-800 border border-purple-200 px-2.5 py-1 rounded-full font-semibold">
                            {mg.milestoneId?.name || 'Milestone'} ({mg.occurrenceKey})
                          </span>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Active Point Lots */}
                  {loyaltyDetails?.lots && loyaltyDetails.lots.length > 0 && (
                    <div className="bg-white border border-gray-200 rounded-xl p-4 space-y-2">
                      <div className="text-xs font-bold uppercase text-gray-500">Active Point Lots (FIFO)</div>
                      <div className="space-y-1.5">
                        {loyaltyDetails.lots.map((lot: any) => (
                          <div key={lot._id} className="flex justify-between items-center text-xs bg-gray-50 px-3 py-2 rounded-lg">
                            <div>
                              <span className="font-bold text-gray-800">{lot.source}</span>
                              <span className="text-gray-400 ml-2">
                                Earned {new Date(lot.earnedAt).toLocaleDateString()}
                              </span>
                            </div>
                            <div className="text-right">
                              <span className="font-bold text-green-700">{lot.pointsRemaining} / {lot.pointsOriginal} pts</span>
                              <span className="block text-[11px] text-gray-500">
                                {lot.expiresAt ? `Exp: ${new Date(lot.expiresAt).toLocaleDateString()}` : 'Never expires'}
                              </span>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {data.transactions?.length === 0 ? (
                    <div className="text-center text-gray-500 py-8 bg-white rounded-xl border border-dashed border-gray-300">
                      No points history yet.
                    </div>
                  ) : (
                    data.transactions?.map((tx: any) => (
                      <div key={tx._id} className="bg-white border border-gray-200 rounded-xl p-4 shadow-sm flex items-center justify-between">
                        <div className="flex items-center gap-4">
                          <div className={`w-10 h-10 rounded-full flex items-center justify-center ${
                            tx.type === 'EARNED' ? 'bg-green-100 text-green-600' :
                            tx.type === 'REDEEMED' ? 'bg-red-100 text-red-600' :
                            'bg-gray-100 text-gray-600'
                          }`}>
                            <Activity size={18} />
                          </div>
                          <div>
                            <div className="font-semibold text-gray-900">{tx.description || tx.type}</div>
                            <div className="text-xs text-gray-500 mt-0.5">{new Date(tx.createdAt).toLocaleString()}</div>
                          </div>
                        </div>
                        <div className={`font-black ${
                          tx.type === 'EARNED' ? 'text-green-600' :
                          tx.type === 'REDEEMED' ? 'text-red-500' :
                          'text-gray-500'
                        }`}>
                          {tx.type === 'EARNED' ? '+' : tx.type === 'REDEEMED' ? '-' : ''}{tx.points} pts
                        </div>
                      </div>
                    ))
                  )}
                </div>
              )}

              {activeTab === 'wallet' && (
                <div className="space-y-4">
                  {(() => {
                    const w = walletDetails?.wallet || data.wallet;
                    if (!w) {
                      return (
                        <div className="text-center text-gray-500 py-8 bg-white rounded-xl border border-dashed text-xs">
                          No wallet data available.
                        </div>
                      );
                    }
                    return (
                      <>
                        <div className="bg-white border border-gray-200 rounded-xl p-4 space-y-3">
                          <div className="flex items-center justify-between">
                            <div>
                              <div className="text-xs font-bold uppercase text-gray-500">
                                Store Wallet Status
                              </div>
                              <div className="flex items-center gap-2 mt-1">
                                <span
                                  className={`px-2 py-0.5 rounded-full text-[11px] font-bold ${
                                    w.status === 'FROZEN'
                                      ? 'bg-red-100 text-red-700'
                                      : 'bg-emerald-100 text-emerald-700'
                                  }`}
                                >
                                  {w.status || 'ACTIVE'}
                                </span>
                                <span className="text-lg font-black text-maroon">
                                  {formatMoney(Number(w.availableINR || 0))} available
                                </span>
                              </div>
                              {w.frozenReason && (
                                <p className="text-xs text-red-600 mt-1">Frozen: {w.frozenReason}</p>
                              )}
                            </div>
                          </div>

                          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                            <div className="bg-gray-50 rounded-lg p-2.5">
                              <div className="text-gray-500">Paid Bucket</div>
                              <div className="font-bold text-gray-900">{formatMoney(w.paidINR ?? 0)}</div>
                            </div>
                            <div className="bg-gray-50 rounded-lg p-2.5">
                              <div className="text-gray-500">Gift Bucket</div>
                              <div className="font-bold text-gray-900">{formatMoney(w.giftINR ?? 0)}</div>
                            </div>
                            <div className="bg-gray-50 rounded-lg p-2.5">
                              <div className="text-gray-500">Bonus Bucket</div>
                              <div className="font-bold text-gray-900">{formatMoney(w.bonusINR ?? 0)}</div>
                            </div>
                            <div className="bg-amber-50 rounded-lg p-2.5">
                              <div className="text-amber-700">Held</div>
                              <div className="font-bold text-amber-900">{formatMoney(w.heldINR ?? 0)}</div>
                            </div>
                          </div>

                          {(canManageWallet || canRefundWallet) && (
                            <div className="flex flex-wrap gap-2 pt-2 border-t text-xs">
                              {canManageWallet && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setWalletAdjForm({ bucket: 'BONUS', amountINR: '', reason: '' });
                                    setShowWalletAdjust(true);
                                  }}
                                  className="px-3 py-1.5 bg-maroon text-white rounded-lg font-bold"
                                >
                                  Adjust Balance
                                </button>
                              )}
                              {canRefundWallet && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setWalletRefundForm({ amountINR: '', payoutMode: 'CASH', reason: '' });
                                    setShowWalletRefund(true);
                                  }}
                                  className="px-3 py-1.5 bg-blue-600 text-white rounded-lg font-bold"
                                >
                                  Request Refund
                                </button>
                              )}
                              {canManageWallet &&
                                (w.status === 'FROZEN' ? (
                                  <button
                                    type="button"
                                    disabled={walletActionBusy}
                                    onClick={async () => {
                                      setWalletActionBusy(true);
                                      try {
                                        await api.post(`/wallet/${customerId}/unfreeze`);
                                        toast.success('Wallet unfrozen');
                                        await loadCustomer();
                                      } catch (err: any) {
                                        toast.error(err?.response?.data?.error || 'Failed to unfreeze wallet');
                                      } finally {
                                        setWalletActionBusy(false);
                                      }
                                    }}
                                    className="px-3 py-1.5 bg-emerald-100 text-emerald-700 rounded-lg font-bold inline-flex items-center gap-1"
                                  >
                                    <Unlock size={12} /> Unfreeze
                                  </button>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setWalletFreezeReason('');
                                      setShowWalletFreeze(true);
                                    }}
                                    className="px-3 py-1.5 bg-red-100 text-red-700 rounded-lg font-bold inline-flex items-center gap-1"
                                  >
                                    <Lock size={12} /> Freeze
                                  </button>
                                ))}
                            </div>
                          )}
                        </div>

                        {walletDetails?.bonusLots?.length > 0 && (
                          <div className="bg-white border border-gray-200 rounded-xl p-4 space-y-2">
                            <div className="text-xs font-bold uppercase text-gray-500">
                              Active Bonus Lots
                            </div>
                            <div className="space-y-1.5 text-xs">
                              {walletDetails.bonusLots.map((lot: any) => (
                                <div
                                  key={lot._id}
                                  className="flex justify-between bg-gray-50 px-3 py-2 rounded-lg"
                                >
                                  <span className="font-semibold text-gray-700">
                                    {formatMoney(lot.remainingINR)} / {formatMoney(lot.originalINR)}
                                  </span>
                                  <span className="text-gray-500">
                                    {lot.expiresAt
                                      ? `Exp ${new Date(lot.expiresAt).toLocaleDateString()}`
                                      : 'No expiry'}
                                  </span>
                                </div>
                              ))}
                            </div>
                          </div>
                        )}

                        <div className="bg-white border border-gray-200 rounded-xl p-4 space-y-2">
                          <div className="text-xs font-bold uppercase text-gray-500">
                            Wallet Ledger
                          </div>
                          {!walletDetails ? (
                            <p className="text-xs text-gray-500">
                              Wallet manage permission required to inspect full ledger.
                            </p>
                          ) : walletDetails.transactions?.length === 0 ? (
                            <p className="text-xs text-gray-500">No wallet transactions yet.</p>
                          ) : (
                            <div className="space-y-1.5">
                              {walletDetails.transactions.map((t: any) => (
                                <div
                                  key={t._id}
                                  className="text-xs bg-gray-50 rounded-lg p-2.5 flex justify-between items-center"
                                >
                                  <div>
                                    <div className="font-bold text-gray-900">{t.type}</div>
                                    <div className="text-gray-500">
                                      {t.reason || t.channel} · {new Date(t.at).toLocaleString()}
                                    </div>
                                  </div>
                                  <div className="text-right font-mono">
                                    <div>
                                      P:{t.deltasINR?.paid ?? 0} G:{t.deltasINR?.gift ?? 0} B:{t.deltasINR?.bonus ?? 0}
                                    </div>
                                    <div className="text-gray-500">Bal {formatMoney(t.totalAfterINR ?? 0)}</div>
                                  </div>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      </>
                    );
                  })()}
                </div>
              )}

              {activeTab === 'consent' && (
                <div className="space-y-4">
                  <div className="bg-white border border-gray-200 rounded-xl p-4 flex items-center justify-between">
                    <div className="text-xs space-y-1">
                      <div className="font-bold text-gray-900">
                        WhatsApp Marketing: {consentData?.consentState?.WHATSAPP?.MARKETING || 'NOT RECORDED'}
                      </div>
                      <div className="text-gray-600">
                        WhatsApp Loyalty Updates: <b>{consentData?.consentState?.WHATSAPP?.LOYALTY_UPDATES || 'NOT RECORDED'}</b> · Lang: <b>{(consentData?.preferredLanguage || 'en').toUpperCase()}</b>
                      </div>
                    </div>
                    {canUpdateConsent && (
                      <button
                        onClick={() => {
                          const wa = consentData?.consentState?.WHATSAPP || {};
                          const sms = consentData?.consentState?.SMS || {};
                          setConsentDraft({
                            whatsappMarketing: wa.MARKETING === 'GRANTED',
                            whatsappLoyaltyUpdates: wa.LOYALTY_UPDATES === 'GRANTED',
                            smsMarketing: sms.MARKETING === 'GRANTED',
                            smsLoyaltyUpdates: sms.LOYALTY_UPDATES === 'GRANTED',
                            preferredLanguage: consentData?.preferredLanguage === 'hi' ? 'hi' : 'en',
                          });
                          setShowConsentModal(true);
                        }}
                        className="px-3.5 py-2 bg-maroon text-white rounded-lg text-xs font-bold"
                      >
                        Update Consent
                      </button>
                    )}
                  </div>

                  {consentData?.suppressions?.length > 0 && (
                    <div className="bg-red-50 border border-red-200 rounded-xl p-3 text-xs text-red-800">
                      <b>Active Suppressions:</b> {consentData.suppressions.map((s: any) => `${s.channel} (${s.reason})`).join(', ')}
                    </div>
                  )}

                  <div className="space-y-2">
                    <div className="text-xs font-bold uppercase text-gray-500">Immutable Consent History</div>
                    {(consentData?.entries || []).length === 0 ? (
                      <div className="text-center text-gray-500 py-6 bg-white rounded-xl border border-dashed text-xs">
                        No consent ledger entries recorded yet.
                      </div>
                    ) : (
                      (consentData?.entries || []).map((entry: any) => (
                        <div key={entry._id} className="bg-white border rounded-xl p-3 text-xs flex justify-between items-center">
                          <div>
                            <span className="font-bold">{entry.channel} · {entry.purpose}</span>
                            <div className="text-gray-500">
                              Source: {entry.source} · Notice {entry.noticeVersion}
                            </div>
                          </div>
                          <div className="text-right">
                            <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                              entry.status === 'GRANTED' ? 'bg-emerald-100 text-emerald-700' : 'bg-red-100 text-red-700'
                            }`}>
                              {entry.status}
                            </span>
                            <div className="text-[10px] text-gray-400 mt-0.5">
                              {new Date(entry.at).toLocaleString()}
                            </div>
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              )}

            </div>
          </>
        ) : null}
      </div>

      {showConsentModal && (
        <div className="fixed inset-0 z-[60] bg-black/50 flex items-center justify-center p-4">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setConsentSaving(true);
              try {
                await api.post(`/customers/${customerId}/consent`, { ...consentDraft, source: 'ADMIN' });
                setShowConsentModal(false);
                await loadCustomer();
              } finally {
                setConsentSaving(false);
              }
            }}
            className="bg-white rounded-2xl max-w-md w-full p-5 space-y-3 shadow-xl text-xs"
          >
            <div className="flex justify-between items-center">
              <h3 className="text-base font-black text-gray-900">Update Customer Consent</h3>
              <button type="button" onClick={() => setShowConsentModal(false)} className="text-gray-400">
                <X size={18} />
              </button>
            </div>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={consentDraft.whatsappLoyaltyUpdates}
                onChange={(e) => setConsentDraft({ ...consentDraft, whatsappLoyaltyUpdates: e.target.checked })}
              />
              <span>WhatsApp: Loyalty Updates</span>
            </label>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={consentDraft.whatsappMarketing}
                onChange={(e) => setConsentDraft({ ...consentDraft, whatsappMarketing: e.target.checked })}
              />
              <span>WhatsApp: Marketing &amp; Offers</span>
            </label>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={consentDraft.smsLoyaltyUpdates}
                onChange={(e) => setConsentDraft({ ...consentDraft, smsLoyaltyUpdates: e.target.checked })}
              />
              <span>SMS: Loyalty Updates</span>
            </label>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={consentDraft.smsMarketing}
                onChange={(e) => setConsentDraft({ ...consentDraft, smsMarketing: e.target.checked })}
              />
              <span>SMS: Marketing &amp; Offers</span>
            </label>
            <div>
              <label className="block font-semibold mb-1">Preferred Language</label>
              <select
                value={consentDraft.preferredLanguage}
                onChange={(e) => setConsentDraft({ ...consentDraft, preferredLanguage: e.target.value as any })}
                className="w-full border rounded-lg px-2 py-1.5"
              >
                <option value="en">English (en)</option>
                <option value="hi">Hindi (hi)</option>
              </select>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setShowConsentModal(false)} className="px-4 py-2 border rounded-lg">
                Cancel
              </button>
              <button type="submit" disabled={consentSaving} className="px-4 py-2 bg-maroon text-white rounded-lg font-bold">
                {consentSaving ? 'Saving...' : 'Save Consent'}
              </button>
            </div>
          </form>
        </div>
      )}

      {showGift && (
        <div className="fixed inset-0 z-[60] bg-black/50 flex items-center justify-center p-4">
          <form onSubmit={handleGiftSubmit} className="bg-white rounded-2xl max-w-md w-full p-5 space-y-4 shadow-xl">
            <div className="flex justify-between items-center">
              <h3 className="text-base font-black text-gray-900">Gift Manual Voucher</h3>
              <button type="button" onClick={() => setShowGift(false)} className="text-gray-400 hover:text-gray-700">
                <X size={18} />
              </button>
            </div>
            <div>
              <label className="block text-xs font-semibold text-gray-600 mb-1">Offer Title *</label>
              <input
                type="text"
                value={giftName}
                onChange={(e) => setGiftName(e.target.value)}
                className="w-full border rounded-lg px-3 py-2 text-sm"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-gray-600 mb-1">Type</label>
                <select
                  value={giftKind}
                  onChange={(e) => setGiftKind(e.target.value as any)}
                  className="w-full border rounded-lg px-3 py-2 text-sm"
                >
                  <option value="FLAT">Flat {getActiveCurrencySymbol()} Off</option>
                  <option value="PERCENT">% Off</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-gray-600 mb-1">Value</label>
                <input
                  type="number"
                  min={1}
                  value={giftValue}
                  onChange={(e) => setGiftValue(e.target.value)}
                  className="w-full border rounded-lg px-3 py-2 text-sm"
                />
              </div>
            </div>
            <div>
              <label className="block text-xs font-semibold text-gray-600 mb-1">Reason (min 5 chars) *</label>
              <textarea
                rows={2}
                placeholder="Reason for gifting this voucher..."
                value={giftReason}
                onChange={(e) => setGiftReason(e.target.value)}
                className="w-full border rounded-lg px-3 py-2 text-sm"
              />
            </div>
            {giftError && <p className="text-xs font-semibold text-red-600">{giftError}</p>}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowGift(false)}
                className="px-4 py-2 border rounded-lg text-sm font-semibold"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={giftSubmitting}
                className="px-4 py-2 bg-amber-600 text-white rounded-lg text-sm font-bold disabled:opacity-50"
              >
                {giftSubmitting ? 'Issuing...' : 'Issue Voucher'}
              </button>
            </div>
          </form>
        </div>
      )}

      {showAdjust && (
        <div className="fixed inset-0 z-[60] bg-black/50 flex items-center justify-center p-4">
          <form onSubmit={handleAdjustSubmit} className="bg-white rounded-2xl max-w-md w-full p-5 space-y-4 shadow-xl">
            <div className="flex justify-between items-center">
              <h3 className="text-base font-black text-gray-900">Adjust Loyalty Points</h3>
              <button type="button" onClick={() => setShowAdjust(false)} className="text-gray-400 hover:text-gray-700">
                <X size={18} />
              </button>
            </div>
            <div>
              <label className="block text-xs font-semibold text-gray-600 mb-1">Points (+/- integer)</label>
              <input
                type="number"
                placeholder="e.g. 100 or -50"
                value={adjPoints}
                onChange={(e) => setAdjPoints(e.target.value)}
                className="w-full border rounded-lg px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-gray-600 mb-1">Reason (min 5 chars) *</label>
              <textarea
                rows={3}
                placeholder="Reason for manual adjustment..."
                value={adjReason}
                onChange={(e) => setAdjReason(e.target.value)}
                className="w-full border rounded-lg px-3 py-2 text-sm"
              />
            </div>
            {adjError && <p className="text-xs font-semibold text-red-600">{adjError}</p>}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowAdjust(false)}
                className="px-4 py-2 border rounded-lg text-sm font-semibold"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={adjSubmitting}
                className="px-4 py-2 bg-maroon text-white rounded-lg text-sm font-bold disabled:opacity-50"
              >
                {adjSubmitting ? 'Applying...' : 'Apply Adjustment'}
              </button>
            </div>
          </form>
        </div>
      )}

      {showAnonymizeModal && (
        <div className="fixed inset-0 z-[60] bg-black/50 flex items-center justify-center p-4">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setAnonError('');
              if (anonReason.trim().length < 10) {
                setAnonError('Reason must be at least 10 characters.');
                return;
              }
              if (!anonConfirmed) {
                setAnonError('Please confirm irreversible anonymisation.');
                return;
              }
              setAnonSubmitting(true);
              try {
                await api.post(`/customers/${customerId}/anonymize`, {
                  reason: anonReason.trim(),
                  confirm: true,
                });
                setShowAnonymizeModal(false);
                setDsrBanner('Customer anonymised and messaging permanently suppressed.');
                await loadCustomer();
              } catch (err: any) {
                setAnonError(err?.response?.data?.error || 'Anonymisation blocked or failed.');
              } finally {
                setAnonSubmitting(false);
              }
            }}
            className="bg-white rounded-2xl max-w-md w-full p-5 space-y-4 shadow-xl"
          >
            <div className="flex justify-between items-center">
              <h3 className="text-base font-black text-red-700">Anonymize Customer (DPDP Erasure)</h3>
              <button type="button" onClick={() => setShowAnonymizeModal(false)} className="text-gray-400 hover:text-gray-700">
                <X size={18} />
              </button>
            </div>
            <p className="text-xs text-gray-600 leading-relaxed">
              This replaces personal identifiers (name, phone, email, DOB, referral code) with pseudonyms, withdraws all
              consents, suppresses future marketing/loyalty messages, and deletes derived Insights metrics. Retained GST
              tax invoices keep historical ledger integrity.
            </p>
            <div>
              <label className="block text-xs font-semibold text-gray-600 mb-1">Reason (min 10 chars) *</label>
              <textarea
                rows={3}
                placeholder="DPDP data erasure request verified from guest..."
                value={anonReason}
                onChange={(e) => setAnonReason(e.target.value)}
                className="w-full border rounded-lg px-3 py-2 text-sm"
              />
            </div>
            <label className="flex items-start gap-2 text-xs text-gray-700">
              <input
                type="checkbox"
                checked={anonConfirmed}
                onChange={(e) => setAnonConfirmed(e.target.checked)}
                className="mt-0.5"
              />
              <span>I understand this irreversibly anonymizes the customer profile and cannot be undone.</span>
            </label>
            {anonError && <p className="text-xs font-semibold text-red-600">{anonError}</p>}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowAnonymizeModal(false)}
                className="px-4 py-2 border rounded-lg text-sm font-semibold"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={anonSubmitting}
                className="px-4 py-2 bg-red-600 text-white rounded-lg text-sm font-bold disabled:opacity-50"
              >
                {anonSubmitting ? 'Anonymizing...' : 'Confirm Anonymize'}
              </button>
            </div>
          </form>
        </div>
      )}

      {showWalletFreeze && (
        <div className="fixed inset-0 z-[60] bg-black/50 flex items-center justify-center p-4">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (walletFreezeReason.trim().length < 5) {
                toast.error('Reason must be at least 5 characters');
                return;
              }
              setWalletActionBusy(true);
              try {
                await api.post(`/wallet/${customerId}/freeze`, { reason: walletFreezeReason.trim() });
                toast.success('Wallet frozen');
                setShowWalletFreeze(false);
                await loadCustomer();
              } catch (err: any) {
                toast.error(err?.response?.data?.error || 'Failed to freeze wallet');
              } finally {
                setWalletActionBusy(false);
              }
            }}
            className="bg-white rounded-2xl max-w-sm w-full p-5 space-y-3 shadow-xl text-xs"
          >
            <div className="flex justify-between items-center">
              <h3 className="text-base font-black text-gray-900">Freeze Store Wallet</h3>
              <button type="button" onClick={() => setShowWalletFreeze(false)} className="text-gray-400">
                <X size={18} />
              </button>
            </div>
            <textarea
              rows={3}
              placeholder="Reason (min 5 chars)"
              value={walletFreezeReason}
              onChange={(e) => setWalletFreezeReason(e.target.value)}
              className="w-full border rounded-lg p-2"
            />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setShowWalletFreeze(false)} className="px-4 py-2 border rounded-lg">
                Cancel
              </button>
              <button
                type="submit"
                disabled={walletActionBusy}
                className="px-4 py-2 bg-red-600 text-white rounded-lg font-bold disabled:opacity-50"
              >
                {walletActionBusy ? 'Freezing...' : 'Freeze Wallet'}
              </button>
            </div>
          </form>
        </div>
      )}

      {showWalletAdjust && (
        <div className="fixed inset-0 z-[60] bg-black/50 flex items-center justify-center p-4">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const amt = Number(walletAdjForm.amountINR);
              if (!Number.isFinite(amt) || amt === 0) {
                toast.error('Enter a non-zero INR amount');
                return;
              }
              if (walletAdjForm.reason.trim().length < 5) {
                toast.error('Reason must be at least 5 characters');
                return;
              }
              setWalletActionBusy(true);
              try {
                const res = await api.post(`/wallet/${customerId}/adjust`, {
                  bucket: walletAdjForm.bucket,
                  amountINR: amt,
                  reason: walletAdjForm.reason.trim(),
                  idempotencyKey: `adj_${customerId}_${Date.now()}`,
                });
                toast.success(res.data?.requiresApproval ? 'Submitted for second approver' : 'Wallet adjusted');
                setShowWalletAdjust(false);
                await loadCustomer();
              } catch (err: any) {
                toast.error(err?.response?.data?.error || 'Wallet adjustment failed');
              } finally {
                setWalletActionBusy(false);
              }
            }}
            className="bg-white rounded-2xl max-w-sm w-full p-5 space-y-3 shadow-xl text-xs"
          >
            <div className="flex justify-between items-center">
              <h3 className="text-base font-black text-gray-900">Adjust Wallet Balance</h3>
              <button type="button" onClick={() => setShowWalletAdjust(false)} className="text-gray-400">
                <X size={18} />
              </button>
            </div>
            <div>
              <label className="block font-semibold mb-1">Bucket</label>
              <select
                value={walletAdjForm.bucket}
                onChange={(e) => setWalletAdjForm({ ...walletAdjForm, bucket: e.target.value as any })}
                className="w-full border rounded-lg p-2"
              >
                <option value="BONUS">BONUS</option>
                <option value="GIFT">GIFT</option>
                <option value="PAID">PAID</option>
              </select>
            </div>
            <div>
              <label className="block font-semibold mb-1">Signed Amount ({getActiveCurrencySymbol()}, e.g. 200 or -50)</label>
              <input
                type="number"
                value={walletAdjForm.amountINR}
                onChange={(e) => setWalletAdjForm({ ...walletAdjForm, amountINR: e.target.value })}
                className="w-full border rounded-lg p-2"
              />
            </div>
            <div>
              <label className="block font-semibold mb-1">Reason (min 5 chars)</label>
              <input
                value={walletAdjForm.reason}
                onChange={(e) => setWalletAdjForm({ ...walletAdjForm, reason: e.target.value })}
                className="w-full border rounded-lg p-2"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setShowWalletAdjust(false)} className="px-4 py-2 border rounded-lg">
                Cancel
              </button>
              <button
                type="submit"
                disabled={walletActionBusy}
                className="px-4 py-2 bg-maroon text-white rounded-lg font-bold disabled:opacity-50"
              >
                {walletActionBusy ? 'Submitting...' : 'Submit'}
              </button>
            </div>
          </form>
        </div>
      )}

      {showWalletRefund && (
        <div className="fixed inset-0 z-[60] bg-black/50 flex items-center justify-center p-4">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const amt = Number(walletRefundForm.amountINR);
              if (!Number.isFinite(amt) || amt <= 0) {
                toast.error('Enter a positive refund amount');
                return;
              }
              if (walletRefundForm.reason.trim().length < 5) {
                toast.error('Reason must be at least 5 characters');
                return;
              }
              setWalletActionBusy(true);
              try {
                const res = await api.post(`/wallet/${customerId}/refund-requests`, {
                  amountINR: amt,
                  payoutMode: walletRefundForm.payoutMode,
                  reason: walletRefundForm.reason.trim(),
                  idempotencyKey: `ref_${customerId}_${Date.now()}`,
                });
                toast.success(
                  res.data?.requiresApproval ? 'Refund pending second approver' : 'Refund approved'
                );
                setShowWalletRefund(false);
                await loadCustomer();
              } catch (err: any) {
                toast.error(err?.response?.data?.error || 'Refund request failed');
              } finally {
                setWalletActionBusy(false);
              }
            }}
            className="bg-white rounded-2xl max-w-sm w-full p-5 space-y-3 shadow-xl text-xs"
          >
            <div className="flex justify-between items-center">
              <h3 className="text-base font-black text-gray-900">
                Request Refund (Paid max {formatMoney((walletDetails?.wallet || data.wallet)?.paidINR ?? 0)})
              </h3>
              <button type="button" onClick={() => setShowWalletRefund(false)} className="text-gray-400">
                <X size={18} />
              </button>
            </div>
            <div>
              <label className="block font-semibold mb-1">Amount ({getActiveCurrencySymbol()})</label>
              <input
                type="number"
                min={1}
                max={(walletDetails?.wallet || data.wallet)?.paidINR ?? undefined}
                value={walletRefundForm.amountINR}
                onChange={(e) => setWalletRefundForm({ ...walletRefundForm, amountINR: e.target.value })}
                className="w-full border rounded-lg p-2"
              />
            </div>
            <div>
              <label className="block font-semibold mb-1">Payout Mode</label>
              <select
                value={walletRefundForm.payoutMode}
                onChange={(e) => setWalletRefundForm({ ...walletRefundForm, payoutMode: e.target.value as any })}
                className="w-full border rounded-lg p-2"
              >
                <option value="CASH">Cash Payout</option>
                <option value="UPI_MANUAL">UPI Manual</option>
                <option value="BANK_MANUAL">Bank Transfer</option>
              </select>
            </div>
            <div>
              <label className="block font-semibold mb-1">Reason (min 5 chars)</label>
              <input
                value={walletRefundForm.reason}
                onChange={(e) => setWalletRefundForm({ ...walletRefundForm, reason: e.target.value })}
                className="w-full border rounded-lg p-2"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setShowWalletRefund(false)} className="px-4 py-2 border rounded-lg">
                Cancel
              </button>
              <button
                type="submit"
                disabled={walletActionBusy}
                className="px-4 py-2 bg-blue-600 text-white rounded-lg font-bold disabled:opacity-50"
              >
                {walletActionBusy ? 'Submitting...' : 'Submit Refund'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
