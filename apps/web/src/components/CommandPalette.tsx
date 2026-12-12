import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Search, Settings, X, ArrowRight } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { UserRole } from '@restaurant/types';
import { getFilteredNavCategories } from '../config/navigation';

interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
}

export default function CommandPalette({ open, onClose }: CommandPaletteProps) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  const allEntries = useMemo(() => {
    const categories = getFilteredNavCategories(user);
    const flat = categories.flatMap((cat) =>
      cat.items.map((item) => ({
        name: item.name,
        to: item.to,
        category: cat.label,
        icon: item.icon,
        keywords: `${item.name} ${cat.label} ${item.keywords || ''}`.toLowerCase(),
      }))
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
  }, [user]);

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
      className="fixed inset-0 z-[9990] bg-black/50 backdrop-blur-[1px] flex items-start justify-center pt-[12vh] px-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg bg-white rounded-2xl shadow-2xl border border-gray-200 overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-3 px-4 py-3.5 border-b border-gray-100">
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
            placeholder="Jump to page… (POS, KDS, Tables, GST, Staff)"
            className="flex-1 text-sm text-gray-900 placeholder-gray-400 border-0 outline-none focus:ring-0 bg-transparent"
          />
          <button
            type="button"
            onClick={onClose}
            className="text-gray-400 hover:text-gray-600 p-1 rounded"
            aria-label="Close quick navigation"
          >
            <X size={16} />
          </button>
        </div>

        <div className="max-h-80 overflow-y-auto divide-y divide-gray-50 p-1.5">
          {filtered.length === 0 ? (
            <div className="py-10 text-center text-sm text-gray-400">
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
                  className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-left transition-colors ${
                    isSelected ? 'bg-maroon text-white' : 'text-gray-800 hover:bg-gray-50'
                  }`}
                >
                  <Icon size={17} className={isSelected ? 'text-saffron' : 'text-gray-400'} />
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-semibold truncate">{entry.name}</p>
                    <p className={`text-[11px] truncate ${isSelected ? 'text-white/75' : 'text-gray-400'}`}>
                      {entry.category} · {entry.to}
                    </p>
                  </div>
                  <ArrowRight size={14} className={isSelected ? 'text-white' : 'text-gray-300'} />
                </button>
              );
            })
          )}
        </div>

        <div className="px-4 py-2 bg-gray-50 border-t border-gray-100 flex items-center justify-between text-[11px] text-gray-400">
          <span>↑↓ Navigate · Enter Open · Esc Close</span>
          <span className="font-mono">Ctrl / Cmd + K</span>
        </div>
      </div>
    </div>
  );
}
