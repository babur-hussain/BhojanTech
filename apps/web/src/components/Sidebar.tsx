import React, { useEffect, useMemo, useState } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { UserRole } from '@restaurant/types';
import {
  Settings,
  LogOut,
  ChevronDown,
  ChevronRight,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  X,
} from 'lucide-react';
import { getFilteredNavCategories, findCategoryIdForPath } from '../config/navigation';

interface SidebarProps {
  mobileOpen?: boolean;
  onCloseMobile?: () => void;
  onOpenCommandPalette?: () => void;
}

const STORAGE_COLLAPSED_KEY = 'resto_sidebar_collapsed';
const STORAGE_SECTIONS_KEY = 'resto_sidebar_sections_v2';

export default function Sidebar({
  mobileOpen = false,
  onCloseMobile,
  onOpenCommandPalette,
}: SidebarProps) {
  const { user, logout } = useAuth();
  const location = useLocation();
  const navCategories = useMemo(() => getFilteredNavCategories(user), [user]);

  const [isCollapsed, setIsCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem(STORAGE_COLLAPSED_KEY) === 'true';
    } catch {
      return false;
    }
  });

  const [openSections, setOpenSections] = useState<Record<string, boolean>>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_SECTIONS_KEY);
      if (saved) return JSON.parse(saved);
    } catch { /* ignore */ }
    const isAccountant = user?.role === UserRole.ACCOUNTANT;
    return {
      operations: !isAccountant,
      catalog: false,
      crm: false,
      finance: isAccountant,
      admin: false,
    };
  });

  // Auto-expand whichever section contains the current active route
  useEffect(() => {
    const activeCatId = findCategoryIdForPath(location.pathname, navCategories);
    if (activeCatId) {
      setOpenSections((prev) => {
        if (prev[activeCatId]) return prev;
        const next = { ...prev, [activeCatId]: true };
        try {
          localStorage.setItem(STORAGE_SECTIONS_KEY, JSON.stringify(next));
        } catch { /* ignore */ }
        return next;
      });
    }
  }, [location.pathname, navCategories]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_COLLAPSED_KEY, String(isCollapsed));
    } catch { /* ignore */ }
  }, [isCollapsed]);

  const toggleSection = (id: string) => {
    setOpenSections((prev) => {
      const next = { ...prev, [id]: !prev[id] };
      try {
        localStorage.setItem(STORAGE_SECTIONS_KEY, JSON.stringify(next));
      } catch { /* ignore */ }
      return next;
    });
  };

  const canOpenSettings =
    user && ([UserRole.SUPER_OWNER, UserRole.OWNER] as UserRole[]).includes(user.role);

  const userInitials = (user?.name || 'User')
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() || '')
    .join('');

  const sidebarContent = (isDrawer: boolean) => {
    const compact = !isDrawer && isCollapsed;
    return (
      <div
        className={`flex flex-col bg-[#FBFBFD]/90 backdrop-blur-2xl border-r border-black/[0.07] h-full transition-all duration-200 select-none ${
          compact ? 'w-[72px]' : 'w-64'
        }`}
      >
        {/* Top brand bar */}
        <div className="flex items-center justify-between h-16 px-3.5 border-b border-black/[0.05] shrink-0">
          {!compact && (
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-maroon to-saffron text-white flex items-center justify-center font-bold text-xs shadow-apple-sm shrink-0">
                R
              </div>
              <div className="min-w-0">
                <p className="text-[17px] font-bold tracking-tight text-[#1D1D1F] truncate leading-tight">
                  Resto<span className="text-saffron">OS</span>
                </p>
                <p className="text-[11px] font-semibold text-gray-500 truncate leading-tight">
                  BhojanTech Cloud
                </p>
              </div>
            </div>
          )}
          {isDrawer ? (
            <button
              type="button"
              onClick={onCloseMobile}
              className="p-1.5 text-gray-400 hover:text-gray-700 hover:bg-black/[0.05] rounded-lg ml-auto transition-colors"
              aria-label="Close navigation menu"
            >
              <X size={18} />
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setIsCollapsed((v) => !v)}
              className={`p-1.5 text-gray-400 hover:text-gray-700 hover:bg-black/[0.05] rounded-lg transition-colors ${
                compact ? 'mx-auto' : ''
              }`}
              title={compact ? 'Expand sidebar' : 'Collapse sidebar'}
              aria-label={compact ? 'Expand sidebar' : 'Collapse sidebar'}
            >
              {compact ? <PanelLeftOpen size={17} /> : <PanelLeftClose size={17} />}
            </button>
          )}
        </div>

        {/* Quick Search Trigger */}
        {onOpenCommandPalette && (
          <div className="px-3 pt-3 pb-1 shrink-0">
            <button
              type="button"
              onClick={() => {
                onCloseMobile?.();
                onOpenCommandPalette();
              }}
              title="Spotlight Search (Cmd+K / Ctrl+K)"
              className={`w-full flex items-center gap-2 rounded-xl bg-black/[0.04] hover:bg-black/[0.07] text-gray-600 hover:text-[#1D1D1F] border border-black/[0.05] transition-colors px-3 py-2 text-[13px] font-semibold ${
                compact ? 'justify-center' : 'justify-between'
              }`}
            >
              <span className="flex items-center gap-2">
                <Search size={15} className="shrink-0 text-gray-500" />
                {!compact && <span>Quick Jump…</span>}
              </span>
              {!compact && (
                <kbd className="text-[11px] font-mono font-semibold bg-white text-gray-500 px-1.5 py-0.5 rounded-md border border-black/[0.08] shadow-[0_1px_1px_rgba(0,0,0,0.04)]">
                  ⌘K
                </kbd>
              )}
            </button>
          </div>
        )}

        {/* Categorized Navigation */}
        <div className="flex-1 overflow-y-auto px-2.5 py-3 space-y-3.5">
          {navCategories.map((category) => {
            const isSectionOpen = compact || openSections[category.id] !== false;
            return (
              <div key={category.id}>
                {!compact ? (
                  <button
                    type="button"
                    onClick={() => toggleSection(category.id)}
                    className="w-full flex items-center justify-between px-2.5 py-1.5 text-xs font-bold uppercase tracking-[0.06em] text-gray-500 hover:text-[#1D1D1F] rounded-lg hover:bg-black/[0.03] transition-colors"
                  >
                    <span>{category.label}</span>
                    <span className="flex items-center gap-1.5">
                      {!isSectionOpen && (
                        <span className="text-[11px] font-bold text-gray-400 bg-black/[0.05] px-1.5 py-0.2 rounded-full tabular-nums">
                          {category.items.length}
                        </span>
                      )}
                      {isSectionOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                    </span>
                  </button>
                ) : (
                  <div className="border-t border-black/[0.06] my-1.5" />
                )}

                {isSectionOpen && (
                  <nav className="mt-1 space-y-0.5">
                    {category.items.map((item) => (
                      <NavLink
                        key={item.to}
                        to={item.to}
                        end={item.to === '/'}
                        draggable={false}
                        onClick={() => {
                          if (isDrawer) onCloseMobile?.();
                        }}
                        title={compact ? item.name : undefined}
                        className={({ isActive }) =>
                          `group flex items-center cursor-pointer ${
                            compact ? 'justify-center px-2 py-2.5' : 'px-3 py-2'
                          } text-[14.5px] rounded-xl transition-all duration-150 ${
                            isActive
                              ? 'bg-maroon/[0.1] text-maroon font-bold'
                              : 'text-[#2C2C2E] font-semibold hover:bg-black/[0.05] hover:text-[#1D1D1F]'
                          }`
                        }
                      >
                        {({ isActive }) => (
                          <>
                            <item.icon
                              className={`${compact ? '' : 'mr-2.5'} flex-shrink-0 h-[18px] w-[18px] transition-colors ${
                                isActive ? 'text-maroon' : 'text-gray-500 group-hover:text-gray-700'
                              }`}
                              aria-hidden="true"
                            />
                            {!compact && <span className="truncate">{item.name}</span>}
                          </>
                        )}
                      </NavLink>
                    ))}
                  </nav>
                )}
              </div>
            );
          })}
        </div>

        {/* User Footer */}
        <div className="p-3 bg-white/50 shrink-0 border-t border-black/[0.06]">
          {!compact && (
            <div className="flex items-center gap-2.5 px-1.5 mb-2.5">
              <div className="w-8 h-8 rounded-full bg-maroon/10 text-maroon flex items-center justify-center text-xs font-bold shrink-0">
                {userInitials}
              </div>
              <div className="min-w-0">
                <p className="text-sm font-bold text-[#1D1D1F] truncate leading-tight">
                  {user?.name || 'User'}
                </p>
                <p className="text-xs font-semibold text-gray-500 truncate leading-tight">
                  {String(user?.role || '').replace(/_/g, ' ')}
                </p>
              </div>
            </div>
          )}

          {canOpenSettings && (
            <NavLink
              to="/settings"
              draggable={false}
              onClick={() => {
                if (isDrawer) onCloseMobile?.();
              }}
              title={compact ? 'Global Settings' : undefined}
              className={({ isActive }) =>
                `flex w-full items-center cursor-pointer ${
                  compact ? 'justify-center px-2 py-2.5' : 'px-3 py-2'
                } mb-1 text-[14.5px] rounded-xl transition-colors ${
                  isActive
                    ? 'bg-maroon/[0.1] text-maroon font-bold'
                    : 'text-[#2C2C2E] font-semibold hover:bg-black/[0.05] hover:text-[#1D1D1F]'
                }`
              }
            >
              <Settings className={`${compact ? '' : 'mr-2.5'} h-[18px] w-[18px] opacity-80`} />
              {!compact && <span>Global Settings</span>}
            </NavLink>
          )}

          <button
            type="button"
            onClick={logout}
            title={compact ? 'Logout' : undefined}
            className={`flex w-full items-center ${
              compact ? 'justify-center px-2 py-2.5' : 'px-3 py-2'
            } text-[14.5px] font-semibold text-gray-600 rounded-xl hover:bg-rose-50 hover:text-rose-600 transition-colors`}
          >
            <LogOut className={`${compact ? '' : 'mr-2.5'} h-[18px] w-[18px] opacity-80`} />
            {!compact && <span>Logout</span>}
          </button>
        </div>
      </div>
    );
  };

  return (
    <>
      {/* Desktop persistent sidebar */}
      <aside className="hidden lg:block h-full shrink-0 relative z-20">{sidebarContent(false)}</aside>

      {/* Mobile / Tablet slide-over drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-black/50 backdrop-blur-[1px]"
            onClick={onCloseMobile}
          />
          <aside className="relative z-10 h-full shadow-2xl">{sidebarContent(true)}</aside>
        </div>
      )}
    </>
  );
}
