import React, { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';
import { Outlet, Navigate, NavLink, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import Sidebar from '../components/Sidebar';
import BranchSelector from '../components/BranchSelector';
import { UserRole, Permission } from '@restaurant/types';
import GlobalSoundPlayer from '../components/GlobalSoundPlayer';
import ErrorBoundary from '../components/ErrorBoundary';
import PageLoader from '../components/PageLoader';

const CommandPalette = lazy(() => import('../components/CommandPalette'));
const FloatingChatWidget = lazy(() => import('../components/AI/FloatingChatWidget'));
import { useGlobalSettingsStore } from '../store/globalSettingsStore';
import { api } from '../utils/api';
import { getFilteredNavCategories, resolveEffectivePermissions } from '../config/navigation';
import { PrintBridgeProvider, usePrintBridge } from '../context/PrintBridgeContext';
import PrintBridgePanel from '../components/PrintBridgePanel';
import { LayoutGrid, Menu as MenuIcon, Printer, Search, Smartphone, Volume2, VolumeX } from 'lucide-react';
import { playNewOrderAlert } from '../utils/audio';

function PrinterBridgeHeaderControl() {
  const navigate = useNavigate();
  const { qzConnected, terminal, pairedDevices } = usePrintBridge();
  const [open, setOpen] = useState(false);
  const popRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (popRef.current && !popRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const pairedCount = pairedDevices.length;
  const bridgeReady = Boolean(qzConnected && terminal?.printerName);

  return (
    <div className="relative" ref={popRef}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        title={
          bridgeReady
            ? `App Pairing ready (${terminal?.printerName}) — click to view pair code or manage paired apps`
            : qzConnected
              ? 'App Pairing — select your counter printer to generate a pair code'
              : 'App Pairing — QZ Tray offline on this computer; click to configure counter printer & pair apps'
        }
        className={`inline-flex items-center gap-1.5 px-2.5 sm:px-3.5 py-1.5 rounded-full text-[12px] sm:text-[13px] font-semibold border transition-colors ${
          bridgeReady
            ? 'bg-emerald-50/90 text-emerald-700 border-emerald-200/80 hover:bg-emerald-100/80'
            : 'bg-black/[0.04] text-gray-700 border-black/[0.06] hover:bg-black/[0.07]'
        }`}
        aria-label="App Pairing and Printer Settings"
      >
        <span
          className={`w-2 h-2 rounded-full ${bridgeReady ? 'bg-emerald-500' : qzConnected ? 'bg-sky-500' : 'bg-amber-500'}`}
        />
        <Smartphone size={14} />
        <span className="hidden sm:inline">App Pairing</span>
        {pairedCount > 0 && terminal?.printerName && (
          <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full bg-white/85 border border-black/[0.08] text-[10px] font-bold text-[#1D1D1F] tabular-nums">
            <Printer size={10} className="text-emerald-600" />
            {pairedCount}
          </span>
        )}
      </button>

      {open && (
        <div className="fixed sm:absolute right-2 sm:right-0 top-14 sm:top-auto sm:mt-2 w-[calc(100vw-1rem)] sm:w-[390px] max-h-[82dvh] overflow-y-auto bg-white/95 backdrop-blur-2xl rounded-2xl shadow-apple-float ring-1 ring-black/[0.08] p-4 z-50 animate-fadeIn">
          <PrintBridgePanel compact onClose={() => setOpen(false)} />
          <div className="mt-3 pt-2.5 border-t border-black/[0.06] flex justify-end">
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                navigate('/settings');
              }}
              className="text-[11px] font-semibold text-gray-500 hover:text-maroon transition-colors"
            >
              Open Full Printer Settings →
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export default function DashboardLayout() {
  const { user, loading } = useAuth();
  const location = useLocation();
  const { globalMuted, globalVolume, setGlobalMuted, setGlobalVolume } = useGlobalSettingsStore();

  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [soundPopoverOpen, setSoundPopoverOpen] = useState(false);
  const soundRef = useRef<HTMLDivElement>(null);

  // Global Cmd+K / Ctrl+K quick navigation palette
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((prev) => !prev);
      } else if (e.key === 'Escape') {
        setSoundPopoverOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // Close sound popover when clicking outside
  useEffect(() => {
    if (!soundPopoverOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (soundRef.current && !soundRef.current.contains(e.target as Node)) {
        setSoundPopoverOpen(false);
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, [soundPopoverOpen]);

  // Close mobile drawer on route change
  useEffect(() => {
    setMobileMenuOpen(false);
  }, [location.pathname]);

  const mobileQuickTabs = useMemo(() => {
    const accessible = getFilteredNavCategories(user).flatMap((cat) => cat.items);
    const preferredOrder = ['/', '/pos', '/tables', '/live-orders', '/orders', '/ca', '/ca/invoices'];
    const picked: typeof accessible = [];
    for (const path of preferredOrder) {
      const match = accessible.find((item) => item.to === path);
      if (match && !picked.some((p) => p.to === match.to)) picked.push(match);
      if (picked.length === 4) break;
    }
    if (picked.length < 4) {
      for (const item of accessible) {
        if (!picked.some((p) => p.to === item.to)) picked.push(item);
        if (picked.length === 4) break;
      }
    }
    return picked;
  }, [user]);

  const hideMobileBottomNav =
    location.pathname.startsWith('/pos') ||
    location.pathname.startsWith('/bill/') ||
    location.pathname.startsWith('/order/');

  // Hydrate live Loyalty Club programName for Sidebar/CommandPalette
  useEffect(() => {
    if (!user?.restaurantId) return;
    const isOwner = user.role === UserRole.SUPER_OWNER || user.role === UserRole.OWNER;
    const perms = resolveEffectivePermissions(user);
    const canReadSettings =
      isOwner ||
      perms.includes(Permission.SETTINGS_MANAGE) ||
      perms.includes(Permission.INVOICE_CREATE) ||
      perms.includes(Permission.CUSTOMER_VIEW);
    if (!canReadSettings) return;

    api
      .get('/loyalty/settings')
      .then((res) => {
        const name = res.data?.settings?.programName;
        if (name) useGlobalSettingsStore.getState().setProgramName(name);
      })
      .catch(() => {});
  }, [user?.restaurantId, user?.role]);

  if (loading) {
    return <PageLoader />;
  }

  if (!user) {
    return <Navigate to="/login" />;
  }

  const isOwnerRole = user.role === UserRole.SUPER_OWNER || user.role === UserRole.OWNER;
  let onboardingInProgress = false;
  if (isOwnerRole && user.id) {
    try {
      const rawDraft = localStorage.getItem(`resto_onboarding_v1_${user.id}`);
      if (rawDraft) {
        onboardingInProgress = Boolean(JSON.parse(rawDraft)?.inProgress);
      }
    } catch {
      onboardingInProgress = false;
    }
  }
  const needsSetup = isOwnerRole && (!user.restaurantId || onboardingInProgress);
  if (needsSetup) {
    return <Navigate to="/setup" />;
  }

  return (
    <PrintBridgeProvider>
    <div className="flex h-[100dvh] bg-[#F5F5F7] overflow-hidden">
      <Sidebar
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
        onOpenCommandPalette={() => setPaletteOpen(true)}
      />

      <div className="flex-1 flex flex-col overflow-hidden min-w-0">
        <header className="h-14 sm:h-16 pt-safe bg-white/85 backdrop-blur-xl border-b border-black/[0.06] flex items-center justify-between px-3 sm:px-4 md:px-6 z-20 shrink-0 gap-2">
          <div className="flex items-center gap-2 sm:gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-2 -ml-1 rounded-xl text-gray-600 hover:text-gray-900 hover:bg-black/[0.05] transition-colors shrink-0"
              aria-label="Open navigation menu"
            >
              <MenuIcon size={20} />
            </button>
            <div className="lg:hidden text-[17px] sm:text-[18px] font-bold tracking-tight text-[#1D1D1F] truncate">
              Resto<span className="text-saffron">OS</span>
            </div>
            <button
              type="button"
              onClick={() => setPaletteOpen(true)}
              className="hidden sm:inline-flex items-center justify-between gap-6 w-56 lg:w-72 px-3.5 py-2 rounded-full border border-black/[0.08] bg-black/[0.035] hover:bg-black/[0.06] text-sm font-medium text-gray-600 transition-colors"
              title="Spotlight Search (Ctrl+K / Cmd+K)"
            >
              <span className="flex items-center gap-2 truncate">
                <Search size={15} className="text-gray-500 shrink-0" />
                <span className="truncate">Search pages…</span>
              </span>
              <kbd className="font-mono text-[11px] font-semibold text-gray-500 bg-white px-1.5 py-0.5 rounded-md border border-black/[0.08] shrink-0">
                ⌘K
              </kbd>
            </button>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2.5 md:gap-3 shrink-0">
            {/* Compact Mobile Quick Jump Search */}
            <button
              type="button"
              onClick={() => setPaletteOpen(true)}
              className="sm:hidden p-2 rounded-full bg-black/[0.04] hover:bg-black/[0.07] border border-black/[0.06] text-gray-700 transition-colors"
              aria-label="Search pages"
            >
              <Search size={16} />
            </button>

            {/* Printer / QZ Tray & Mobile Pairing Status Capsule */}
            <PrinterBridgeHeaderControl />

            {/* Control Center Sound Popover Pill */}
            <div className="relative" ref={soundRef}>
              <button
                type="button"
                onClick={() => setSoundPopoverOpen((v) => !v)}
                className={`inline-flex items-center gap-1.5 p-2 sm:px-3 sm:py-1.5 rounded-full border text-[13px] font-semibold transition-colors ${globalMuted
                    ? 'bg-rose-50 text-rose-600 border-rose-200/70'
                    : 'bg-black/[0.04] hover:bg-black/[0.07] text-[#1D1D1F] border-black/[0.06]'
                  }`}
                title="Sound & Alerts"
                aria-label="Open sound controls"
              >
                {globalMuted ? <VolumeX size={16} /> : <Volume2 size={16} />}
                <span className="hidden sm:inline tabular-nums text-[13px] font-semibold">
                  {globalMuted ? 'Muted' : `${Math.round(globalVolume * 100)}%`}
                </span>
              </button>

              {soundPopoverOpen && (
                <div className="absolute right-0 mt-2 w-60 bg-white/95 backdrop-blur-2xl rounded-2xl shadow-apple-float ring-1 ring-black/[0.08] p-3.5 z-50 animate-fadeIn">
                  <div className="flex items-center justify-between mb-2.5">
                    <span className="text-xs font-semibold text-[#1D1D1F]">Order Alert Sound</span>
                    <span className="text-[11px] font-medium text-gray-400 tabular-nums">
                      {globalMuted ? 'Muted' : `${Math.round(globalVolume * 100)}%`}
                    </span>
                  </div>
                  <input
                    type="range"
                    min="0"
                    max="1"
                    step="0.05"
                    value={globalMuted ? 0 : globalVolume}
                    onChange={(e) => {
                      setGlobalVolume(+e.target.value);
                      setGlobalMuted(false);
                    }}
                    className="apple-slider w-full mb-3 border-0"
                    title="Notification Volume"
                  />
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setGlobalMuted(!globalMuted)}
                      className="flex-1 py-1.5 px-2.5 rounded-xl text-xs font-medium bg-black/[0.04] hover:bg-black/[0.08] text-gray-700 transition-colors"
                    >
                      {globalMuted ? 'Unmute' : 'Mute'}
                    </button>
                    <button
                      type="button"
                      onClick={() => !globalMuted && playNewOrderAlert(globalVolume)}
                      disabled={globalMuted}
                      className="flex-1 py-1.5 px-2.5 rounded-xl text-xs font-semibold bg-maroon text-white hover:bg-maroon/90 disabled:opacity-40 transition-colors"
                    >
                      Test Chime
                    </button>
                  </div>
                </div>
              )}
            </div>

            <BranchSelector />
          </div>
        </header>

        <main
          className={`flex-1 overflow-x-hidden overflow-y-auto bg-[#F5F5F7] p-3 sm:p-4 md:p-6 ${
            hideMobileBottomNav ? 'pb-safe' : 'pb-[calc(4.5rem+env(safe-area-inset-bottom))] lg:pb-6'
          }`}
        >
          <GlobalSoundPlayer />
          <ErrorBoundary resetKey={location.pathname}>
            <Suspense fallback={<PageLoader />}>
              <Outlet />
            </Suspense>
          </ErrorBoundary>
        </main>

        {/* Mobile Bottom Quick-Navigation Bar */}
        {!hideMobileBottomNav && mobileQuickTabs.length > 0 && (
          <nav
            aria-label="Mobile quick navigation"
            className="lg:hidden fixed bottom-0 inset-x-0 z-30 bg-white/90 backdrop-blur-2xl border-t border-black/[0.08] pb-safe"
          >
            <div className="grid grid-flow-col auto-cols-fr h-14 px-1">
              {mobileQuickTabs.map((item) => (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.to === '/'}
                  className={({ isActive }) =>
                    `flex flex-col items-center justify-center gap-0.5 text-[10px] font-semibold transition-colors ${
                      isActive ? 'text-maroon' : 'text-gray-500 hover:text-[#1D1D1F]'
                    }`
                  }
                >
                  {({ isActive }) => (
                    <>
                      <item.icon size={18} strokeWidth={isActive ? 2.3 : 1.9} />
                      <span className="truncate max-w-[68px]">{item.name.replace('Direct ', '').replace(' Orders', '')}</span>
                    </>
                  )}
                </NavLink>
              ))}
              <button
                type="button"
                onClick={() => setMobileMenuOpen(true)}
                className="flex flex-col items-center justify-center gap-0.5 text-[10px] font-semibold text-gray-500 hover:text-[#1D1D1F] transition-colors"
              >
                <LayoutGrid size={18} strokeWidth={1.9} />
                <span>More</span>
              </button>
            </div>
          </nav>
        )}
      </div>

      {(user.role === UserRole.SUPER_OWNER ||
        user.role === UserRole.OWNER ||
        user.permissions?.includes(Permission.REPORTS_VIEW)) && (
        <Suspense fallback={null}>
          <FloatingChatWidget />
        </Suspense>
      )}

      {paletteOpen && (
        <Suspense fallback={null}>
          <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} />
        </Suspense>
      )}
    </div>
    </PrintBridgeProvider>
  );
}
