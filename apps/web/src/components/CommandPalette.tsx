import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Search, Settings, X, ArrowRight } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { UserRole } from '@restaurant/types';
import { getFilteredNavCategories } from '../config/navigation';
import { useGlobalSettingsStore } from '../store/globalSettingsStore';

interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
}

export default function CommandPalette({ open, onClose }: CommandPaletteProps) {
  const { user } = useAuth();
  const programName = useGlobalSettingsStore((s) => s.programName);
  const navigate = useNavigate();
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  const allEntries = useMemo(() => {
    const categories = getFilteredNavCategories(user);
    const flat = categories.flatMap((cat) =>
      cat.items.map((item) => {
        const displayName = item.to === '/loyalty-club' ? programName || item.name : item.name;
        return {
          name: displayName,
          to: item.to,
          category: cat.label,
          icon: item.icon,
          keywords: `${displayName} ${item.name} ${cat.label} ${item.keywords || ''}`.toLowerCase(),
        };
      })
    );
    if (user && (user.role === UserRole.SUPER_OWNER || user.role === UserRole.OWNER)) {
      flat.push({
        name: 'Global Settings',
        to: '/settings',
        category: 'Administration',
        icon: Settings,
        keywords: 'global settings qz tray printer upi fssai gstin',
      });
    }
    return flat;
  }, [user, programName]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return allEntries;
    return allEntries.filter((e) => e.keywords.includes(q));
  }, [allEntries, query]);

  useEffect(() => {
    if (open) {
      setQuery('');
      setActiveIndex(0);
      setTimeout(() => inputRef.current?.focus(), 10);
    }
  }, [open]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  if (!open) return null;

  const handleSelect = (to: string) => {
    onClose();
    navigate(to);
  };

  return (
    <div
      className="fixed inset-0 z-[9990] bg-black/25 backdrop-blur-sm flex items-start justify-center pt-[8dvh] sm:pt-[13vh] px-3 sm:px-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg bg-white/95 backdrop-blur-2xl rounded-2xl shadow-apple-float ring-1 ring-black/[0.08] overflow-hidden animate-fadeIn max-h-[80dvh] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-3 px-4 py-3.5 border-b border-black/[0.06]">
          <Search size={18} className="text-gray-400 shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.preventDefault();
                onClose();
              } else if (e.key === 'ArrowDown') {
                e.preventDefault();
                setActiveIndex((i) => Math.min(i + 1, Math.max(0, filtered.length - 1)));
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setActiveIndex((i) => Math.max(i - 1, 0));
              } else if (e.key === 'Enter' && filtered[activeIndex]) {
                e.preventDefault();
                handleSelect(filtered[activeIndex].to);
              }
            }}
            placeholder="Spotlight Search — pages, POS, KDS, tables, GST…"
            className="flex-1 text-[15px] text-[#1D1D1F] placeholder-gray-400 border-0 outline-none focus:ring-0 bg-transparent"
          />
          <button
            type="button"
            onClick={onClose}
            className="text-gray-400 hover:text-gray-700 p-1 rounded-lg hover:bg-black/[0.05] transition-colors"
            aria-label="Close quick navigation"
          >
            <X size={16} />
          </button>
        </div>

        <div className="max-h-80 overflow-y-auto p-2 space-y-0.5">
          {filtered.length === 0 ? (
            <div className="py-12 text-center text-sm text-gray-400">
              No matching pages for “{query}”
            </div>
          ) : (
            filtered.map((entry, idx) => {
              const Icon = entry.icon;
              const isSelected = idx === activeIndex;
              return (
                <button
                  key={entry.to}
                  type="button"
                  onMouseEnter={() => setActiveIndex(idx)}
                  onClick={() => handleSelect(entry.to)}
                  className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-left transition-colors ${
                    isSelected
                      ? 'bg-maroon/[0.09] text-maroon'
                      : 'text-[#1D1D1F] hover:bg-black/[0.04]'
                  }`}
                >
                  <span
                    className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 transition-colors ${
                      isSelected
                        ? 'bg-maroon text-white shadow-apple-sm'
                        : 'bg-black/[0.04] text-gray-500'
                    }`}
                  >
                    <Icon size={16} />
                  </span>
                  <div className="flex-1 min-w-0">
                    <p className="text-[15px] font-bold truncate">{entry.name}</p>
                    <p className={`text-xs font-medium truncate ${isSelected ? 'text-maroon/75' : 'text-gray-500'}`}>
                      {entry.category} · {entry.to}
                    </p>
                  </div>
                  <ArrowRight
                    size={14}
                    className={isSelected ? 'text-maroon' : 'text-gray-300 opacity-0 group-hover:opacity-100'}
                  />
                </button>
              );
            })
          )}
        </div>

        <div className="px-4 py-2.5 bg-black/[0.025] border-t border-black/[0.05] flex items-center justify-between text-[11px] text-gray-400">
          <span>↑↓ Navigate · ↵ Open · Esc Close</span>
          <span className="font-mono bg-white px-1.5 py-0.5 rounded border border-black/[0.06] text-gray-500">
            ⌘K
          </span>
        </div>
      </div>
    </div>
  );
}
