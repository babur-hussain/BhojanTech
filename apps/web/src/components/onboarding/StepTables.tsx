import React, { useState } from 'react';
import { Plus, Trash2, Loader2 } from 'lucide-react';
import { api } from '../../utils/api';
import { toast } from '../../utils/feedback';

export interface OnboardingTableItem {
  _id: string;
  number: string;
  capacity: number;
}

interface StepTablesProps {
  tables: OnboardingTableItem[];
  onTablesChange: (next: OnboardingTableItem[]) => void;
}

export default function StepTables({ tables, onTablesChange }: StepTablesProps) {
  const [bulkCount, setBulkCount] = useState('8');
  const [bulkCapacity, setBulkCapacity] = useState('4');
  const [singleNumber, setSingleNumber] = useState('');
  const [singleCapacity, setSingleCapacity] = useState('4');
  const [busy, setBusy] = useState(false);

  const handleBulkGenerate = async (countInput?: number) => {
    const count = countInput ?? (parseInt(bulkCount, 10) || 0);
    const cap = Math.max(1, parseInt(bulkCapacity, 10) || 4);
    if (count < 1 || count > 60) {
      toast.warning('Enter between 1 and 60 tables to generate.');
      return;
    }

    setBusy(true);
    try {
      const existingNums = new Set(tables.map((t) => String(t.number).trim()));
      const created: OnboardingTableItem[] = [];

      for (let i = 1; i <= count; i++) {
        const label = String(i);
        if (existingNums.has(label)) continue;
        const res = await api.post('/tables', { number: label, capacity: cap });
        created.push(res.data);
      }

      if (created.length > 0) {
        onTablesChange([...tables, ...created]);
        toast.success(`Added ${created.length} table${created.length > 1 ? 's' : ''}`);
      } else {
        toast.info('Those table numbers already exist.');
      }
    } catch (err: any) {
      toast.error(err?.response?.data?.error || 'Could not create tables');
    } finally {
      setBusy(false);
    }
  };

  const handleAddSingle = async (e: React.FormEvent) => {
    e.preventDefault();
    const num = singleNumber.trim();
    if (!num) return;
    if (tables.some((t) => String(t.number).toLowerCase() === num.toLowerCase())) {
      toast.warning(`Table "${num}" already exists`);
      return;
    }

    setBusy(true);
    try {
      const res = await api.post('/tables', {
        number: num,
        capacity: Math.max(1, parseInt(singleCapacity, 10) || 4),
      });
      onTablesChange([...tables, res.data]);
      setSingleNumber('');
    } catch (err: any) {
      toast.error(err?.response?.data?.error || 'Failed to add table');
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async (id: string) => {
    setBusy(true);
    try {
      await api.delete(`/tables/${id}`);
      onTablesChange(tables.filter((t) => t._id !== id));
    } catch {
      toast.error('Could not remove table');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-semibold text-[#1D1D1F] tracking-tight">
          Configure floor tables
        </h2>
        <p className="text-sm text-gray-500 mt-1">
          Set up dine-in tables in seconds, or skip this step if you only run takeaway, counter billing, or delivery.
        </p>
      </div>

      {/* Quick Presets */}
      <div className="p-4 rounded-xl bg-gray-50 border border-gray-200/80 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-semibold text-gray-700 uppercase tracking-wider">
            Quick Setup
          </span>
          <div className="flex flex-wrap gap-2">
            {[4, 8, 12, 20].map((preset) => (
              <button
                key={preset}
                type="button"
                disabled={busy}
                onClick={() => handleBulkGenerate(preset)}
                className="px-3 py-1.5 text-xs font-medium bg-white hover:bg-gray-100 text-gray-800 border border-gray-300 rounded-lg transition-colors disabled:opacity-50"
              >
                + {preset} Tables
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1">
          <div>
            <label className="block text-xs text-gray-600 mb-1">Number of tables</label>
            <input
              type="number"
              min={1}
              max={60}
              value={bulkCount}
              onChange={(e) => setBulkCount(e.target.value)}
              className="w-full px-3 py-2 text-sm bg-white border border-gray-300 rounded-lg focus:outline-none focus:border-maroon"
            />
          </div>
          <div>
            <label className="block text-xs text-gray-600 mb-1">Default seats per table</label>
            <input
              type="number"
              min={1}
              max={24}
              value={bulkCapacity}
              onChange={(e) => setBulkCapacity(e.target.value)}
              className="w-full px-3 py-2 text-sm bg-white border border-gray-300 rounded-lg focus:outline-none focus:border-maroon"
            />
          </div>
          <div className="flex items-end">
            <button
              type="button"
              disabled={busy}
              onClick={() => handleBulkGenerate()}
              className="w-full inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-sm font-medium text-white bg-maroon hover:bg-maroon/90 rounded-lg transition-colors disabled:opacity-50"
            >
              {busy ? <Loader2 size={14} className="animate-spin" /> : <Plus size={14} />}
              Generate Tables
            </button>
          </div>
        </div>
      </div>

      {/* Add Individual Table */}
      <form onSubmit={handleAddSingle} className="flex flex-wrap items-end gap-3">
        <div className="flex-1 min-w-[160px]">
          <label className="block text-xs font-medium text-gray-700 mb-1">
            Add custom table / booth
          </label>
          <input
            type="text"
            value={singleNumber}
            onChange={(e) => setSingleNumber(e.target.value)}
            placeholder="e.g. Patio-1, VIP, T1"
            className="w-full px-3.5 py-2 text-sm bg-white border border-gray-300 rounded-lg focus:outline-none focus:border-maroon"
          />
        </div>
        <div className="w-28">
          <label className="block text-xs font-medium text-gray-700 mb-1">Seats</label>
          <input
            type="number"
            min={1}
            max={30}
            value={singleCapacity}
            onChange={(e) => setSingleCapacity(e.target.value)}
            className="w-full px-3 py-2 text-sm bg-white border border-gray-300 rounded-lg focus:outline-none focus:border-maroon"
          />
        </div>
        <button
          type="submit"
          disabled={busy || !singleNumber.trim()}
          className="px-4 py-2 text-sm font-medium text-gray-800 bg-white hover:bg-gray-50 border border-gray-300 rounded-lg transition-colors disabled:opacity-50"
        >
          Add Table
        </button>
      </form>

      {/* Current Tables Grid */}
      <div>
        <div className="flex items-center justify-between mb-2.5">
          <h3 className="text-xs font-semibold text-gray-600 uppercase tracking-wider">
            Configured Tables ({tables.length})
          </h3>
        </div>

        {tables.length === 0 ? (
          <div className="p-6 text-center rounded-xl border border-dashed border-gray-300 text-sm text-gray-500">
            No tables added yet. Generate tables above or continue without tables.
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-5 gap-2.5 max-h-60 overflow-y-auto pr-1">
            {tables.map((t) => (
              <div
                key={t._id}
                className="flex items-center justify-between px-3 py-2 rounded-lg border border-gray-200 bg-white text-sm"
              >
                <div className="min-w-0">
                  <div className="font-medium text-gray-900 truncate">Table {t.number}</div>
                  <div className="text-[11px] text-gray-500">{t.capacity} seats</div>
                </div>
                <button
                  type="button"
                  onClick={() => handleDelete(t._id)}
                  disabled={busy}
                  className="p-1 text-gray-400 hover:text-red-600 rounded transition-colors"
                  aria-label={`Delete table ${t.number}`}
                >
                  <Trash2 size={14} />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
