import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Award,
  BarChart2,
  CheckCircle2,
  Gift,
  Lock,
  MessageSquare,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Scale,
  ShieldCheck,
  Sparkles,
  Ticket,
  Trash2,
  Wallet,
} from 'lucide-react';
import { getActiveCurrencySymbol } from '../../utils/format';
import { toast } from '../../utils/feedback';
import { Permission, UserRole } from '@restaurant/types';
import { api } from '../../utils/api';
import { useAuth } from '../../context/AuthContext';
import { resolveEffectivePermissions } from '../../config/navigation';
import { useGlobalSettingsStore } from '../../store/globalSettingsStore';
import { useLoyaltyClub } from './LoyaltyClubContext';

interface TierRow {
  name: 'BRONZE' | 'SILVER' | 'GOLD' | 'PLATINUM' | string;
  minSpend: number;
  maxSpend: number;
  multiplier: number;
  discountPercent: number;
}

interface UnifiedSetupTabProps {
  onDirtyChange?: (dirty: boolean) => void;
}

function StatusPill({
  enabled,
  blocked,
  labelOverride,
}: {
  enabled: boolean;
  blocked?: boolean;
  labelOverride?: string;
}) {
  if (blocked) {
    return (
      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-amber-100 text-amber-800 border border-amber-200">
        <AlertTriangle size={11} /> {labelOverride || 'Blocked by Readiness'}
      </span>
    );
  }
  if (enabled) {
    return (
      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-200">
        <CheckCircle2 size={11} /> {labelOverride || 'Active'}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-gray-100 text-gray-600 border border-gray-200">
      {labelOverride || 'Off'}
    </span>
  );
}

export const UnifiedSetupTab: React.FC<UnifiedSetupTabProps> = ({ onDirtyChange }) => {
  const { user } = useAuth();
  const effectivePerms = useMemo(() => resolveEffectivePermissions(user), [user]);
  const isOwner = user?.role === UserRole.SUPER_OWNER || user?.role === UserRole.OWNER;

  const hasAnyPerm = useCallback(
    (perms: Permission[]) => isOwner || perms.some((p) => effectivePerms.includes(p)),
    [isOwner, effectivePerms]
  );

  const canEditLoyaltyCore = hasAnyPerm([Permission.SETTINGS_MANAGE]);
  const canEditWalletSettings = hasAnyPerm([Permission.WALLET_MANAGE, Permission.SETTINGS_MANAGE]);
  const canEditMessagingSettings = hasAnyPerm([Permission.MARKETING_MANAGE, Permission.SETTINGS_MANAGE]);
  const canEditComplianceSettings = hasAnyPerm([Permission.SETTINGS_MANAGE]);
  const canEditAny =
    canEditLoyaltyCore ||
    canEditWalletSettings ||
    canEditMessagingSettings ||
    canEditComplianceSettings;

  const canReadLoyalty = hasAnyPerm([
    Permission.SETTINGS_MANAGE,
    Permission.LOYALTY_MANAGE,
    Permission.CUSTOMER_VIEW,
    Permission.INVOICE_CREATE,
  ]);
  const canReadWallet = hasAnyPerm([
    Permission.WALLET_MANAGE,
    Permission.WALLET_TOPUP,
    Permission.SETTINGS_MANAGE,
  ]);
  const canReadMessaging = hasAnyPerm([Permission.MARKETING_MANAGE, Permission.SETTINGS_MANAGE]);

  const { allowedBranches, navigateToSection, refreshClubContext } = useLoyaltyClub();
  const setGlobalProgramName = useGlobalSettingsStore((s) => s.setProgramName);

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const [loyalty, setLoyalty] = useState<any | null>(null);
  const [wallet, setWallet] = useState<any | null>(null);
  const [messaging, setMessaging] = useState<any | null>(null);
  const [killSwitchEnabled, setKillSwitchEnabled] = useState<boolean>(true);
  const [readinessChecks, setReadinessChecks] = useState<any[]>([]);

  const [gstAllocation, setGstAllocation] = useState<boolean>(false);
  const [complianceLoaded, setComplianceLoaded] = useState<boolean>(false);

  // Explicit acknowledgements
  const [legacyAckConfirmed, setLegacyAckConfirmed] = useState<boolean>(false);
  const [aiConsentAckChecked, setAiConsentAckChecked] = useState<boolean>(false);
  const [aiInitiallyAcked, setAiInitiallyAcked] = useState<boolean>(false);

  // Snapshot string for dirty detection
  const initialSnapshotRef = useRef<string>('');

  const buildSnapshot = useCallback(
    (l: any, w: any, m: any, gst: boolean, legAck: boolean, aiAck: boolean) =>
      JSON.stringify({ l, w, m, gst, legAck, aiAck }),
    []
  );

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [lRes, wRes, mRes, rRes, opsRes] = await Promise.all([
        canReadLoyalty ? api.get('/loyalty/settings').catch(() => null) : Promise.resolve(null),
        canReadWallet ? api.get('/wallet/settings').catch(() => null) : Promise.resolve(null),
        canReadMessaging ? api.get('/messaging/settings').catch(() => null) : Promise.resolve(null),
        hasAnyPerm([Permission.SETTINGS_MANAGE])
          ? api.get('/restaurant/info').catch(() => null)
          : Promise.resolve(null),
        hasAnyPerm([Permission.SETTINGS_MANAGE])
          ? api.get('/ops/readiness').catch(() => null)
          : Promise.resolve(null),
      ]);

      const lData = lRes?.data?.settings || lRes?.data || null;
      const wData = wRes?.data?.settings || wRes?.data || null;
      const mData = mRes?.data?.settings || mRes?.data || null;

      const normalizedLoyalty = lData
        ? {
            isEnabled: Boolean(lData.isEnabled),
            programName: lData.programName ?? 'Loyalty Club',
            tierMode: lData.tierMode || 'LIFETIME',
            tierWindowMonths: Number(lData.tierWindowMonths ?? 12),
            tierGraceDays: Number(lData.tierGraceDays ?? 30),
            tierQualifiesOn: lData.tierQualifiesOn || 'GRAND_TOTAL',
            earnOn: lData.earnOn || 'SUBTOTAL_AFTER_DISCOUNT',
            earnExcludesTax: Boolean(lData.earnExcludesTax),
            earnExcludesRedeemedAmount: lData.earnExcludesRedeemedAmount !== false,
            pointsPerRupee: Number(lData.pointsPerRupee ?? 0.1),
            pointsPerRupeeRedemption: Number(lData.pointsPerRupeeRedemption ?? 10),
            minimumRedemptionPoints: Number(lData.minimumRedemptionPoints ?? 50),
            maxRedemptionPercent: Number(lData.maxRedemptionPercent ?? 50),
            expiryMonths: Number(lData.expiryMonths ?? 12),
            maxMultiplier: Number(lData.maxMultiplier ?? 3),
            tierDiscountStacksWithPoints: Boolean(lData.tierDiscountStacksWithPoints),
            maxManualAdjustmentPoints: Number(lData.maxManualAdjustmentPoints ?? 5000),
            maxPointsRedeemedPerCustomerPerDay:
              lData.maxPointsRedeemedPerCustomerPerDay ?? null,
            redemptionOtpThresholdPoints: lData.redemptionOtpThresholdPoints ?? null,
            firstVisitBonusPoints: Number(lData.firstVisitBonusPoints ?? 0),
            referralBonusPoints: Number(lData.referralBonusPoints ?? 0),
            refereeBonusPoints: Number(lData.refereeBonusPoints ?? 0),
            birthdayMultiplier: Number(lData.birthdayMultiplier ?? 1),
            tiers: Array.isArray(lData.tiers) ? lData.tiers : [],
            couponsEnabled: Boolean(lData.couponsEnabled),
            reuseCodeAfterCancel: Boolean(lData.reuseCodeAfterCancel),
            rewardsEnabled: Boolean(lData.rewardsEnabled),
            stampsEnabled: Boolean(lData.stampsEnabled),
            milestonesEnabled: Boolean(lData.milestonesEnabled),
            refundPointsOnVoucherExpiry: Boolean(lData.refundPointsOnVoucherExpiry),
            voucherExtensionDaysOnOrderCancel: Number(
              lData.voucherExtensionDaysOnOrderCancel ?? 7
            ),
            maxActiveVouchersPerCustomer: Number(lData.maxActiveVouchersPerCustomer ?? 10),
            maxManualVouchersPerDay: Number(lData.maxManualVouchersPerDay ?? 50),
            insightsEnabled: Boolean(lData.insightsEnabled),
            offerBudgetPerCustomerQuarterINR: Number(
              lData.offerBudgetPerCustomerQuarterINR ?? 500
            ),
            maxOffersPerCustomerPerMonth: Number(lData.maxOffersPerCustomerPerMonth ?? 4),
            aiInsightsEnabled: Boolean(lData.aiInsightsEnabled),
            aiDailyLimit: Number(lData.aiDailyLimit ?? 5),
            smsLanguage: (lData.smsLanguage as 'EN' | 'HI') || 'EN',
          }
        : null;

      const normalizedWallet = wData
        ? {
            walletEnabled: Boolean(wData.walletEnabled),
            giftCardsEnabled: Boolean(wData.giftCardsEnabled),
            minTopupINR: Number(wData.minTopupINR ?? 100),
            maxTopupPerTransactionINR: Number(wData.maxTopupPerTransactionINR ?? 25000),
            maxTopupPerDayINR: Number(wData.maxTopupPerDayINR ?? 50000),
            maxWalletBalanceINR: Number(wData.maxWalletBalanceINR ?? 100000),
            allowCustomTopupAmount: wData.allowCustomTopupAmount !== false,
            customTopupGetsBonus: Boolean(wData.customTopupGetsBonus),
            walletSpendOtpThresholdINR: wData.walletSpendOtpThresholdINR ?? null,
            bonusExpiryDefaultDays: wData.bonusExpiryDefaultDays ?? null,
            walletBranchRestriction: Boolean(wData.walletBranchRestriction),
            walletBranchIds: Array.isArray(wData.walletBranchIds)
              ? wData.walletBranchIds.map(String)
              : [],
            refundApprovalThresholdINR: Number(wData.refundApprovalThresholdINR ?? 1000),
            adjustmentApprovalThresholdINR: Number(wData.adjustmentApprovalThresholdINR ?? 500),
            maxManualAdjustmentINR: Number(wData.maxManualAdjustmentINR ?? 5000),
            maxCounterTopupPerDayINR: Number(wData.maxCounterTopupPerDayINR ?? 100000),
            giftCardValidityMonths: Number(wData.giftCardValidityMonths ?? 12),
            giftCardMinINR: Number(wData.giftCardMinINR ?? 100),
            giftCardMaxINR: Number(wData.giftCardMaxINR ?? 25000),
            earnPointsOnWalletSpend: Boolean(wData.earnPointsOnWalletSpend),
            earnPointsOnTopup: Boolean(wData.earnPointsOnTopup),
            earnPointsOnGiftCardPurchase: Boolean(wData.earnPointsOnGiftCardPurchase),
            walletTermsText: wData.walletTermsText || '',
          }
        : null;

      const normalizedMessaging = mData
        ? {
            messagingEnabled: Boolean(mData.messagingEnabled),
            messagingPaused: Boolean(mData.messagingPaused),
            defaultLanguage: (mData.defaultLanguage as 'en' | 'hi') || 'en',
            quietHours: {
              start: mData.quietHours?.start || '22:00',
              end: mData.quietHours?.end || '09:00',
            },
            frequencyCap: {
              maxMarketingPerWeek: Number(mData.frequencyCap?.maxMarketingPerWeek ?? 2),
              maxPromotionalAndUpdatesPerDay: Number(
                mData.frequencyCap?.maxPromotionalAndUpdatesPerDay ?? 2
              ),
              minGapHours: Number(mData.frequencyCap?.minGapHours ?? 12),
            },
            dailySendCapPerRestaurant: Number(mData.dailySendCapPerRestaurant ?? 1000),
            monthlyBudgetINR: mData.monthlyBudgetINR ?? null,
            autoPauseOnBudget: mData.autoPauseOnBudget !== false,
            legacyOptInTreatment: mData.legacyOptInTreatment || 'EXPLICIT_ONLY',
          }
        : null;

      const gstVal = Boolean(rRes?.data?.gstLineLevelDiscountAllocation);
      const legAck = Boolean(mData?.legacyOptInAck?.confirmed);
      const aiAck = Boolean(lData?.aiConsentAcknowledged?.acknowledged);

      setLoyalty(normalizedLoyalty);
      setWallet(normalizedWallet);
      setMessaging(normalizedMessaging);
      setKillSwitchEnabled(Boolean(mRes?.data?.killSwitchEnabled ?? true));
      setGstAllocation(gstVal);
      setComplianceLoaded(Boolean(rRes?.data));
      setLegacyAckConfirmed(legAck);
      setAiConsentAckChecked(aiAck);
      setAiInitiallyAcked(aiAck);
      setReadinessChecks(Array.isArray(opsRes?.data?.checks) ? opsRes.data.checks : []);

      initialSnapshotRef.current = buildSnapshot(
        normalizedLoyalty,
        normalizedWallet,
        normalizedMessaging,
        gstVal,
        legAck,
        aiAck
      );
      onDirtyChange?.(false);
    } catch {
      toast.error('Failed to load settings');
    } finally {
      setLoading(false);
    }
  }, [canReadLoyalty, canReadWallet, canReadMessaging, hasAnyPerm, buildSnapshot, onDirtyChange]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const isDirty = useMemo(() => {
    if (!initialSnapshotRef.current || !canEditAny) return false;
    return (
      buildSnapshot(
        loyalty,
        wallet,
        messaging,
        gstAllocation,
        legacyAckConfirmed,
        aiConsentAckChecked
      ) !== initialSnapshotRef.current
    );
  }, [
    loyalty,
    wallet,
    messaging,
    gstAllocation,
    legacyAckConfirmed,
    aiConsentAckChecked,
    canEditAny,
    buildSnapshot,
  ]);

  useEffect(() => {
    onDirtyChange?.(isDirty);
  }, [isDirty, onDirtyChange]);

  useEffect(() => {
    const handler = (e: BeforeUnloadEvent) => {
      if (isDirty) {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [isDirty]);

  const readinessMap = useMemo(() => {
    const map: Record<string, any> = {};
    for (const c of readinessChecks) {
      map[c.key] = c;
    }
    return map;
  }, [readinessChecks]);

  const walletReadinessBlocked =
    readinessMap.wallet_giftcard_secrets?.status === 'fail' ||
    readinessMap.transactions_supported?.status === 'fail';
  const messagingReadinessBlocked =
    !killSwitchEnabled ||
    readinessMap.loomiflow?.status === 'fail' ||
    readinessMap.journey_templates?.status === 'fail';

  const handleLanguageChange = (lang: 'en' | 'hi') => {
    if (messaging && canEditMessagingSettings) {
      setMessaging((m: any) => ({ ...m, defaultLanguage: lang }));
    }
    if (loyalty && canEditLoyaltyCore) {
      setLoyalty((l: any) => ({ ...l, smsLanguage: lang.toUpperCase() as 'EN' | 'HI' }));
    }
  };

  const updateTierRow = (idx: number, patch: Partial<TierRow>) => {
    setLoyalty((prev: any) => {
      if (!prev) return prev;
      const nextTiers = [...(prev.tiers || [])];
      nextTiers[idx] = { ...nextTiers[idx], ...patch };
      return { ...prev, tiers: nextTiers };
    });
  };

  const addTierRow = () => {
    setLoyalty((prev: any) => {
      if (!prev) return prev;
      const current: TierRow[] = prev.tiers || [];
      const usedNames = new Set(current.map((t) => t.name));
      const nextName =
        (['BRONZE', 'SILVER', 'GOLD', 'PLATINUM'] as const).find((n) => !usedNames.has(n)) ||
        'GOLD';
      const lastSpend = current.length > 0 ? Number(current[current.length - 1].minSpend || 0) : 0;
      return {
        ...prev,
        tiers: [
          ...current.map((t, i) =>
            i === current.length - 1 && t.maxSpend === -1
              ? { ...t, maxSpend: t.minSpend + 4999 }
              : t
          ),
          {
            name: nextName,
            minSpend: current.length === 0 ? 0 : lastSpend + 5000,
            maxSpend: -1,
            multiplier: 1.25,
            discountPercent: 5,
          },
        ],
      };
    });
  };

  const removeTierRow = (idx: number) => {
    setLoyalty((prev: any) => {
      if (!prev || (prev.tiers || []).length <= 1) return prev;
      return {
        ...prev,
        tiers: prev.tiers.filter((_: any, i: number) => i !== idx),
      };
    });
  };

  const toggleWalletBranchId = (bid: string) => {
    setWallet((prev: any) => {
      if (!prev) return prev;
      const current: string[] = prev.walletBranchIds || [];
      const next = current.includes(bid)
        ? current.filter((x) => x !== bid)
        : [...current, bid];
      return { ...prev, walletBranchIds: next };
    });
  };

  const handleSaveAll = async () => {
    if (!canEditAny) return;

    if (loyalty && canEditLoyaltyCore) {
      const cleanName = String(loyalty.programName || '').trim() || 'Loyalty Club';
      if (cleanName.length > 40) {
        toast.error('Program name must be 40 characters or fewer.');
        return;
      }
      if (loyalty.aiInsightsEnabled && !aiConsentAckChecked) {
        toast.error('Please acknowledge the AI aggregate-only data disclosure before enabling AI Insights.');
        return;
      }
    }

    if (
      messaging &&
      canEditMessagingSettings &&
      messaging.legacyOptInTreatment === 'TREAT_AS_CONSENT' &&
      !legacyAckConfirmed
    ) {
      toast.error(
        'Please confirm legal counsel acknowledgement for treating legacy pre-DPDP opt-ins as consent.'
      );
      return;
    }

    setSaving(true);
    try {
      // If turning on AI Insights and backend has not yet recorded ack, acknowledge first
      if (loyalty && canEditLoyaltyCore && loyalty.aiInsightsEnabled && !aiInitiallyAcked && aiConsentAckChecked) {
        await api.post('/insights/ai/acknowledge', { enable: true });
        setAiInitiallyAcked(true);
      }

      const reqs: Promise<any>[] = [];

      if (loyalty && canEditLoyaltyCore) {
        const cleanName = String(loyalty.programName || '').trim() || 'Loyalty Club';
        reqs.push(
          api.put('/loyalty/settings', {
            ...loyalty,
            programName: cleanName,
            maxPointsRedeemedPerCustomerPerDay:
              loyalty.maxPointsRedeemedPerCustomerPerDay === '' ||
              loyalty.maxPointsRedeemedPerCustomerPerDay === null
                ? null
                : Number(loyalty.maxPointsRedeemedPerCustomerPerDay),
            redemptionOtpThresholdPoints:
              loyalty.redemptionOtpThresholdPoints === '' ||
              loyalty.redemptionOtpThresholdPoints === null
                ? null
                : Number(loyalty.redemptionOtpThresholdPoints),
          })
        );
      }

      if (wallet && canEditWalletSettings) {
        reqs.push(
          api.put('/wallet/settings', {
            ...wallet,
            walletSpendOtpThresholdINR:
              wallet.walletSpendOtpThresholdINR === '' || wallet.walletSpendOtpThresholdINR === null
                ? null
                : Number(wallet.walletSpendOtpThresholdINR),
            bonusExpiryDefaultDays:
              wallet.bonusExpiryDefaultDays === '' || wallet.bonusExpiryDefaultDays === null
                ? null
                : Number(wallet.bonusExpiryDefaultDays),
          })
        );
      }

      if (messaging && canEditMessagingSettings) {
        reqs.push(
          api.put('/messaging/settings', {
            ...messaging,
            monthlyBudgetINR:
              messaging.monthlyBudgetINR === '' || messaging.monthlyBudgetINR === null
                ? null
                : Number(messaging.monthlyBudgetINR),
            ...(messaging.legacyOptInTreatment === 'TREAT_AS_CONSENT'
              ? { legacyOptInAckConfirmed: Boolean(legacyAckConfirmed) }
              : {}),
          })
        );
      }

      if (complianceLoaded && canEditComplianceSettings) {
        reqs.push(
          api.patch('/restaurant/info', {
            gstLineLevelDiscountAllocation: Boolean(gstAllocation),
          })
        );
      }

      await Promise.all(reqs);

      if (loyalty && canEditLoyaltyCore) {
        const cleanName = String(loyalty.programName || '').trim() || 'Loyalty Club';
        setGlobalProgramName(cleanName);
      }

      toast.success('All setup changes saved');
      await loadAll();
      await refreshClubContext();
    } catch (err: any) {
      toast.error(err?.response?.data?.error || 'Failed to save one or more settings');
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="py-12 text-center text-sm text-gray-500">
        Loading unified club settings...
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Top Action Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-gray-100 pb-4">
        <div>
          <h2 className="text-lg font-black text-gray-900 flex items-center gap-2">
            <ShieldCheck className="text-maroon" size={20} />
            Club Switchboard &amp; Unified Settings
          </h2>
          <p className="text-xs text-gray-500 mt-0.5">
            Single source of truth for points, tiers, rewards, coupons, wallet, gift cards, messaging, insights, and compliance.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {isDirty && (
            <span className="px-2.5 py-1 rounded-full bg-amber-100 text-amber-800 text-[11px] font-bold">
              Unsaved changes
            </span>
          )}
          {!canEditAny && (
            <span className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-gray-100 text-gray-700 text-xs font-bold">
              <Lock size={12} /> Read-only view (admin settings permission required)
            </span>
          )}
          <button
            type="button"
            onClick={loadAll}
            disabled={saving}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-gray-200 bg-white text-xs font-bold text-gray-700 hover:bg-gray-50"
          >
            <RotateCcw size={13} /> {isDirty ? 'Discard' : 'Reload'}
          </button>
          {canEditAny && (
            <button
              type="button"
              onClick={handleSaveAll}
              disabled={saving || !isDirty}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-maroon text-white text-xs font-bold hover:bg-maroon/90 disabled:opacity-50"
            >
              <Save size={14} /> {saving ? 'Saving...' : 'Save All Changes'}
            </button>
          )}
        </div>
      </div>

      {/* Identity & Language */}
      {loyalty && (
        <section className="rounded-2xl border border-gray-200 p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-black text-gray-900">1. Identity &amp; Language</h3>
              <p className="text-xs text-gray-500">
                Display name reflects immediately across the header, sidebar, POS, and Customer App.
              </p>
            </div>
            {!canEditLoyaltyCore && (
              <span className="text-[11px] font-bold text-gray-500 inline-flex items-center gap-1">
                <Lock size={11} /> Owner / Settings role only
              </span>
            )}
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-bold text-gray-700 mb-1">
                Program Display Name (max 40 chars)
              </label>
              <input
                type="text"
                maxLength={40}
                disabled={!canEditLoyaltyCore}
                value={loyalty.programName}
                onChange={(e) => setLoyalty({ ...loyalty, programName: e.target.value })}
                className="w-full border border-gray-200 rounded-xl px-3 py-2 text-sm font-medium disabled:bg-gray-50"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-gray-700 mb-1">
                Default Member Communication Language
              </label>
              <select
                disabled={!canEditMessagingSettings && !canEditLoyaltyCore}
                value={messaging?.defaultLanguage || (loyalty.smsLanguage === 'HI' ? 'hi' : 'en')}
                onChange={(e) => handleLanguageChange(e.target.value as 'en' | 'hi')}
                className="w-full border border-gray-200 rounded-xl px-3 py-2 text-sm font-medium disabled:bg-gray-50"
              >
                <option value="en">English (en)</option>
                <option value="hi">Hindi / हिन्दी (hi)</option>
              </select>
            </div>
          </div>
        </section>
      )}

      {/* 2. Loyalty Points & Tiers */}
      {loyalty && (
        <section className="rounded-2xl border border-gray-200 p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <Award size={18} className="text-amber-600" />
              <div>
                <h3 className="text-sm font-black text-gray-900">2. Loyalty Points &amp; Tiers</h3>
                <p className="text-xs text-gray-500">
                  Earn rates, redemption guardrails, OTP verification threshold &amp; tier progression.
                </p>
              </div>
            </div>
            <div className="flex items-center gap-3">
              <StatusPill enabled={Boolean(loyalty.isEnabled)} />
              {canEditLoyaltyCore && (
                <label className="inline-flex items-center gap-2 text-xs font-bold text-gray-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean(loyalty.isEnabled)}
                    onChange={(e) => setLoyalty({ ...loyalty, isEnabled: e.target.checked })}
                  />
                  Enable Loyalty Points
                </label>
              )}
            </div>
          </div>

          <fieldset disabled={!canEditLoyaltyCore} className="space-y-4 disabled:opacity-75">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div>
                <label className="block text-[11px] font-bold text-gray-600 mb-1">Tier Mode</label>
                <select
                  value={loyalty.tierMode}
                  onChange={(e) => setLoyalty({ ...loyalty, tierMode: e.target.value })}
                  className="w-full border border-gray-200 rounded-xl px-3 py-2 text-xs font-bold"
                >
                  <option value="LIFETIME">LIFETIME</option>
                  <option value="ROLLING">ROLLING</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-bold text-gray-600 mb-1">Rolling Window (Months)</label>
                <input
                  type="number"
                  min={1}
                  max={60}
                  value={loyalty.tierWindowMonths}
                  onChange={(e) => setLoyalty({ ...loyalty, tierWindowMonths: Number(e.target.value) })}
                  className="w-full border border-gray-200 rounded-xl px-3 py-2 text-xs font-bold"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-gray-600 mb-1">Tier Grace (Days)</label>
                <input
                  type="number"
                  min={0}
                  max={180}
                  value={loyalty.tierGraceDays}
                  onChange={(e) => setLoyalty({ ...loyalty, tierGraceDays: Number(e.target.value) })}
                  className="w-full border border-gray-200 rounded-xl px-3 py-2 text-xs font-bold"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-gray-600 mb-1">Earn Base</label>
                <select
                  value={loyalty.earnOn}
                  onChange={(e) => setLoyalty({ ...loyalty, earnOn: e.target.value })}
                  className="w-full border border-gray-200 rounded-xl px-3 py-2 text-xs font-bold"
                >
                  <option value="GRAND_TOTAL">GRAND_TOTAL</option>
                  <option value="SUBTOTAL_AFTER_DISCOUNT">SUBTOTAL_AFTER_DISCOUNT</option>
                  <option value="SUBTOTAL_BEFORE_DISCOUNT">SUBTOTAL_BEFORE_DISCOUNT</option>
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-gray-600 mb-1">Points Earned per {getActiveCurrencySymbol()}1</label>
                <input
                  type="number"
                  step="0.01"
                  min="0.01"
                  value={loyalty.pointsPerRupee}
                  onChange={(e) => setLoyalty({ ...loyalty, pointsPerRupee: Number(e.target.value) })}
                  className="w-full border border-gray-200 rounded-xl px-3 py-2 text-xs font-bold"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-gray-600 mb-1">Points Equal to {getActiveCurrencySymbol()}1 Redeem</label>
                <input
                  type="number"
                  min="1"
                  value={loyalty.pointsPerRupeeRedemption}
                  onChange={(e) =>
                    setLoyalty({ ...loyalty, pointsPerRupeeRedemption: Number(e.target.value) })
                  }
                  className="w-full border border-gray-200 rounded-xl px-3 py-2 text-xs font-bold"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-gray-600 mb-1">Min Redeem Points</label>
                <input
                  type="number"
                  min="0"
                  value={loyalty.minimumRedemptionPoints}
                  onChange={(e) =>
                    setLoyalty({ ...loyalty, minimumRedemptionPoints: Number(e.target.value) })
                  }
                  className="w-full border border-gray-200 rounded-xl px-3 py-2 text-xs font-bold"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-gray-600 mb-1">Max Bill % Payable via Points</label>
                <input
                  type="number"
                  min="0"
                  max="100"
                  value={loyalty.maxRedemptionPercent}
                  onChange={(e) =>
                    setLoyalty({ ...loyalty, maxRedemptionPercent: Number(e.target.value) })
                  }
                  className="w-full border border-gray-200 rounded-xl px-3 py-2 text-xs font-bold"
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold text-gray-600 mb-1">Max Multiplier Cap</label>
                <input
                  type="number"
                  step="0.1"
                  min="1"
                  value={loyalty.maxMultiplier}
                  onChange={(e) => setLoyalty({ ...loyalty, maxMultiplier: Number(e.target.value) })}
                  className="w-full border border-gray-200 rounded-xl px-3 py-2 text-xs font-bold"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-gray-600 mb-1">OTP Threshold (Points, optional)</label>
                <input
                  type="number"
                  min="1"
                  placeholder="Off"
                  value={loyalty.redemptionOtpThresholdPoints ?? ''}
                  onChange={(e) =>
                    setLoyalty({
                      ...loyalty,
                      redemptionOtpThresholdPoints:
                        e.target.value === '' ? null : Number(e.target.value),
                    })
                  }
                  className="w-full border border-gray-200 rounded-xl px-3 py-2 text-xs font-bold"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-gray-600 mb-1">Max Points/Customer/Day</label>
                <input
                  type="number"
                  min="1"
                  placeholder="No cap"
                  value={loyalty.maxPointsRedeemedPerCustomerPerDay ?? ''}
                  onChange={(e) =>
                    setLoyalty({
                      ...loyalty,
                      maxPointsRedeemedPerCustomerPerDay:
                        e.target.value === '' ? null : Number(e.target.value),
                    })
                  }
                  className="w-full border border-gray-200 rounded-xl px-3 py-2 text-xs font-bold"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-gray-600 mb-1">Points Expiry (Months, 0=never)</label>
                <input
                  type="number"
                  min="0"
                  value={loyalty.expiryMonths}
                  onChange={(e) => setLoyalty({ ...loyalty, expiryMonths: Number(e.target.value) })}
                  className="w-full border border-gray-200 rounded-xl px-3 py-2 text-xs font-bold"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs font-semibold text-gray-700">
              <label className="flex items-center gap-2 bg-gray-50 px-3 py-2 rounded-xl border border-gray-200">
                <input
                  type="checkbox"
                  checked={Boolean(loyalty.earnExcludesTax)}
                  onChange={(e) => setLoyalty({ ...loyalty, earnExcludesTax: e.target.checked })}
                />
                Exclude GST/Tax from earn base
              </label>
              <label className="flex items-center gap-2 bg-gray-50 px-3 py-2 rounded-xl border border-gray-200">
                <input
                  type="checkbox"
                  checked={Boolean(loyalty.earnExcludesRedeemedAmount)}
                  onChange={(e) =>
                    setLoyalty({ ...loyalty, earnExcludesRedeemedAmount: e.target.checked })
                  }
                />
                Exclude points-redeemed amount
              </label>
              <label className="flex items-center gap-2 bg-gray-50 px-3 py-2 rounded-xl border border-gray-200">
                <input
                  type="checkbox"
                  checked={Boolean(loyalty.tierDiscountStacksWithPoints)}
                  onChange={(e) =>
                    setLoyalty({ ...loyalty, tierDiscountStacksWithPoints: e.target.checked })
                  }
                />
                Allow tier discount + points stacking
              </label>
            </div>

            {/* Tiers Table */}
            <div className="border border-gray-200 rounded-xl overflow-hidden">
              <div className="px-3 py-2 bg-gray-50 flex items-center justify-between border-b border-gray-200">
                <span className="text-xs font-black text-gray-800">Loyalty Tiers</span>
                {canEditLoyaltyCore && (loyalty.tiers?.length || 0) < 4 && (
                  <button
                    type="button"
                    onClick={addTierRow}
                    className="inline-flex items-center gap-1 text-[11px] font-bold text-maroon hover:underline"
                  >
                    <Plus size={12} /> Add Tier
                  </button>
                )}
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="bg-gray-50/70 text-gray-500 text-left">
                      <th className="py-2 px-3">Tier</th>
                      <th className="py-2 px-3">Min Spend ({getActiveCurrencySymbol()})</th>
                      <th className="py-2 px-3">Max Spend ({getActiveCurrencySymbol()}, -1=∞)</th>
                      <th className="py-2 px-3">Multiplier</th>
                      <th className="py-2 px-3">Auto Discount (%)</th>
                      <th className="py-2 px-3 w-10"></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {(loyalty.tiers || []).map((t: TierRow, idx: number) => (
                      <tr key={idx}>
                        <td className="py-1.5 px-3">
                          <select
                            value={t.name}
                            onChange={(e) => updateTierRow(idx, { name: e.target.value })}
                            className="border border-gray-200 rounded-lg px-2 py-1 font-bold"
                          >
                            <option value="BRONZE">BRONZE</option>
                            <option value="SILVER">SILVER</option>
                            <option value="GOLD">GOLD</option>
                            <option value="PLATINUM">PLATINUM</option>
                          </select>
                        </td>
                        <td className="py-1.5 px-3">
                          <input
                            type="number"
                            value={t.minSpend}
                            onChange={(e) => updateTierRow(idx, { minSpend: Number(e.target.value) })}
                            className="w-24 border border-gray-200 rounded-lg px-2 py-1"
                          />
                        </td>
                        <td className="py-1.5 px-3">
                          <input
                            type="number"
                            value={t.maxSpend}
                            onChange={(e) => updateTierRow(idx, { maxSpend: Number(e.target.value) })}
                            className="w-24 border border-gray-200 rounded-lg px-2 py-1"
                          />
                        </td>
                        <td className="py-1.5 px-3">
                          <input
                            type="number"
                            step="0.05"
                            value={t.multiplier}
                            onChange={(e) => updateTierRow(idx, { multiplier: Number(e.target.value) })}
                            className="w-20 border border-gray-200 rounded-lg px-2 py-1"
                          />
                        </td>
                        <td className="py-1.5 px-3">
                          <input
                            type="number"
                            step="0.5"
                            min="0"
                            max="50"
                            value={t.discountPercent}
                            onChange={(e) =>
                              updateTierRow(idx, { discountPercent: Number(e.target.value) })
                            }
                            className="w-20 border border-gray-200 rounded-lg px-2 py-1"
                          />
                        </td>
                        <td className="py-1.5 px-3">
                          {canEditLoyaltyCore && (loyalty.tiers?.length || 0) > 1 && (
                            <button
                              type="button"
                              onClick={() => removeTierRow(idx)}
                              className="p-1 text-red-500 hover:bg-red-50 rounded"
                              aria-label="Remove tier"
                            >
                              <Trash2 size={13} />
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </fieldset>
        </section>
      )}

      {/* 3. Coupons & Promos */}
      {loyalty && (
        <section className="rounded-2xl border border-gray-200 p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <Ticket size={18} className="text-indigo-600" />
              <div>
                <h3 className="text-sm font-black text-gray-900">3. Coupons &amp; Promos</h3>
                <p className="text-xs text-gray-500">
                  Promo codes, unique coupon pools, auto-offers &amp; cancellation code reuse.
                </p>
              </div>
            </div>
            <div className="flex items-center gap-3">
              <StatusPill enabled={Boolean(loyalty.couponsEnabled)} />
              {canEditLoyaltyCore && (
                <label className="inline-flex items-center gap-2 text-xs font-bold text-gray-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean(loyalty.couponsEnabled)}
                    onChange={(e) => setLoyalty({ ...loyalty, couponsEnabled: e.target.checked })}
                  />
                  Enable Coupons
                </label>
              )}
            </div>
          </div>
          <label className="flex items-center gap-2 text-xs font-semibold text-gray-700 bg-gray-50 px-3 py-2 rounded-xl border border-gray-200">
            <input
              type="checkbox"
              disabled={!canEditLoyaltyCore}
              checked={Boolean(loyalty.reuseCodeAfterCancel)}
              onChange={(e) => setLoyalty({ ...loyalty, reuseCodeAfterCancel: e.target.checked })}
            />
            Allow coupon codes to be reused after invoice/order cancellation
          </label>
        </section>
      )}

      {/* 4. Rewards Catalogue, Stamp Cards & Milestones */}
      {loyalty && (
        <section className="rounded-2xl border border-gray-200 p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <Gift size={18} className="text-rose-600" />
              <div>
                <h3 className="text-sm font-black text-gray-900">
                  4. Rewards Catalogue, Stamp Cards &amp; Milestones
                </h3>
                <p className="text-xs text-gray-500">
                  Reward vouchers, punch-card programs, milestone triggers, and voucher safety limits.
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <StatusPill
                enabled={Boolean(loyalty.rewardsEnabled)}
                labelOverride={`Rewards: ${loyalty.rewardsEnabled ? 'Active' : 'Off'}`}
              />
              <StatusPill
                enabled={Boolean(loyalty.stampsEnabled)}
                labelOverride={`Stamps: ${loyalty.stampsEnabled ? 'Active' : 'Off'}`}
              />
              <StatusPill
                enabled={Boolean(loyalty.milestonesEnabled)}
                labelOverride={`Milestones: ${loyalty.milestonesEnabled ? 'Active' : 'Off'}`}
              />
            </div>
          </div>

          <fieldset disabled={!canEditLoyaltyCore} className="space-y-4 disabled:opacity-75">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs font-bold text-gray-800">
              <label className="flex items-center gap-2 bg-gray-50 px-3 py-2 rounded-xl border border-gray-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(loyalty.rewardsEnabled)}
                  onChange={(e) => setLoyalty({ ...loyalty, rewardsEnabled: e.target.checked })}
                />
                Enable Rewards Catalogue
              </label>
              <label className="flex items-center gap-2 bg-gray-50 px-3 py-2 rounded-xl border border-gray-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(loyalty.stampsEnabled)}
                  onChange={(e) => setLoyalty({ ...loyalty, stampsEnabled: e.target.checked })}
                />
                Enable Stamp Cards
              </label>
              <label className="flex items-center gap-2 bg-gray-50 px-3 py-2 rounded-xl border border-gray-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(loyalty.milestonesEnabled)}
                  onChange={(e) => setLoyalty({ ...loyalty, milestonesEnabled: e.target.checked })}
                />
                Enable Milestones
              </label>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <label className="flex items-center gap-2 text-xs font-semibold text-gray-700 bg-gray-50 px-3 py-2 rounded-xl border border-gray-200">
                <input
                  type="checkbox"
                  checked={Boolean(loyalty.refundPointsOnVoucherExpiry)}
                  onChange={(e) =>
                    setLoyalty({ ...loyalty, refundPointsOnVoucherExpiry: e.target.checked })
                  }
                />
                Refund points when voucher expires unused
              </label>
              <div>
                <label className="block text-[11px] font-bold text-gray-600 mb-1">
                  Cancel Extension (Days, 0-30)
                </label>
                <input
                  type="number"
                  min={0}
                  max={30}
                  value={loyalty.voucherExtensionDaysOnOrderCancel}
                  onChange={(e) =>
                    setLoyalty({
                      ...loyalty,
                      voucherExtensionDaysOnOrderCancel: Number(e.target.value),
                    })
                  }
                  className="w-full border border-gray-200 rounded-xl px-3 py-2 text-xs font-bold"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-gray-600 mb-1">
                  Max Active Vouchers / Customer
                </label>
                <input
                  type="number"
                  min={1}
                  max={50}
                  value={loyalty.maxActiveVouchersPerCustomer}
                  onChange={(e) =>
                    setLoyalty({
                      ...loyalty,
                      maxActiveVouchersPerCustomer: Number(e.target.value),
                    })
                  }
                  className="w-full border border-gray-200 rounded-xl px-3 py-2 text-xs font-bold"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-gray-600 mb-1">
                  Max Manual Gifted Vouchers / Day
                </label>
                <input
                  type="number"
                  min={1}
                  max={500}
                  value={loyalty.maxManualVouchersPerDay}
                  onChange={(e) =>
                    setLoyalty({
                      ...loyalty,
                      maxManualVouchersPerDay: Number(e.target.value),
                    })
                  }
                  className="w-full border border-gray-200 rounded-xl px-3 py-2 text-xs font-bold"
                />
              </div>
            </div>
          </fieldset>
        </section>
      )}

      {/* 5. Store Wallet & Gift Cards */}
      {wallet && (
        <section className="rounded-2xl border border-gray-200 p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <Wallet size={18} className="text-emerald-600" />
              <div>
                <h3 className="text-sm font-black text-gray-900">5. Store Wallet &amp; Gift Cards</h3>
                <p className="text-xs text-gray-500">
                  Prepaid balance caps, branch restrictions, maker-checker approvals &amp; gift card limits.
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <StatusPill
                enabled={Boolean(wallet.walletEnabled)}
                blocked={Boolean(wallet.walletEnabled && walletReadinessBlocked)}
                labelOverride={
                  walletReadinessBlocked && wallet.walletEnabled
                    ? 'Blocked by Readiness'
                    : `Wallet: ${wallet.walletEnabled ? 'Active' : 'Off'}`
                }
              />
              <StatusPill
                enabled={Boolean(wallet.giftCardsEnabled)}
                labelOverride={`Gift Cards: ${wallet.giftCardsEnabled ? 'Active' : 'Off'}`}
              />
            </div>
          </div>

          <div className="rounded-xl bg-amber-50 border border-amber-200 p-3 text-xs text-amber-900 flex items-start gap-2">
            <AlertTriangle size={16} className="text-amber-600 shrink-0 mt-0.5" />
            <div>
              <strong>CA &amp; Legal Sign-Off Notice:</strong> Before enabling Store Wallet or Gift Cards, confirm prepaid liability accounting, GST recognition timing, and single-merchant closed-loop PPI compliance with your Chartered Accountant &amp; legal counsel.
              {walletReadinessBlocked && (
                <button
                  type="button"
                  onClick={() => navigateToSection('ops')}
                  className="ml-2 font-bold underline text-maroon"
                >
                  Check Readiness in Ops →
                </button>
              )}
            </div>
          </div>

          <fieldset disabled={!canEditWalletSettings} className="space-y-4 disabled:opacity-75">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs font-bold text-gray-800">
              <label className="flex items-center gap-2 bg-gray-50 px-3 py-2 rounded-xl border border-gray-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(wallet.walletEnabled)}
                  onChange={(e) => setWallet({ ...wallet, walletEnabled: e.target.checked })}
                />
                Enable Store Wallet
              </label>
              <label className="flex items-center gap-2 bg-gray-50 px-3 py-2 rounded-xl border border-gray-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(wallet.giftCardsEnabled)}
                  onChange={(e) => setWallet({ ...wallet, giftCardsEnabled: e.target.checked })}
                />
                Enable Gift Cards
              </label>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div>
                <label className="block text-[11px] font-bold text-gray-600 mb-1">Min Top-up ({getActiveCurrencySymbol()})</label>
                <input
                  type="number"
                  min={1}
                  value={wallet.minTopupINR}
                  onChange={(e) => setWallet({ ...wallet, minTopupINR: Number(e.target.value) })}
                  className="w-full border border-gray-200 rounded-xl px-3 py-2 text-xs font-bold"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-gray-600 mb-1">Max Top-up / Txn ({getActiveCurrencySymbol()})</label>
                <input
                  type="number"
                  min={1}
                  value={wallet.maxTopupPerTransactionINR}
                  onChange={(e) =>
                    setWallet({ ...wallet, maxTopupPerTransactionINR: Number(e.target.value) })
                  }
                  className="w-full border border-gray-200 rounded-xl px-3 py-2 text-xs font-bold"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-gray-600 mb-1">Max Wallet Balance Cap ({getActiveCurrencySymbol()})</label>
                <input
                  type="number"
                  min={100}
                  value={wallet.maxWalletBalanceINR}
                  onChange={(e) =>
                    setWallet({ ...wallet, maxWalletBalanceINR: Number(e.target.value) })
                  }
                  className="w-full border border-gray-200 rounded-xl px-3 py-2 text-xs font-bold"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-gray-600 mb-1">Spend OTP Threshold ({getActiveCurrencySymbol()}, optional)</label>
                <input
                  type="number"
                  min={0}
                  placeholder="Off"
                  value={wallet.walletSpendOtpThresholdINR ?? ''}
                  onChange={(e) =>
                    setWallet({
                      ...wallet,
                      walletSpendOtpThresholdINR:
                        e.target.value === '' ? null : Number(e.target.value),
                    })
                  }
                  className="w-full border border-gray-200 rounded-xl px-3 py-2 text-xs font-bold"
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold text-gray-600 mb-1">Refund Approval Threshold ({getActiveCurrencySymbol()})</label>
                <input
                  type="number"
                  min={0}
                  value={wallet.refundApprovalThresholdINR}
                  onChange={(e) =>
                    setWallet({ ...wallet, refundApprovalThresholdINR: Number(e.target.value) })
                  }
                  className="w-full border border-gray-200 rounded-xl px-3 py-2 text-xs font-bold"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-gray-600 mb-1">Adjust Approval Threshold ({getActiveCurrencySymbol()})</label>
                <input
                  type="number"
                  min={0}
                  value={wallet.adjustmentApprovalThresholdINR}
                  onChange={(e) =>
                    setWallet({
                      ...wallet,
                      adjustmentApprovalThresholdINR: Number(e.target.value),
                    })
                  }
                  className="w-full border border-gray-200 rounded-xl px-3 py-2 text-xs font-bold"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-gray-600 mb-1">Gift Card Validity (Months, ≥12)</label>
                <input
                  type="number"
                  min={12}
                  max={120}
                  value={wallet.giftCardValidityMonths}
                  onChange={(e) =>
                    setWallet({ ...wallet, giftCardValidityMonths: Number(e.target.value) })
                  }
                  className="w-full border border-gray-200 rounded-xl px-3 py-2 text-xs font-bold"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-gray-600 mb-1">Gift Card Range (Min - Max {getActiveCurrencySymbol()})</label>
                <div className="flex gap-1.5">
                  <input
                    type="number"
                    min={1}
                    value={wallet.giftCardMinINR}
                    onChange={(e) => setWallet({ ...wallet, giftCardMinINR: Number(e.target.value) })}
                    className="w-1/2 border border-gray-200 rounded-xl px-2 py-2 text-xs font-bold"
                  />
                  <input
                    type="number"
                    min={1}
                    value={wallet.giftCardMaxINR}
                    onChange={(e) => setWallet({ ...wallet, giftCardMaxINR: Number(e.target.value) })}
                    className="w-1/2 border border-gray-200 rounded-xl px-2 py-2 text-xs font-bold"
                  />
                </div>
              </div>
            </div>

            {/* Branch Restriction */}
            <div className="space-y-2">
              <label className="inline-flex items-center gap-2 text-xs font-bold text-gray-800 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(wallet.walletBranchRestriction)}
                  onChange={(e) =>
                    setWallet({ ...wallet, walletBranchRestriction: e.target.checked })
                  }
                />
                Restrict wallet top-up/spend to specific branches
              </label>
              {wallet.walletBranchRestriction && allowedBranches.length > 0 && (
                <div className="flex flex-wrap gap-2 pl-5">
                  {allowedBranches.map((b) => (
                    <label
                      key={b._id}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-gray-200 bg-gray-50 text-xs font-semibold cursor-pointer"
                    >
                      <input
                        type="checkbox"
                        checked={(wallet.walletBranchIds || []).includes(b._id)}
                        onChange={() => toggleWalletBranchId(b._id)}
                      />
                      {b.name}
                    </label>
                  ))}
                </div>
              )}
            </div>

            <div>
              <label className="block text-[11px] font-bold text-gray-600 mb-1">
                Wallet &amp; Gift Card Terms Text
              </label>
              <textarea
                rows={2}
                maxLength={4000}
                value={wallet.walletTermsText || ''}
                onChange={(e) => setWallet({ ...wallet, walletTermsText: e.target.value })}
                placeholder="Closed-loop store credit terms shown to guests..."
                className="w-full border border-gray-200 rounded-xl px-3 py-2 text-xs"
              />
            </div>
          </fieldset>
        </section>
      )}

      {/* 6. Messaging & Automated Journeys */}
      {messaging && (
        <section className="rounded-2xl border border-gray-200 p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <MessageSquare size={18} className="text-sky-600" />
              <div>
                <h3 className="text-sm font-black text-gray-900">
                  6. Messaging &amp; Automated Journeys
                </h3>
                <p className="text-xs text-gray-500">
                  Quiet hours (IST), frequency caps, budget guardrails &amp; DPDP legacy opt-in policy.
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <StatusPill
                enabled={Boolean(messaging.messagingEnabled && !messaging.messagingPaused)}
                blocked={Boolean(messaging.messagingEnabled && messagingReadinessBlocked)}
                labelOverride={
                  !killSwitchEnabled
                    ? 'Blocked (JOURNEYS_ENABLED=false)'
                    : messaging.messagingPaused
                      ? 'Paused'
                      : messaging.messagingEnabled
                        ? messagingReadinessBlocked
                          ? 'Blocked by Readiness'
                          : 'Active'
                        : 'Off'
                }
              />
            </div>
          </div>

          <fieldset disabled={!canEditMessagingSettings} className="space-y-4 disabled:opacity-75">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs font-bold text-gray-800">
              <label className="flex items-center gap-2 bg-gray-50 px-3 py-2 rounded-xl border border-gray-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(messaging.messagingEnabled)}
                  onChange={(e) =>
                    setMessaging({ ...messaging, messagingEnabled: e.target.checked })
                  }
                />
                Enable WhatsApp / SMS Messaging
              </label>
              <label className="flex items-center gap-2 bg-amber-50/60 px-3 py-2 rounded-xl border border-amber-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(messaging.messagingPaused)}
                  onChange={(e) =>
                    setMessaging({ ...messaging, messagingPaused: e.target.checked })
                  }
                />
                Emergency Pause All Outbound Marketing
              </label>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div>
                <label className="block text-[11px] font-bold text-gray-600 mb-1">Quiet Start (IST HH:mm)</label>
                <input
                  type="text"
                  value={messaging.quietHours?.start || '22:00'}
                  onChange={(e) =>
                    setMessaging({
                      ...messaging,
                      quietHours: { ...messaging.quietHours, start: e.target.value },
                    })
                  }
                  className="w-full border border-gray-200 rounded-xl px-3 py-2 text-xs font-bold"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-gray-600 mb-1">Quiet End (IST HH:mm)</label>
                <input
                  type="text"
                  value={messaging.quietHours?.end || '09:00'}
                  onChange={(e) =>
                    setMessaging({
                      ...messaging,
                      quietHours: { ...messaging.quietHours, end: e.target.value },
                    })
                  }
                  className="w-full border border-gray-200 rounded-xl px-3 py-2 text-xs font-bold"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-gray-600 mb-1">Max Marketing / Week</label>
                <input
                  type="number"
                  min={0}
                  max={50}
                  value={messaging.frequencyCap?.maxMarketingPerWeek ?? 2}
                  onChange={(e) =>
                    setMessaging({
                      ...messaging,
                      frequencyCap: {
                        ...messaging.frequencyCap,
                        maxMarketingPerWeek: Number(e.target.value),
                      },
                    })
                  }
                  className="w-full border border-gray-200 rounded-xl px-3 py-2 text-xs font-bold"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-gray-600 mb-1">Daily Send Cap</label>
                <input
                  type="number"
                  min={1}
                  max={100000}
                  value={messaging.dailySendCapPerRestaurant}
                  onChange={(e) =>
                    setMessaging({
                      ...messaging,
                      dailySendCapPerRestaurant: Number(e.target.value),
                    })
                  }
                  className="w-full border border-gray-200 rounded-xl px-3 py-2 text-xs font-bold"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-gray-600 mb-1">Monthly Budget ({getActiveCurrencySymbol()}, optional)</label>
                <input
                  type="number"
                  min={0}
                  placeholder="Unlimited"
                  value={messaging.monthlyBudgetINR ?? ''}
                  onChange={(e) =>
                    setMessaging({
                      ...messaging,
                      monthlyBudgetINR: e.target.value === '' ? null : Number(e.target.value),
                    })
                  }
                  className="w-full border border-gray-200 rounded-xl px-3 py-2 text-xs font-bold"
                />
              </div>
              <label className="flex items-center gap-2 text-xs font-semibold text-gray-700 bg-gray-50 px-3 py-2 rounded-xl border border-gray-200 sm:col-span-2">
                <input
                  type="checkbox"
                  checked={Boolean(messaging.autoPauseOnBudget)}
                  onChange={(e) =>
                    setMessaging({ ...messaging, autoPauseOnBudget: e.target.checked })
                  }
                />
                Auto-pause outbound marketing when monthly budget is reached
              </label>
            </div>

            <div className="rounded-xl border border-gray-200 bg-gray-50/70 p-3 space-y-2">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-center">
                <div>
                  <label className="block text-[11px] font-bold text-gray-700 mb-1">
                    Legacy Pre-DPDP Opt-In Treatment
                  </label>
                  <select
                    value={messaging.legacyOptInTreatment}
                    onChange={(e) =>
                      setMessaging({ ...messaging, legacyOptInTreatment: e.target.value })
                    }
                    className="w-full border border-gray-200 rounded-xl px-3 py-2 text-xs font-bold bg-white"
                  >
                    <option value="EXPLICIT_ONLY">EXPLICIT_ONLY (Safest — explicit opt-in required)</option>
                    <option value="TREAT_AS_CONSENT">TREAT_AS_CONSENT (Legacy optedIn=true allowed)</option>
                  </select>
                </div>
                {messaging.legacyOptInTreatment === 'TREAT_AS_CONSENT' && (
                  <label className="flex items-start gap-2 text-xs font-semibold text-amber-900 bg-amber-50 border border-amber-200 p-2.5 rounded-xl cursor-pointer">
                    <input
                      type="checkbox"
                      checked={legacyAckConfirmed}
                      onChange={(e) => setLegacyAckConfirmed(e.target.checked)}
                      className="mt-0.5"
                    />
                    <span>
                      I acknowledge legal counsel sign-off to contact legacy pre-DPDP opted-in customers.
                    </span>
                  </label>
                )}
              </div>
            </div>
          </fieldset>
        </section>
      )}

      {/* 7. Insights, NBO & Optional AI */}
      {loyalty && (
        <section className="rounded-2xl border border-gray-200 p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <BarChart2 size={18} className="text-purple-600" />
              <div>
                <h3 className="text-sm font-black text-gray-900">
                  7. Insights, NBO &amp; Optional AI
                </h3>
                <p className="text-xs text-gray-500">
                  Next-Best-Offer budget caps &amp; privacy-first aggregate AI summaries.
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <StatusPill enabled={Boolean(loyalty.insightsEnabled)} labelOverride={`Insights: ${loyalty.insightsEnabled ? 'Active' : 'Off'}`} />
              <StatusPill enabled={Boolean(loyalty.aiInsightsEnabled)} labelOverride={`AI: ${loyalty.aiInsightsEnabled ? 'Active' : 'Off'}`} />
            </div>
          </div>

          <fieldset disabled={!canEditLoyaltyCore} className="space-y-4 disabled:opacity-75">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <label className="flex items-center gap-2 text-xs font-bold text-gray-800 bg-gray-50 px-3 py-2 rounded-xl border border-gray-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(loyalty.insightsEnabled)}
                  onChange={(e) => setLoyalty({ ...loyalty, insightsEnabled: e.target.checked })}
                />
                Enable Insights &amp; NBO
              </label>
              <div>
                <label className="block text-[11px] font-bold text-gray-600 mb-1">NBO Offer Budget / Quarter ({getActiveCurrencySymbol()})</label>
                <input
                  type="number"
                  min={0}
                  max={100000}
                  value={loyalty.offerBudgetPerCustomerQuarterINR}
                  onChange={(e) =>
                    setLoyalty({
                      ...loyalty,
                      offerBudgetPerCustomerQuarterINR: Number(e.target.value),
                    })
                  }
                  className="w-full border border-gray-200 rounded-xl px-3 py-2 text-xs font-bold"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-gray-600 mb-1">Max NBO Offers / Customer / Month</label>
                <input
                  type="number"
                  min={0}
                  max={50}
                  value={loyalty.maxOffersPerCustomerPerMonth}
                  onChange={(e) =>
                    setLoyalty({
                      ...loyalty,
                      maxOffersPerCustomerPerMonth: Number(e.target.value),
                    })
                  }
                  className="w-full border border-gray-200 rounded-xl px-3 py-2 text-xs font-bold"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-gray-600 mb-1">AI Daily Generations Limit</label>
                <input
                  type="number"
                  min={1}
                  max={100}
                  value={loyalty.aiDailyLimit}
                  onChange={(e) => setLoyalty({ ...loyalty, aiDailyLimit: Number(e.target.value) })}
                  className="w-full border border-gray-200 rounded-xl px-3 py-2 text-xs font-bold"
                />
              </div>
            </div>

            <div className="rounded-xl border border-purple-200 bg-purple-50/50 p-3 space-y-2">
              <label className="flex items-center gap-2 text-xs font-bold text-gray-900 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(loyalty.aiInsightsEnabled)}
                  onChange={(e) => setLoyalty({ ...loyalty, aiInsightsEnabled: e.target.checked })}
                />
                <Sparkles size={14} className="text-purple-600" />
                Enable Optional AI Executive Summaries &amp; Template Copy Assistant
              </label>
              <label className="flex items-start gap-2 text-xs text-purple-900 cursor-pointer pl-5">
                <input
                  type="checkbox"
                  checked={aiConsentAckChecked}
                  onChange={(e) => setAiConsentAckChecked(e.target.checked)}
                  className="mt-0.5"
                />
                <span>
                  I understand only aggregate cohort statistics (never raw customer names, phones, or PII) are sent when generating optional AI summaries.
                </span>
              </label>
            </div>
          </fieldset>
        </section>
      )}

      {/* 8. Tax & Compliance */}
      <section className="rounded-2xl border border-gray-200 p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Scale size={18} className="text-gray-700" />
            <div>
              <h3 className="text-sm font-black text-gray-900">8. Tax &amp; Compliance (GST Allocation)</h3>
              <p className="text-xs text-gray-500">
                Affects how coupons, reward vouchers, and points discounts allocate across multi-slab GST invoices.
              </p>
            </div>
          </div>
          <StatusPill
            enabled={gstAllocation}
            labelOverride={gstAllocation ? 'Line-Level Active' : 'Standard Bill-Level'}
          />
        </div>
        {complianceLoaded ? (
          <label className="flex items-start gap-3 bg-gray-50 border border-gray-200 rounded-xl p-3 text-xs cursor-pointer">
            <input
              type="checkbox"
              disabled={!canEditComplianceSettings}
              checked={gstAllocation}
              onChange={(e) => setGstAllocation(e.target.checked)}
              className="mt-0.5"
            />
            <div>
              <p className="font-bold text-gray-900">
                Enable GST Line-Level Discount Allocation (`gstLineLevelDiscountAllocation`)
              </p>
              <p className="text-amber-700 font-semibold mt-0.5">
                Confirm with your CA before enabling — proportionally distributes bill-level loyalty/coupon discounts across taxable food slabs.
              </p>
            </div>
          </label>
        ) : (
          <p className="text-xs text-gray-500 flex items-center gap-1.5">
            <Lock size={12} /> Requires Settings Management permission to inspect or modify GST allocation.
          </p>
        )}
      </section>

      {/* Bottom Sticky Save */}
      {canEditAny && (
        <div className="flex items-center justify-between bg-gray-50 border border-gray-200 rounded-2xl px-4 py-3">
          <span className="text-xs text-gray-600 font-medium">
            {isDirty
              ? 'You have unsaved configuration changes.'
              : 'All Loyalty Club settings are in sync.'}
          </span>
          <button
            type="button"
            onClick={handleSaveAll}
            disabled={saving || !isDirty}
            className="inline-flex items-center gap-1.5 px-5 py-2 rounded-xl bg-maroon text-white text-xs font-bold hover:bg-maroon/90 disabled:opacity-50"
          >
            {saving ? <RefreshCw size={13} className="animate-spin" /> : <Save size={14} />}
            {saving ? 'Saving...' : 'Save All Changes'}
          </button>
        </div>
      )}
    </div>
  );
};
