import React, { useEffect, useState } from 'react';
import { NavLink } from 'react-router-dom';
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
import { getFilteredNavCategories } from '../config/navigation';

interface SidebarProps {
  mobileOpen?: boolean;
  onCloseMobile?: () => void;
  onOpenCommandPalette?: () => void;
}

const STORAGE_COLLAPSED_KEY = 'resto_sidebar_collapsed';
const STORAGE_SECTIONS_KEY = 'resto_sidebar_sections';

export default function Sidebar({
  mobileOpen = false,
  onCloseMobile,
  onOpenCommandPalette,
}: SidebarProps) {
  const { user, logout } = useAuth();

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
    return {
      operations: true,
      catalog: true,
      crm: true,
      finance: true,
      admin: true,
    };
  });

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

  const navCategories = getFilteredNavCategories(user);
  const canOpenSettings =
    user && ([UserRole.SUPER_OWNER, UserRole.OWNER] as UserRole[]).includes(user.role);

  const sidebarContent = (isDrawer: boolean) => {
    const compact = !isDrawer && isCollapsed;
    return (
      <div
        className={`flex flex-col bg-maroon h-full transition-all duration-200 select-none ${
          compact ? 'w-[72px]' : 'w-64'
        }`}
      >
        {/* Top brand bar */}
        <div className="flex items-center justify-between h-16 px-3.5 bg-black/15 shrink-0">
          {!compact && (
            <span className="text-white font-black text-base tracking-wider truncate">
              RESTAURANT OS
            </span>
          )}
          {isDrawer ? (
            <button
              type="button"
              onClick={onCloseMobile}
              className="p-1.5 text-cream hover:text-white hover:bg-white/10 rounded-lg ml-auto"
              aria-label="Close navigation menu"
            >
              <X size={20} />
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setIsCollapsed((v) => !v)}
              className={`p-1.5 text-cream hover:text-white hover:bg-white/10 rounded-lg ${
                compact ? 'mx-auto' : ''
              }`}
              title={compact ? 'Expand sidebar' : 'Collapse sidebar'}
              aria-label={compact ? 'Expand sidebar' : 'Collapse sidebar'}
            >
              {compact ? <PanelLeftOpen size={18} /> : <PanelLeftClose size={18} />}
            </button>
          )}
        </div>

        {/* Quick Search Trigger */}
        {onOpenCommandPalette && (
          <div className="px-2.5 pt-3 pb-1 shrink-0">
            <button
              type="button"
              onClick={() => {
                onCloseMobile?.();
                onOpenCommandPalette();
              }}
              title="Quick Navigation (Cmd+K / Ctrl+K)"
              className={`w-full flex items-center gap-2 rounded-lg bg-black/20 hover:bg-black/30 text-cream/90 hover:text-white transition-colors px-2.5 py-2 text-xs font-medium ${
                compact ? 'justify-center' : 'justify-between'
              }`}
            >
              <span className="flex items-center gap-2">
                <Search size={14} className="shrink-0" />
                {!compact && <span>Quick Jump…</span>}
              </span>
              {!compact && (
                <kbd className="text-[10px] font-mono bg-white/15 px-1.5 py-0.5 rounded">⌘K</kbd>
              )}
            </button>
          </div>
        )}

        {/* Categorized Navigation */}
        <div className="flex-1 overflow-y-auto px-2 py-2 space-y-3">
          {navCategories.map((category) => {
            const isSectionOpen = compact || openSections[category.id] !== false;
            return (
              <div key={category.id}>
                {!compact ? (
                  <button
                    type="button"
                    onClick={() => toggleSection(category.id)}
                    className="w-full flex items-center justify-between px-2 py-1 text-[11px] font-bold uppercase tracking-wider text-cream/65 hover:text-white transition-colors"
                  >
                    <span>{category.label}</span>
                    {isSectionOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                  </button>
                ) : (
                  <div className="border-t border-white/10 my-1" />
                )}

                {isSectionOpen && (
                  <nav className="mt-1 space-y-0.5">
                    {category.items.map((item) => (
                      <NavLink
                        key={item.to}
                        to={item.to}
                        end={item.to === '/'}
                        onClick={() => isDrawer && onCloseMobile?.()}
                        title={compact ? item.name : undefined}
                        className={({ isActive }) =>
                          `group flex items-center ${
                            compact ? 'justify-center px-2 py-2.5' : 'px-2.5 py-2'
                          } text-sm font-medium rounded-lg transition-colors ${
                            isActive
                              ? 'bg-saffron text-white shadow-sm'
                              : 'text-cream hover:bg-saffron/85 hover:text-white'
                          }`
                        }
                      >
                        <item.icon
                          className={`${compact ? '' : 'mr-3'} flex-shrink-0 h-[18px] w-[18px]`}
                          aria-hidden="true"
                        />
                        {!compact && <span className="truncate">{item.name}</span>}
                      </NavLink>
                    ))}
                  </nav>
                )}
              </div>
            );
          })}
        </div>

        {/* User Footer */}
        <div className="p-3 bg-black/15 shrink-0 border-t border-white/10">
          {!compact && (
            <div className="px-2 mb-3">
              <p className="text-sm font-semibold text-white truncate">{user?.name || 'User'}</p>
              <p className="text-[11px] font-medium text-cream/70 truncate">{user?.role}</p>
            </div>
          )}

          {canOpenSettings && (
            <NavLink
              to="/settings"
              onClick={() => isDrawer && onCloseMobile?.()}
              title={compact ? 'Global Settings' : undefined}
              className={({ isActive }) =>
                `flex w-full items-center ${
                  compact ? 'justify-center px-2 py-2.5' : 'px-2.5 py-2'
                } mb-1.5 text-sm font-medium rounded-lg transition-colors ${
                  isActive ? 'bg-saffron text-white' : 'text-cream hover:bg-saffron hover:text-white'
                }`
              }
            >
              <Settings className={`${compact ? '' : 'mr-3'} h-[18px] w-[18px]`} />
              {!compact && <span>Global Settings</span>}
            </NavLink>
          )}

          <button
            type="button"
            onClick={logout}
            title={compact ? 'Logout' : undefined}
            className={`flex w-full items-center ${
              compact ? 'justify-center px-2 py-2.5' : 'px-2.5 py-2'
            } text-sm font-medium text-cream rounded-lg hover:bg-saffron hover:text-white transition-colors`}
          >
            <LogOut className={`${compact ? '' : 'mr-3'} h-[18px] w-[18px]`} />
            {!compact && <span>Logout</span>}
          </button>
        </div>
      </div>
    );
  };

  return (
    <>
      {/* Desktop persistent sidebar */}
      <aside className="hidden lg:block h-full shrink-0">{sidebarContent(false)}</aside>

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
