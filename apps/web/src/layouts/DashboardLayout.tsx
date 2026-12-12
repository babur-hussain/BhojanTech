import React, { Suspense, useEffect, useState } from 'react';
import { Outlet, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import Sidebar from '../components/Sidebar';
import BranchSelector from '../components/BranchSelector';
import CommandPalette from '../components/CommandPalette';
import { UserRole, Permission } from '@restaurant/types';
import GlobalSoundPlayer from '../components/GlobalSoundPlayer';
import FloatingChatWidget from '../components/AI/FloatingChatWidget';
import ErrorBoundary from '../components/ErrorBoundary';
import PageLoader from '../components/PageLoader';
import { useGlobalSettingsStore } from '../store/globalSettingsStore';
import { useQZTray } from '../hooks/useQZTray';
import { Menu as MenuIcon, Printer, Search, Volume2, VolumeX } from 'lucide-react';
import { playNewOrderAlert } from '../utils/audio';

export default function DashboardLayout() {
  const { user, loading } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const { globalMuted, globalVolume, setGlobalMuted, setGlobalVolume } = useGlobalSettingsStore();
  const { qzConnected } = useQZTray();

  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);

  // Global Cmd+K / Ctrl+K quick navigation palette
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // Close mobile drawer on route change
  useEffect(() => {
    setMobileMenuOpen(false);
  }, [location.pathname]);

  if (loading) {
    return <div className="min-h-screen bg-cream flex items-center justify-center">Loading...</div>;
  }

  if (!user) {
    return <Navigate to="/login" />;
  }

  const needsSetup =
    (user.role === UserRole.SUPER_OWNER || user.role === UserRole.OWNER) && !user.restaurantId;
  if (needsSetup) {
    return <Navigate to="/setup" />;
  }

  return (
    <div className="flex h-screen bg-cream overflow-hidden">
      <Sidebar
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
        onOpenCommandPalette={() => setPaletteOpen(true)}
      />

      <div className="flex-1 flex flex-col overflow-hidden min-w-0">
        <header className="h-16 bg-white border-b border-gray-200 shadow-sm flex items-center justify-between px-4 md:px-6 z-10 shrink-0 gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-2 rounded-lg text-gray-600 hover:text-gray-900 hover:bg-gray-100"
              aria-label="Open navigation menu"
            >
              <MenuIcon size={22} />
            </button>
            <div className="text-xl font-black tracking-tight text-gray-900 truncate">
              <span className="text-saffron">Resto</span>OS
            </div>
            <button
              type="button"
              onClick={() => setPaletteOpen(true)}
              className="hidden sm:inline-flex items-center gap-2 ml-2 px-2.5 py-1.5 rounded-lg border border-gray-200 bg-gray-50 hover:bg-gray-100 text-xs text-gray-500 transition-colors"
              title="Quick jump to any page (Ctrl+K / Cmd+K)"
            >
              <Search size={13} />
              <span>Quick Jump</span>
              <kbd className="font-mono text-[10px] bg-white px-1.5 py-0.5 rounded border border-gray-200">
                ⌘K
              </kbd>
            </button>
          </div>

          <div className="flex items-center gap-3 md:gap-5 shrink-0">
            {/* Printer / QZ Tray Status Pill */}
            <button
              type="button"
              onClick={() => navigate('/settings')}
              title={
                qzConnected
                  ? 'QZ Tray connected (Silent ESC/POS printing active)'
                  : 'QZ Tray offline — browser print fallback active. Click to configure in Settings.'
              }
              className={`hidden md:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold border transition-colors ${
                qzConnected
                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100'
                  : 'bg-amber-50 text-amber-700 border-amber-200 hover:bg-amber-100'
              }`}
            >
              <Printer size={13} />
              <span>{qzConnected ? 'QZ Ready' : 'Browser Print'}</span>
            </button>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setGlobalMuted(!globalMuted)}
                className="text-gray-400 hover:text-gray-600 transition-colors"
                title={globalMuted ? 'Unmute Notifications' : 'Mute Notifications'}
              >
                {globalMuted ? <VolumeX size={20} /> : <Volume2 size={20} />}
              </button>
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
                className="hidden sm:block w-16 md:w-20 accent-amber-500 cursor-pointer border-0"
                title="Notification Volume"
              />
              <button
                type="button"
                onClick={() => !globalMuted && playNewOrderAlert(globalVolume)}
                className="hidden sm:inline-block text-[10px] text-gray-500 hover:text-gray-700 uppercase font-bold"
                title="Test Sound"
              >
                Test
              </button>
            </div>
            <BranchSelector />
          </div>
        </header>

        <main className="flex-1 overflow-x-hidden overflow-y-auto bg-cream p-4 md:p-6">
          <GlobalSoundPlayer />
          <ErrorBoundary resetKey={location.pathname}>
            <Suspense fallback={<PageLoader />}>
              <Outlet />
            </Suspense>
          </ErrorBoundary>
        </main>
      </div>

      {(user.role === UserRole.SUPER_OWNER ||
        user.role === UserRole.OWNER ||
        user.permissions?.includes(Permission.REPORTS_VIEW)) && <FloatingChatWidget />}

      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} />
    </div>
  );
}
