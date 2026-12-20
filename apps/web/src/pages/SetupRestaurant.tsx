import React, { useEffect, useState } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { Check, ChevronLeft, ChevronRight, Loader2, LogOut } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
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
  OperationsFormState,
} from '../components/onboarding/types';

const INITIAL_BASICS: BasicsFormState = {
  name: '',
  businessType: 'Restaurant',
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

export default function SetupRestaurant() {
  const { user, loading: authLoading, refreshSession, logout } = useAuth();
  const navigate = useNavigate();

  const [stepIndex, setStepIndex] = useState(0);
  const [hydrating, setHydrating] = useState(false);
  const [saving, setSaving] = useState(false);
  const [restaurantReady, setRestaurantReady] = useState(Boolean(user?.restaurantId));

  const [basics, setBasics] = useState<BasicsFormState>(INITIAL_BASICS);
  const [tables, setTables] = useState<OnboardingTableItem[]>([]);
  const [categories, setCategories] = useState<OnboardingCategory[]>([]);
  const [menuItems, setMenuItems] = useState<OnboardingMenuItem[]>([]);
  const [loyalty, setLoyalty] = useState<LoyaltyFormState>(INITIAL_LOYALTY);
  const [integrations, setIntegrations] = useState<OnboardingIntegration[]>([]);
  const [operations, setOperations] = useState<OperationsFormState>(INITIAL_OPERATIONS);

  useEffect(() => {
    if (user?.restaurantId) {
      setRestaurantReady(true);
    }
  }, [user?.restaurantId]);

  // If the user already created the restaurant record (e.g. mid-onboarding refresh), hydrate existing state
  useEffect(() => {
    if (!user?.restaurantId) return;
    let cancelled = false;
    setHydrating(true);

    (async () => {
      try {
        await useBranchStore.getState().fetchBranches();
        const [restRes, tablesRes, catRes, itemsRes, loyaltyRes, walletRes, intgRes] = await Promise.all([
          api.get('/restaurant/info').catch(() => null),
          api.get('/tables').catch(() => null),
          api.get('/menu/categories').catch(() => null),
          api.get('/menu/items').catch(() => null),
          api.get('/loyalty/settings').catch(() => null),
          api.get('/wallet/settings').catch(() => null),
          api.get('/integrations').catch(() => null),
        ]);
        if (cancelled) return;

        if (restRes?.data) {
          const r = restRes.data;
          setBasics((prev) => ({
            ...prev,
            name: r.name || prev.name,
            businessType: r.businessType || prev.businessType,
            address: r.address || '',
            phone: r.contactNumber || '',
            gstin: r.gstin || '',
            fssaiNumber: r.fssaiNumber || '',
            logoUrl: r.logoUrl || '',
          }));
          setOperations({
            upiId: r.upiId || '',
            printerName: r.printerName || '',
            gstLineLevelDiscountAllocation: Boolean(r.gstLineLevelDiscountAllocation),
            autoCloseEnabled: r.autoCloseSettings?.autoCloseEnabled ?? true,
            storeCloseTime: r.autoCloseSettings?.storeCloseTime || '00:00',
            firstSweepMinAgeHours: r.autoCloseSettings?.firstSweepMinAgeHours ?? 2,
            finalSweepTime: r.autoCloseSettings?.finalSweepTime || '03:00',
          });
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
      } finally {
        if (!cancelled) setHydrating(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [user?.restaurantId]);

  if (authLoading || hydrating) {
    return <PageLoader />;
  }

  if (!user) {
    return <Navigate to="/login" replace />;
  }

  const currentStep = ONBOARDING_STEPS[stepIndex];
  const isLastStep = stepIndex === ONBOARDING_STEPS.length - 1;

  const saveBasics = async (): Promise<boolean> => {
    const trimmedName = basics.name.trim();
    if (!trimmedName) {
      toast.warning('Please enter your restaurant name to continue.');
      return false;
    }

    setSaving(true);
    try {
      if (!restaurantReady) {
        await api.post('/restaurant', {
          name: trimmedName,
          address: basics.address.trim() || undefined,
          city: basics.city.trim() || undefined,
          pincode: basics.pincode.trim() || undefined,
          phone: basics.phone.trim() || undefined,
          gstin: basics.gstin.trim() || undefined,
          fssaiNumber: basics.fssaiNumber.trim() || undefined,
        });
        await refreshSession();
        await useBranchStore.getState().fetchBranches();
        setRestaurantReady(true);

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
          address: basics.address.trim(),
          contactNumber: basics.phone.trim(),
          gstin: basics.gstin.trim(),
          fssaiNumber: basics.fssaiNumber.trim(),
          logoUrl: basics.logoUrl,
        });
      }
      return true;
    } catch (err: any) {
      toast.error(err?.response?.data?.error || 'Could not save restaurant details');
      return false;
    } finally {
      setSaving(false);
    }
  };

  const saveLoyalty = async (): Promise<boolean> => {
    setSaving(true);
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

      if (loyalty.walletEnabled) {
        await api.put('/wallet/settings', { isEnabled: true });
      } else {
        // Leave wallet untouched unless explicitly turned off after being queried
        await api.put('/wallet/settings', { isEnabled: false }).catch(() => {});
      }
      return true;
    } catch (err: any) {
      toast.error(err?.response?.data?.error || 'Could not save Loyalty Club settings');
      return false;
    } finally {
      setSaving(false);
    }
  };

  const saveOperations = async (): Promise<boolean> => {
    setSaving(true);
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
      return true;
    } catch (err: any) {
      toast.error(err?.response?.data?.error || 'Could not save billing settings');
      return false;
    } finally {
      setSaving(false);
    }
  };

  const handleNext = async () => {
    if (currentStep.id === 'basics') {
      const ok = await saveBasics();
      if (!ok) return;
    } else if (currentStep.id === 'loyalty') {
      const ok = await saveLoyalty();
      if (!ok) return;
    } else if (currentStep.id === 'operations') {
      const ok = await saveOperations();
      if (!ok) return;
      toast.success('Workspace setup complete');
      navigate('/');
      return;
    }

    setStepIndex((idx) => Math.min(ONBOARDING_STEPS.length - 1, idx + 1));
  };

  const handleSkip = () => {
    if (isLastStep) {
      navigate('/');
      return;
    }
    setStepIndex((idx) => Math.min(ONBOARDING_STEPS.length - 1, idx + 1));
  };

  const handleStepSelect = (idx: number) => {
    if (idx === stepIndex) return;
    if (!restaurantReady && idx > 0) {
      toast.info('Save your restaurant name first to unlock the remaining steps.');
      return;
    }
    setStepIndex(idx);
  };

  return (
    <div className="min-h-screen bg-[#F5F5F7] text-[#1D1D1F] flex flex-col">
      {/* Top Bar */}
      <header className="bg-white border-b border-black/[0.08] px-4 sm:px-8 h-16 flex items-center justify-between shrink-0">
        <div className="flex items-center gap-3">
          <div className="w-8 h-8 rounded-lg bg-maroon text-white flex items-center justify-center font-bold text-sm">
            R
          </div>
          <div>
            <div className="text-sm font-semibold text-[#1D1D1F] leading-tight">
              RestoOS Onboarding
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
              onClick={() => navigate('/')}
              className="text-xs font-medium text-gray-600 hover:text-gray-900 px-3 py-1.5 rounded-lg border border-gray-300 bg-white hover:bg-gray-50 transition-colors"
            >
              Exit to Dashboard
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
              const isDone = idx < stepIndex && restaurantReady;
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
                    {isDone ? <Check size={13} /> : idx + 1}
                  </span>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className={`text-sm font-medium ${isActive ? 'text-maroon' : 'text-gray-900'}`}>
                        {st.title}
                      </span>
                      {st.optional && (
                        <span className="text-[10px] font-medium text-gray-400">Optional</span>
                      )}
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
                  onChange={setBasics}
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
                <StepLoyalty value={loyalty} onChange={setLoyalty} />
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
                  onChange={setOperations}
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
                    onClick={() => setStepIndex((idx) => Math.max(0, idx - 1))}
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
