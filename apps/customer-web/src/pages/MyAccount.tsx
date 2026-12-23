import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { User, Gift, Crown, Award, History as HistoryIcon, LogOut, ChevronRight, Share2, ArrowLeft, Wallet, Bell } from 'lucide-react';
import { useAuthStore } from '../store/authStore';
import { useCartStore } from '../store/cartStore';
import { api, getProfileDetails } from '../services/api';
import { LOYALTY_STRINGS as S } from '../i18n/loyalty';
import { formatMoney } from '../utils/currency';

export const MyAccount = () => {
    const navigate = useNavigate();
    const { user, isAuthenticated, logout } = useAuthStore();
    const outletContext = useCartStore(s => s.outletContext);
    const [profilePayload, setProfilePayload] = useState<any>(null);
    const [nudges, setNudges] = useState<any[]>([]);
    const [programName, setProgramName] = useState<string | null>(null);

    // Redirect to login if not authenticated
    useEffect(() => {
        if (!isAuthenticated) {
            navigate('/login', { state: { from: '/my-account' }, replace: true });
        }
    }, [isAuthenticated, navigate]);

    const handleLogout = () => {
        logout();
        navigate('/menu', { replace: true });
    };

    useEffect(() => {
        if (isAuthenticated) {
            getProfileDetails()
                .then(data => setProfilePayload(data))
                .catch(err => console.error('Failed to load profile', err));
            api.get('/customer/loyalty/summary')
                .then(res => {
                    setNudges(Array.isArray(res.data?.nudges) ? res.data.nudges : []);
                    if (res.data?.programName) setProgramName(String(res.data.programName));
                })
                .catch(() => {});
        }
    }, [isAuthenticated]);

    const liveProfile = profilePayload?.customer;
    const isLoyaltyEnabled = profilePayload?.isLoyaltyEnabled !== false;
    const redemptionValuePerPoint = Number(profilePayload?.redemptionValuePerPoint ?? 0);
    const tierProgress = profilePayload?.tierProgress;
    const referralBonusPoints = Number(profilePayload?.referralBonusPoints ?? 0);

    // Display profile data from auth store (with fallback)
    const profile = {
        name: liveProfile?.name || user?.displayName || 'Guest',
        phone: liveProfile?.phone || user?.phoneNumber || '',
        tier: tierProgress?.currentTier || liveProfile?.tier || 'BRONZE',
        points: liveProfile?.loyaltyPoints || 0,
        visits: liveProfile?.totalVisits || 0,
        referralCode: liveProfile?.referralCode || '',
    };

    return (
        <div className="flex flex-col min-h-screen bg-gray-50">
            {/* Header */}
            <div className="bg-brand-700 text-white px-5 pt-8 pb-12 rounded-b-[2.5rem] shadow-lg relative">
                <div className="flex items-center gap-3 mb-6">
                    <button onClick={() => navigate('/menu')} className="bg-white bg-opacity-20 p-2 rounded-full backdrop-blur-sm text-white hover:bg-opacity-30">
                        <ArrowLeft size={20} />
                    </button>
                    <div className="flex-1">
                        <h1 className="text-2xl font-black">{profile.name}</h1>
                        <p className="text-white text-opacity-80 text-sm">{profile.phone}</p>
                    </div>
                    <button className="bg-white bg-opacity-20 p-2 rounded-full backdrop-blur-sm">
                        <User size={20} />
                    </button>
                </div>

                {/* Loyalty Card */}
                <div className="absolute -bottom-16 left-5 right-5 bg-gradient-to-br from-gray-900 to-gray-800 rounded-2xl p-5 shadow-xl text-white transform hover:-translate-y-1 transition-transform border border-gray-700">
                    <div className="flex justify-between items-center mb-4">
                        <div className="flex items-center gap-2">
                            <Crown size={24} className="text-yellow-400" />
                            <span className="font-black tracking-widest text-yellow-400 text-sm">{profile.tier} MEMBER</span>
                        </div>
                        <p className="text-xs text-gray-400 font-medium">{profile.visits} Visits</p>
                    </div>
                    <div className="flex items-end justify-between">
                        <div>
                            <p className="text-gray-400 text-xs uppercase font-bold tracking-wider mb-1">Available Points</p>
                            <div className="flex items-baseline gap-1">
                                <h2 className="text-4xl font-black">{profile.points}</h2>
                                <span className="text-sm text-gray-400 font-medium">pts</span>
                            </div>
                        </div>
                        {isLoyaltyEnabled && redemptionValuePerPoint > 0 && (
                            <div className="text-right">
                                <p className="text-xs text-gray-400 mb-1">Value</p>
                                <p className="font-bold text-lg">{formatMoney(profile.points * redemptionValuePerPoint, outletContext, { decimals: 0 })}</p>
                            </div>
                        )}
                    </div>
                    {tierProgress && (
                        <p className="text-[11px] text-gray-400 mt-3 border-t border-gray-700 pt-2">
                            {tierProgress.nextTier
                                ? `Spend ${formatMoney(Number(tierProgress.spendNeeded), outletContext, { decimals: 0 })} more to unlock ${tierProgress.nextTier}`
                                : 'Top membership tier unlocked'}
                        </p>
                    )}
                </div>
            </div>

            <div className="px-5 pt-24 pb-8 space-y-4">
                {nudges.length > 0 && (
                    <div className="bg-white rounded-2xl p-4 shadow-sm border border-amber-100 space-y-2">
                        <h3 className="font-bold text-amber-800 text-xs uppercase tracking-wider">{S.nudges.en.title}</h3>
                        {nudges.map((n: any) => {
                            const fmt = (S.nudges.en as any)[n.kind];
                            if (typeof fmt !== 'function') return null;
                            return (
                                <p key={n.id} className="text-xs text-gray-800 bg-amber-50/70 rounded-xl px-3 py-2 font-medium">
                                    {fmt(n.params || {})}
                                </p>
                            );
                        })}
                    </div>
                )}

                {/* Referral Section */}
                {isLoyaltyEnabled && (
                    <div className="bg-white rounded-2xl p-4 shadow-sm border border-gray-100 flex items-center justify-between">
                        <div>
                            <h3 className="font-bold text-gray-900 text-sm">
                                Refer &amp; Earn{' '}
                                {referralBonusPoints > 0 && (
                                    <span className="bg-green-100 text-green-700 text-[10px] px-1.5 py-0.5 rounded ml-1">
                                        {referralBonusPoints} Pts
                                    </span>
                                )}
                            </h3>
                            <p className="text-gray-500 text-xs mt-0.5">Share your code: <b className="text-gray-800">{profile.referralCode}</b></p>
                        </div>
                        <button className="bg-saffron-500 bg-opacity-10 text-saffron-500 p-2.5 rounded-xl hover:bg-opacity-20">
                            <Share2 size={18} />
                        </button>
                    </div>
                )}

                {/* Menu Options */}
                <div className="bg-white rounded-2xl shadow-sm border border-gray-100 overflow-hidden">
                    <button onClick={() => navigate('/wallet')} className="w-full flex items-center justify-between p-4 border-b border-gray-50 hover:bg-gray-50">
                        <div className="flex items-center gap-3">
                            <div className="bg-emerald-50 text-emerald-600 p-2 rounded-lg"><Wallet size={20} /></div>
                            <span className="font-semibold text-gray-800">Store Wallet</span>
                        </div>
                        <ChevronRight size={18} className="text-gray-400" />
                    </button>
                    <button onClick={() => navigate('/gift-cards')} className="w-full flex items-center justify-between p-4 border-b border-gray-50 hover:bg-gray-50">
                        <div className="flex items-center gap-3">
                            <div className="bg-rose-50 text-rose-600 p-2 rounded-lg"><Gift size={20} /></div>
                            <span className="font-semibold text-gray-800">Gift Cards</span>
                        </div>
                        <ChevronRight size={18} className="text-gray-400" />
                    </button>
                    <button onClick={() => navigate('/rewards')} className="w-full flex items-center justify-between p-4 border-b border-gray-50 hover:bg-gray-50">
                        <div className="flex items-center gap-3">
                            <div className="bg-amber-50 text-amber-600 p-2 rounded-lg"><Award size={20} /></div>
                            <span className="font-semibold text-gray-800">{S.programTitle(programName)}</span>
                        </div>
                        <ChevronRight size={18} className="text-gray-400" />
                    </button>
                    <button onClick={() => navigate('/menu')} className="w-full flex items-center justify-between p-4 border-b border-gray-50 hover:bg-gray-50">
                        <div className="flex items-center gap-3">
                            <div className="bg-orange-50 text-orange-500 p-2 rounded-lg"><Gift size={20} /></div>
                            <span className="font-semibold text-gray-800">Order & Earn Rewards</span>
                        </div>
                        <ChevronRight size={18} className="text-gray-400" />
                    </button>
                    <button onClick={() => navigate('/history')} className="w-full flex items-center justify-between p-4 border-b border-gray-50 hover:bg-gray-50">
                        <div className="flex items-center gap-3">
                            <div className="bg-blue-50 text-blue-500 p-2 rounded-lg"><HistoryIcon size={20} /></div>
                            <span className="font-semibold text-gray-800">Visit History</span>
                        </div>
                        <ChevronRight size={18} className="text-gray-400" />
                    </button>
                    <button onClick={() => navigate('/preferences')} className="w-full flex items-center justify-between p-4 border-b border-gray-50 hover:bg-gray-50">
                        <div className="flex items-center gap-3">
                            <div className="bg-purple-50 text-purple-600 p-2 rounded-lg"><Bell size={20} /></div>
                            <span className="font-semibold text-gray-800">Notification Preferences</span>
                        </div>
                        <ChevronRight size={18} className="text-gray-400" />
                    </button>
                    <button onClick={handleLogout} className="w-full flex items-center justify-between p-4 hover:bg-red-50 text-red-600 transition-colors">
                        <div className="flex items-center gap-3">
                            <div className="bg-red-50 p-2 rounded-lg"><LogOut size={20} /></div>
                            <span className="font-semibold">Log Out</span>
                        </div>
                    </button>
                </div>
            </div>
        </div>
    );
};
