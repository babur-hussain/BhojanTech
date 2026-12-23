import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { Check, CheckCircle2, ChevronLeft, ChevronRight, Loader2, LogOut } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useCurrency } from '../context/CurrencyContext';
import { DEFAULT_INDIA_TAX_CONFIG, normalizeTaxConfig } from '@restaurant/types';
import { useBranchStore } from '../store/branchStore';
import { api } from '../utils/api';
import { toast } from '../utils/feedback';
import PageLoader from '../components/PageLoader';
import StepBasics from '../components/onboarding/StepBasics';
import StepTables, { OnboardingTableItem } from '../components/onboarding/StepTables';
import StepMenu, { OnboardingCategory, OnboardingMenuItem } from '../components/onboarding/StepMenu';
import StepLoyalty from '../components/onboarding/StepLoyalty';
import StepIntegrations, { OnboardingIntegration } from '../components/onboarding/StepIntegrations';
import StepOperations from '../components/onboarding/StepOperations';
import {
  BasicsFormState,
  LoyaltyFormState,
  ONBOARDING_STEPS,
  OnboardingStepId,
  OperationsFormState,
} from '../components/onboarding/types';

export const onboardingStorageKey = (userId: string) => `resto_onboarding_v1_${userId}`;

interface PersistedDraft {
  stepIndex: number;
  inProgress: boolean;
  basics: BasicsFormState;
  loyalty: LoyaltyFormState;
  operations: OperationsFormState;
  loyaltyDirty?: boolean;
  completedSteps?: OnboardingStepId[];
}

const INITIAL_BASICS: BasicsFormState = {
  name: '',
  businessType: 'Restaurant',
  countryCode: 'IN',
  currencyCode: 'INR',
  locale: 'en-IN',
  timezone: 'Asia/Kolkata',
  taxConfig: DEFAULT_INDIA_TAX_CONFIG,
  address: '',
  city: '',
  pincode: '',
  phone: '',
  gstin: '',
  fssaiNumber: '',
  logoUrl: '',
};

// Loyalty Club features are disabled by default until manually opted in by the owner
const INITIAL_LOYALTY: LoyaltyFormState = {
  isEnabled: false,
  programName: 'Loyalty Club',
  pointsPerRupee: 0.1,
  pointsPerRupeeRedemption: 10,
  tierMode: 'LIFETIME',
  couponsEnabled: false,
  rewardsEnabled: false,
  stampsEnabled: false,
  milestonesEnabled: false,
  insightsEnabled: false,
  walletEnabled: false,
};

const INITIAL_OPERATIONS: OperationsFormState = {
  upiId: '',
  printerName: '',
  gstLineLevelDiscountAllocation: false,
  autoCloseEnabled: true,
  storeCloseTime: '00:00',
  firstSweepMinAgeHours: 2,
  finalSweepTime: '03:00',
};

function readDraft(userId?: string): PersistedDraft | null {
  if (!userId) return null;
  try {
    const raw = localStorage.getItem(onboardingStorageKey(userId));
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') return parsed as PersistedDraft;
  } catch {
    // Ignore malformed local draft
  }
  return null;
}

function writeDraft(userId: string | undefined, draft: PersistedDraft): void {
  if (!userId) return;
  try {
    localStorage.setItem(onboardingStorageKey(userId), JSON.stringify(draft));
  } catch {
    // Ignore quota errors
  }
}

export default function SetupRestaurant() {
  const { user, loading: authLoading, refreshSession, logout } = useAuth();
  const { refreshOutletConfig } = useCurrency();
  const navigate = useNavigate();

  const initialDraft = readDraft(user?.id);
  const [stepIndex, setStepIndex] = useState<number>(() => {
    const idx = initialDraft?.stepIndex ?? 0;
    return Number.isInteger(idx) && idx >= 0 && idx < ONBOARDING_STEPS.length ? idx : 0;
  });
  const [inProgress, setInProgress] = useState<boolean>(initialDraft?.inProgress ?? true);
  const [hydrating, setHydrating] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved'>('idle');
  const [restaurantReady, setRestaurantReady] = useState(Boolean(user?.restaurantId));
  const [primaryBranchId, setPrimaryBranchId] = useState<string | null>(null);

  const [basics, setBasics] = useState<BasicsFormState>(() => ({
    ...INITIAL_BASICS,
    ...(initialDraft?.basics || {}),
  }));
  const [tables, setTables] = useState<OnboardingTableItem[]>([]);
  const [categories, setCategories] = useState<OnboardingCategory[]>([]);
  const [menuItems, setMenuItems] = useState<OnboardingMenuItem[]>([]);
  const [loyalty, setLoyalty] = useState<LoyaltyFormState>(() => ({
    ...INITIAL_LOYALTY,
    ...(initialDraft?.loyalty || {}),
  }));
  const [loyaltyDirty, setLoyaltyDirty] = useState<boolean>(Boolean(initialDraft?.loyaltyDirty));
  const [completedSteps, setCompletedSteps] = useState<OnboardingStepId[]>(
    () => (Array.isArray(initialDraft?.completedSteps) ? initialDraft!.completedSteps : [])
  );
  const [integrations, setIntegrations] = useState<OnboardingIntegration[]>([]);
  const [operations, setOperations] = useState<OperationsFormState>(() => ({
    ...INITIAL_OPERATIONS,
    ...(initialDraft?.operations || {}),
  }));

  const hydratedFromServerRef = useRef(false);
  const loadedDraftForUserRef = useRef<string | null>(null);
  const basicsDirtyRef = useRef(false);
  const operationsDirtyRef = useRef(false);

  // Restore local draft first when user session becomes available (never overwrite before reading)
  useEffect(() => {
    if (!user?.id || loadedDraftForUserRef.current === user.id) return;
    loadedDraftForUserRef.current = user.id;
    const saved = readDraft(user.id);
    if (!saved) return;
    if (
      Number.isInteger(saved.stepIndex) &&
      saved.stepIndex >= 0 &&
      saved.stepIndex < ONBOARDING_STEPS.length
    ) {
      setStepIndex(saved.stepIndex);
    }
    if (typeof saved.inProgress === 'boolean') setInProgress(saved.inProgress);
    if (saved.basics) setBasics((prev) => ({ ...prev, ...saved.basics }));
    if (saved.loyalty) setLoyalty((prev) => ({ ...prev, ...saved.loyalty }));
    if (saved.operations) setOperations((prev) => ({ ...prev, ...saved.operations }));
    if (typeof saved.loyaltyDirty === 'boolean') setLoyaltyDirty(saved.loyaltyDirty);
    if (Array.isArray(saved.completedSteps)) setCompletedSteps(saved.completedSteps);
  }, [user?.id]);

  // Sync draft continuously to localStorage after initial restoration so refreshes never lose progress
  useEffect(() => {
    if (!user?.id || loadedDraftForUserRef.current !== user.id) return;
    writeDraft(user.id, {
      stepIndex,
      inProgress,
      basics,
      loyalty,
      operations,
      loyaltyDirty,
      completedSteps,
    });
  }, [user?.id, stepIndex, inProgress, basics, loyalty, operations, loyaltyDirty, completedSteps]);

  useEffect(() => {
    if (user?.restaurantId) {
      setRestaurantReady(true);
    }
  }, [user?.restaurantId]);

  // Hydrate all saved server state whenever user has an active restaurant
  useEffect(() => {
    if (!user?.restaurantId || hydratedFromServerRef.current) return;
    let cancelled = false;
    setHydrating(true);

    (async () => {
      try {
        await useBranchStore.getState().fetchBranches();
        const [restRes, branchesRes, tablesRes, catRes, itemsRes, loyaltyRes, walletRes, intgRes] =
          await Promise.all([
            api.get('/restaurant/info').catch(() => null),
            api.get('/branches').catch(() => null),
            api.get('/tables').catch(() => null),
            api.get('/menu/categories').catch(() => null),
            api.get('/menu/items').catch(() => null),
            api.get('/loyalty/settings').catch(() => null),
            api.get('/wallet/settings').catch(() => null),
            api.get('/integrations').catch(() => null),
          ]);
        if (cancelled) return;

        const firstBranch = Array.isArray(branchesRes?.data) ? branchesRes.data[0] : null;
        if (firstBranch?._id) setPrimaryBranchId(firstBranch._id);

        if (restRes?.data) {
          const r = restRes.data;
          setBasics((prev) => ({
            ...prev,
            name: r.name || prev.name,
            businessType: r.businessType || prev.businessType,
            countryCode: r.countryCode || prev.countryCode || 'IN',
            currencyCode: r.currencyCode || prev.currencyCode || 'INR',
            locale: r.locale || prev.locale || 'en-IN',
            timezone: r.timezone || prev.timezone || 'Asia/Kolkata',
            taxConfig: normalizeTaxConfig(r.taxConfig || prev.taxConfig, r.countryCode || prev.countryCode || 'IN'),
            address: r.address ?? prev.address,
            city:
              firstBranch?.city && firstBranch.city !== 'City'
                ? firstBranch.city
                : prev.city,
            pincode:
              firstBranch?.pincode && firstBranch.pincode !== '000000'
                ? firstBranch.pincode
                : prev.pincode,
            phone:
              r.contactNumber ||
              (firstBranch?.phone && firstBranch.phone !== '0000000000' ? firstBranch.phone : prev.phone),
            gstin: r.gstin ?? prev.gstin,
            fssaiNumber: r.fssaiNumber ?? prev.fssaiNumber,
            logoUrl: r.logoUrl ?? prev.logoUrl,
          }));
          setOperations((prev) => ({
            ...prev,
            upiId: r.upiId ?? prev.upiId,
            printerName: r.printerName ?? prev.printerName,
            gstLineLevelDiscountAllocation: Boolean(r.gstLineLevelDiscountAllocation),
            autoCloseEnabled: r.autoCloseSettings?.autoCloseEnabled ?? prev.autoCloseEnabled,
            storeCloseTime: r.autoCloseSettings?.storeCloseTime || prev.storeCloseTime,
            firstSweepMinAgeHours:
              r.autoCloseSettings?.firstSweepMinAgeHours ?? prev.firstSweepMinAgeHours,
            finalSweepTime: r.autoCloseSettings?.finalSweepTime || prev.finalSweepTime,
          }));
        }

        if (Array.isArray(tablesRes?.data)) setTables(tablesRes.data);
        if (Array.isArray(catRes?.data)) setCategories(catRes.data);
        if (Array.isArray(itemsRes?.data)) setMenuItems(itemsRes.data);

        if (loyaltyRes?.data?.settings || walletRes?.data?.settings) {
          const ls = loyaltyRes?.data?.settings || {};
          const ws = walletRes?.data?.settings || {};
          setLoyalty({
            isEnabled: Boolean(ls.isEnabled),
            programName: ls.programName || 'Loyalty Club',
            pointsPerRupee: ls.pointsPerRupee ?? 0.1,
            pointsPerRupeeRedemption: ls.pointsPerRupeeRedemption ?? 10,
            tierMode: ls.tierMode === 'ROLLING' ? 'ROLLING' : 'LIFETIME',
            couponsEnabled: Boolean(ls.couponsEnabled),
            rewardsEnabled: Boolean(ls.rewardsEnabled),
            stampsEnabled: Boolean(ls.stampsEnabled),
            milestonesEnabled: Boolean(ls.milestonesEnabled),
            insightsEnabled: Boolean(ls.insightsEnabled),
            walletEnabled: Boolean(ws.isEnabled),
          });
        }

        if (Array.isArray(intgRes?.data)) setIntegrations(intgRes.data);
        hydratedFromServerRef.current = true;
      } finally {
        if (!cancelled) setHydrating(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [user?.restaurantId]);

  const saveBasics = useCallback(
    async (silent = false): Promise<boolean> => {
      const trimmedName = basics.name.trim();
      if (!trimmedName) {
        if (!silent) toast.warning('Please enter your restaurant name to continue.');
        return false;
      }

      if (!silent) setSaving(true);
      setSaveState('saving');
      try {
        if (!restaurantReady) {
          const res = await api.post('/restaurant', {
            name: trimmedName,
            address: basics.address.trim() || undefined,
            city: basics.city.trim() || undefined,
            pincode: basics.pincode.trim() || undefined,
            phone: basics.phone.trim() || undefined,
            gstin: basics.gstin.trim() || undefined,
            fssaiNumber: basics.fssaiNumber.trim() || undefined,
            countryCode: basics.countryCode || 'IN',
            currencyCode: basics.currencyCode || 'INR',
            locale: basics.locale || 'en-IN',
            timezone: basics.timezone || 'Asia/Kolkata',
            taxConfig: basics.taxConfig,
          });
          if (res.data?.branch?._id) setPrimaryBranchId(res.data.branch._id);
          await refreshSession();
          await useBranchStore.getState().fetchBranches(true);
          await refreshOutletConfig();
          setRestaurantReady(true);
          hydratedFromServerRef.current = true;

          if (basics.businessType || basics.phone.trim()) {
            await api
              .patch('/restaurant/info', {
                businessType: basics.businessType,
                contactNumber: basics.phone.trim() || undefined,
              })
              .catch(() => {});
          }
        } else {
          await api.patch('/restaurant/info', {
            name: trimmedName,
            businessType: basics.businessType,
            countryCode: basics.countryCode,
            currencyCode: basics.currencyCode,
            locale: basics.locale,
            timezone: basics.timezone,
            taxConfig: basics.taxConfig,
            address: basics.address.trim(),
            contactNumber: basics.phone.trim(),
            gstin: basics.gstin.trim(),
            fssaiNumber: basics.fssaiNumber.trim(),
            logoUrl: basics.logoUrl,
          });
          await refreshOutletConfig();
          const branchIdToSync =
            primaryBranchId || useBranchStore.getState().branches[0]?._id;
          if (branchIdToSync) {
            await api
              .put(`/branches/${branchIdToSync}`, {
                address: basics.address.trim() || undefined,
                city: basics.city.trim() || undefined,
                pincode: basics.pincode.trim() || undefined,
                phone: basics.phone.trim() || undefined,
                gstin: basics.gstin.trim() || undefined,
                fssaiNumber: basics.fssaiNumber.trim() || undefined,
              })
              .catch(() => {});
          }
        }
        basicsDirtyRef.current = false;
        markStepCompleted('basics');
        setSaveState('saved');
        return true;
      } catch (err: any) {
        if (!silent) toast.error(err?.response?.data?.error || 'Could not save restaurant details');
        setSaveState('idle');
        return false;
      } finally {
        if (!silent) setSaving(false);
      }
    },
    [basics, restaurantReady, primaryBranchId, refreshSession]
  );

  const saveLoyalty = useCallback(
    async (silent = false): Promise<boolean> => {
      if (!restaurantReady) return true;
      if (!silent) setSaving(true);
      setSaveState('saving');
      try {
        await api.put('/loyalty/settings', {
          isEnabled: loyalty.isEnabled,
          programName: loyalty.programName.trim() || 'Loyalty Club',
          pointsPerRupee: loyalty.pointsPerRupee,
          pointsPerRupeeRedemption: loyalty.pointsPerRupeeRedemption,
          tierMode: loyalty.tierMode,
          couponsEnabled: loyalty.couponsEnabled,
          rewardsEnabled: loyalty.rewardsEnabled,
          stampsEnabled: loyalty.stampsEnabled,
          milestonesEnabled: loyalty.milestonesEnabled,
          insightsEnabled: loyalty.insightsEnabled,
        });

        await api.put('/wallet/settings', { isEnabled: loyalty.walletEnabled }).catch(() => {});
        setLoyaltyDirty(false);
        markStepCompleted('loyalty');
        setSaveState('saved');
        return true;
      } catch (err: any) {
        if (!silent) toast.error(err?.response?.data?.error || 'Could not save Loyalty Club settings');
        setSaveState('idle');
        return false;
      } finally {
        if (!silent) setSaving(false);
      }
    },
    [loyalty, restaurantReady]
  );

  const saveOperations = useCallback(
    async (silent = false): Promise<boolean> => {
      if (!restaurantReady) return true;
      if (!silent) setSaving(true);
      setSaveState('saving');
      try {
        await api.patch('/restaurant/info', {
          upiId: operations.upiId.trim(),
          printerName: operations.printerName.trim(),
          gstLineLevelDiscountAllocation: operations.gstLineLevelDiscountAllocation,
          autoCloseSettings: {
            autoCloseEnabled: operations.autoCloseEnabled,
            storeCloseTime: operations.storeCloseTime,
            firstSweepMinAgeHours: operations.firstSweepMinAgeHours,
            finalSweepTime: operations.finalSweepTime,
          },
        });
        operationsDirtyRef.current = false;
        markStepCompleted('operations');
        setSaveState('saved');
        return true;
      } catch (err: any) {
        if (!silent) toast.error(err?.response?.data?.error || 'Could not save billing settings');
        setSaveState('idle');
        return false;
      } finally {
        if (!silent) setSaving(false);
      }
    },
    [operations, restaurantReady]
  );

  // Debounced auto-save to backend when editing Basics / Loyalty / Operations once restaurant exists
  useEffect(() => {
    if (!restaurantReady || !basicsDirtyRef.current || !basics.name.trim()) return;
    const t = setTimeout(() => {
      void saveBasics(true);
    }, 900);
    return () => clearTimeout(t);
  }, [basics, restaurantReady, saveBasics]);

  useEffect(() => {
    if (!restaurantReady || !loyaltyDirty) return;
    const t = setTimeout(() => {
      void saveLoyalty(true);
    }, 700);
    return () => clearTimeout(t);
  }, [loyalty, loyaltyDirty, restaurantReady, saveLoyalty]);

  useEffect(() => {
    if (!restaurantReady || !operationsDirtyRef.current) return;
    const t = setTimeout(() => {
      void saveOperations(true);
    }, 900);
    return () => clearTimeout(t);
  }, [operations, restaurantReady, saveOperations]);

  const markStepCompleted = useCallback((id: OnboardingStepId) => {
    setCompletedSteps((prev) => (prev.includes(id) ? prev : [...prev, id]));
  }, []);

  const isStepCompleted = useCallback(
    (id: OnboardingStepId): boolean => {
      switch (id) {
        case 'basics':
          return restaurantReady && Boolean(basics.name.trim());
        case 'tables':
          return tables.length > 0 || completedSteps.includes('tables');
        case 'menu':
          return categories.length > 0 || menuItems.length > 0 || completedSteps.includes('menu');
        case 'loyalty':
          return (
            loyalty.isEnabled ||
            loyalty.couponsEnabled ||
            loyalty.rewardsEnabled ||
            loyalty.stampsEnabled ||
            loyalty.milestonesEnabled ||
            loyalty.insightsEnabled ||
            loyalty.walletEnabled ||
            completedSteps.includes('loyalty')
          );
        case 'integrations':
          return integrations.length > 0 || completedSteps.includes('integrations');
        case 'operations':
          return (
            Boolean(operations.upiId.trim() || operations.printerName.trim()) ||
            completedSteps.includes('operations')
          );
        default:
          return false;
      }
    },
    [
      restaurantReady,
      basics.name,
      tables.length,
      categories.length,
      menuItems.length,
      loyalty,
      integrations.length,
      operations.upiId,
      operations.printerName,
      completedSteps,
    ]
  );

  if (authLoading || hydrating) {
    return <PageLoader />;
  }

  if (!user) {
    return <Navigate to="/login" replace />;
  }

  const currentStep = ONBOARDING_STEPS[stepIndex];
  const isLastStep = stepIndex === ONBOARDING_STEPS.length - 1;

  const flushCurrentStepBeforeNav = async () => {
    if (!restaurantReady) return;
    if (currentStep.id === 'basics' && basicsDirtyRef.current && basics.name.trim()) {
      await saveBasics(true);
    } else if (currentStep.id === 'loyalty' && loyaltyDirty) {
      await saveLoyalty(true);
    } else if (currentStep.id === 'operations' && operationsDirtyRef.current) {
      await saveOperations(true);
    }
  };

  const finishAndOpenDashboard = async (saveOps = false) => {
    if (saveOps) {
      const ok = await saveOperations(false);
      if (!ok) return;
    } else {
      await flushCurrentStepBeforeNav();
    }
    setInProgress(false);
    const finalCompleted: OnboardingStepId[] = Array.from(
      new Set<OnboardingStepId>([...completedSteps, 'basics', 'operations'])
    );
    setCompletedSteps(finalCompleted);
    if (user?.id) {
      writeDraft(user.id, {
        stepIndex: ONBOARDING_STEPS.length - 1,
        inProgress: false,
        basics,
        loyalty,
        operations,
        loyaltyDirty: false,
        completedSteps: finalCompleted,
      });
    }
    toast.success('Workspace setup complete');
    navigate('/');
  };

  const handleNext = async () => {
    if (currentStep.id === 'basics') {
      const ok = await saveBasics(false);
      if (!ok) return;
    } else if (currentStep.id === 'loyalty') {
      const ok = await saveLoyalty(false);
      if (!ok) return;
    } else if (currentStep.id === 'operations') {
      await finishAndOpenDashboard(true);
      return;
    } else {
      markStepCompleted(currentStep.id);
    }

    setStepIndex((idx) => Math.min(ONBOARDING_STEPS.length - 1, idx + 1));
  };

  const handleSkip = async () => {
    if (isLastStep) {
      await finishAndOpenDashboard(false);
      return;
    }
    await flushCurrentStepBeforeNav();
    setStepIndex((idx) => Math.min(ONBOARDING_STEPS.length - 1, idx + 1));
  };

  const handleStepSelect = async (idx: number) => {
    if (idx === stepIndex) return;
    if (!restaurantReady && idx > 0) {
      toast.info('Save your restaurant name first to unlock the remaining steps.');
      return;
    }
    await flushCurrentStepBeforeNav();
    setStepIndex(idx);
  };

  return (
    <div className="min-h-[100dvh] bg-[#F5F5F7] text-[#1D1D1F] flex flex-col">
      {/* Top Bar */}
      <header className="bg-white border-b border-black/[0.08] px-4 sm:px-8 h-16 flex items-center justify-between shrink-0">
        <div className="flex items-center gap-3">
          <div className="w-8 h-8 rounded-lg bg-maroon text-white flex items-center justify-center font-bold text-sm">
            R
          </div>
          <div>
            <div className="flex items-center gap-2">
              <span className="text-sm font-semibold text-[#1D1D1F] leading-tight">
                RestoOS Onboarding
              </span>
              {saveState === 'saving' ? (
                <span className="inline-flex items-center gap-1 text-[11px] text-gray-500">
                  <Loader2 size={11} className="animate-spin" /> Saving...
                </span>
              ) : saveState === 'saved' ? (
                <span className="inline-flex items-center gap-1 text-[11px] text-emerald-700">
                  <CheckCircle2 size={11} /> Saved
                </span>
              ) : null}
            </div>
            <div className="text-xs text-gray-500">
              {basics.name.trim() || user.name || 'New Workspace Setup'}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-3">
          {restaurantReady && (
            <button
              type="button"
              onClick={() => finishAndOpenDashboard(false)}
              className="text-xs font-medium text-gray-600 hover:text-gray-900 px-3 py-1.5 rounded-lg border border-gray-300 bg-white hover:bg-gray-50 transition-colors"
            >
              Finish & Go to Dashboard
            </button>
          )}
          <button
            type="button"
            onClick={() => logout()}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-gray-500 hover:text-gray-800 px-2.5 py-1.5 rounded-lg hover:bg-gray-100 transition-colors"
          >
            <LogOut size={14} />
            Sign Out
          </button>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 max-w-5xl w-full mx-auto px-4 sm:px-6 py-8">
        {/* Mobile Progress Pill */}
        <div className="lg:hidden mb-4 flex items-center justify-between bg-white px-4 py-3 rounded-xl border border-black/[0.08]">
          <div>
            <div className="text-[11px] font-semibold text-gray-500 uppercase tracking-wider">
              Step {stepIndex + 1} of {ONBOARDING_STEPS.length}
            </div>
            <div className="text-sm font-semibold text-gray-900">{currentStep.title}</div>
          </div>
          <div className="flex gap-1.5">
            {ONBOARDING_STEPS.map((st, idx) => (
              <span
                key={st.id}
                className={`h-1.5 w-5 rounded-full ${
                  idx <= stepIndex ? 'bg-maroon' : 'bg-gray-200'
                }`}
              />
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left Step Sidebar */}
          <aside className="hidden lg:block lg:col-span-4 bg-white rounded-2xl border border-black/[0.08] p-4 space-y-1.5">
            <div className="px-2 pb-2 mb-1 border-b border-gray-100">
              <div className="text-xs font-semibold text-gray-500 uppercase tracking-wider">
                Setup Checklist
              </div>
            </div>
            {ONBOARDING_STEPS.map((st, idx) => {
              const isActive = idx === stepIndex;
              const isDone = isStepCompleted(st.id);
              const disabled = !restaurantReady && idx > 0;
              return (
                <button
                  key={st.id}
                  type="button"
                  disabled={disabled}
                  onClick={() => handleStepSelect(idx)}
                  className={`w-full text-left flex items-start gap-3 px-3 py-2.5 rounded-xl transition-colors ${
                    isActive
                      ? 'bg-maroon/[0.07] text-maroon'
                      : disabled
                      ? 'opacity-45 cursor-not-allowed text-gray-500'
                      : 'hover:bg-gray-50 text-gray-700'
                  }`}
                >
                  <span
                    className={`mt-0.5 w-6 h-6 rounded-full flex items-center justify-center text-xs font-semibold shrink-0 border ${
                      isActive
                        ? 'bg-maroon text-white border-maroon'
                        : isDone
                        ? 'bg-emerald-600 text-white border-emerald-600'
                        : 'bg-white text-gray-600 border-gray-300'
                    }`}
                  >
                    {isDone && !isActive ? <Check size={13} /> : idx + 1}
                  </span>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className={`text-sm font-medium ${isActive ? 'text-maroon' : 'text-gray-900'}`}>
                        {st.title}
                      </span>
                      {isDone ? (
                        <span className="text-[10px] font-semibold text-emerald-700">Saved</span>
                      ) : st.optional ? (
                        <span className="text-[10px] font-medium text-gray-400">Optional</span>
                      ) : null}
                    </div>
                    <div className="text-xs text-gray-500 truncate mt-0.5">{st.subtitle}</div>
                  </div>
                </button>
              );
            })}
          </aside>

          {/* Right Step Workspace Card */}
          <section className="lg:col-span-8 bg-white rounded-2xl border border-black/[0.08] overflow-hidden">
            <div className="p-6 sm:p-8">
              {currentStep.id === 'basics' && (
                <StepBasics
                  value={basics}
                  onChange={(next) => {
                    basicsDirtyRef.current = true;
                    setBasics(next);
                  }}
                  hasRestaurant={restaurantReady}
                />
              )}
              {currentStep.id === 'tables' && (
                <StepTables tables={tables} onTablesChange={setTables} />
              )}
              {currentStep.id === 'menu' && (
                <StepMenu
                  categories={categories}
                  items={menuItems}
                  onCategoriesChange={setCategories}
                  onItemsChange={setMenuItems}
                />
              )}
              {currentStep.id === 'loyalty' && (
                <StepLoyalty
                  value={loyalty}
                  onChange={(next) => {
                    setLoyaltyDirty(true);
                    setLoyalty(next);
                  }}
                />
              )}
              {currentStep.id === 'integrations' && (
                <StepIntegrations
                  integrations={integrations}
                  onIntegrationsChange={setIntegrations}
                />
              )}
              {currentStep.id === 'operations' && (
                <StepOperations
                  value={operations}
                  onChange={(next) => {
                    operationsDirtyRef.current = true;
                    setOperations(next);
                  }}
                  summary={{
                    basics,
                    tablesCount: tables.length,
                    categoriesCount: categories.length,
                    itemsCount: menuItems.length,
                    loyalty,
                    integrationsCount: integrations.length,
                  }}
                />
              )}
            </div>

            {/* Footer Controls */}
            <div className="px-6 sm:px-8 py-4 bg-gray-50 border-t border-gray-200 flex flex-wrap items-center justify-between gap-3">
              <div>
                {stepIndex > 0 && (
                  <button
                    type="button"
                    disabled={saving}
                    onClick={async () => {
                      await flushCurrentStepBeforeNav();
                      setStepIndex((idx) => Math.max(0, idx - 1));
                    }}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-gray-700 bg-white hover:bg-gray-100 border border-gray-300 rounded-lg transition-colors"
                  >
                    <ChevronLeft size={16} />
                    Back
                  </button>
                )}
              </div>

              <div className="flex items-center gap-2.5 ml-auto">
                {currentStep.optional && (
                  <button
                    type="button"
                    disabled={saving}
                    onClick={handleSkip}
                    className="px-4 py-2 text-sm font-medium text-gray-600 hover:text-gray-900 rounded-lg hover:bg-gray-200/60 transition-colors"
                  >
                    {isLastStep ? 'Skip & Launch' : 'Skip for now'}
                  </button>
                )}

                <button
                  type="button"
                  disabled={saving}
                  onClick={handleNext}
                  className="inline-flex items-center gap-1.5 px-5 py-2.5 text-sm font-medium text-white bg-maroon hover:bg-maroon/90 rounded-lg shadow-sm transition-colors disabled:opacity-60"
                >
                  {saving && <Loader2 size={15} className="animate-spin" />}
                  {isLastStep
                    ? 'Save & Launch Dashboard'
                    : currentStep.id === 'basics' || currentStep.id === 'loyalty'
                    ? 'Save & Continue'
                    : 'Continue'}
                  {!isLastStep && <ChevronRight size={16} />}
                </button>
              </div>
            </div>
          </section>
        </div>
      </main>
    </div>
  );
}
