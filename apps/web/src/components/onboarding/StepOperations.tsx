import React from 'react';
import { CheckCircle2 } from 'lucide-react';
import { BasicsFormState, LoyaltyFormState, OperationsFormState } from './types';

interface StepOperationsProps {
  value: OperationsFormState;
  onChange: (next: OperationsFormState) => void;
  summary: {
    basics: BasicsFormState;
    tablesCount: number;
    categoriesCount: number;
    itemsCount: number;
    loyalty: LoyaltyFormState;
    integrationsCount: number;
  };
}

export default function StepOperations({
  value,
  onChange,
  summary,
}: StepOperationsProps) {
  const update = <K extends keyof OperationsFormState>(key: K, val: OperationsFormState[K]) => {
    onChange({ ...value, [key]: val });
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-semibold text-[#1D1D1F] tracking-tight">
          Billing, Printing & Operations
        </h2>
        <p className="text-sm text-gray-500 mt-1">
          Set your counter UPI ID, thermal printer name, and daily order auto-close schedule, then review and launch your workspace.
        </p>
      </div>

      {/* Payments & Printer */}
      <div className="p-4 rounded-xl border border-gray-200 bg-white space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-medium text-gray-700 mb-1">
              Merchant UPI ID <span className="text-gray-400 font-normal">(optional — prints QR on bills)</span>
            </label>
            <input
              type="text"
              value={value.upiId}
              onChange={(e) => update('upiId', e.target.value)}
              placeholder="e.g. spicegarden@okicici"
              className="w-full px-3.5 py-2 text-sm bg-white border border-gray-300 rounded-lg focus:outline-none focus:border-maroon"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-gray-700 mb-1">
              Thermal Printer Name <span className="text-gray-400 font-normal">(optional)</span>
            </label>
            <input
              type="text"
              value={value.printerName}
              onChange={(e) => update('printerName', e.target.value)}
              placeholder="e.g. EPSON TM-T82"
              className="w-full px-3.5 py-2 text-sm bg-white border border-gray-300 rounded-lg focus:outline-none focus:border-maroon"
            />
          </div>
        </div>

        <label className="flex items-start gap-3 pt-2 border-t border-gray-100 cursor-pointer">
          <input
            type="checkbox"
            checked={value.gstLineLevelDiscountAllocation}
            onChange={(e) => update('gstLineLevelDiscountAllocation', e.target.checked)}
            className="mt-0.5 rounded border-gray-300 text-maroon focus:ring-maroon"
          />
          <div>
            <div className="text-sm font-medium text-gray-900">
              Line-level GST discount allocation
            </div>
            <div className="text-xs text-gray-500">
              Proportionally split bill discounts across each dish&apos;s tax slab before computing GST.
            </div>
          </div>
        </label>
      </div>

      {/* EOD Auto-close */}
      <div className="p-4 rounded-xl border border-gray-200 bg-white space-y-4">
        <div className="flex items-center justify-between gap-4">
          <div>
            <div className="text-sm font-medium text-gray-900">Automatic End-of-Day Order Close</div>
            <div className="text-xs text-gray-500">
              Automatically close forgotten open tables & stale KOTs after store closing hours.
            </div>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={value.autoCloseEnabled}
            onClick={() => update('autoCloseEnabled', !value.autoCloseEnabled)}
            className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors ${
              value.autoCloseEnabled ? 'bg-maroon' : 'bg-gray-200'
            }`}
          >
            <span
              className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform ${
                value.autoCloseEnabled ? 'translate-x-5' : 'translate-x-0'
              }`}
            />
          </button>
        </div>

        {value.autoCloseEnabled && (
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2 border-t border-gray-100">
            <div>
              <label className="block text-xs text-gray-600 mb-1">Store Close Time (24h)</label>
              <input
                type="time"
                value={value.storeCloseTime}
                onChange={(e) => update('storeCloseTime', e.target.value)}
                className="w-full px-3 py-2 text-sm bg-white border border-gray-300 rounded-lg focus:outline-none focus:border-maroon"
              />
            </div>
            <div>
              <label className="block text-xs text-gray-600 mb-1">Min Order Age (hrs)</label>
              <input
                type="number"
                min={0}
                max={24}
                step={0.5}
                value={value.firstSweepMinAgeHours}
                onChange={(e) =>
                  update('firstSweepMinAgeHours', Math.max(0, Math.min(24, Number(e.target.value) || 0)))
                }
                className="w-full px-3 py-2 text-sm bg-white border border-gray-300 rounded-lg focus:outline-none focus:border-maroon"
              />
            </div>
            <div>
              <label className="block text-xs text-gray-600 mb-1">Final Cleanup Time</label>
              <input
                type="time"
                value={value.finalSweepTime}
                onChange={(e) => update('finalSweepTime', e.target.value)}
                className="w-full px-3 py-2 text-sm bg-white border border-gray-300 rounded-lg focus:outline-none focus:border-maroon"
              />
            </div>
          </div>
        )}
      </div>

      {/* Launch Readiness Summary */}
      <div className="p-4 rounded-xl bg-gray-50 border border-gray-200 space-y-2.5">
        <div className="text-xs font-semibold text-gray-700 uppercase tracking-wider">
          Setup Summary
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs text-gray-700">
          <div className="flex items-center gap-2">
            <CheckCircle2 size={14} className="text-emerald-600 shrink-0" />
            <span>
              <strong>Outlet:</strong> {summary.basics.name || 'Configured'} ({summary.basics.businessType})
            </span>
          </div>
          <div className="flex items-center gap-2">
            <CheckCircle2 size={14} className={summary.tablesCount > 0 ? 'text-emerald-600 shrink-0' : 'text-gray-400 shrink-0'} />
            <span>
              <strong>Tables:</strong> {summary.tablesCount > 0 ? `${summary.tablesCount} configured` : 'Takeaway / skipped'}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <CheckCircle2 size={14} className={summary.itemsCount > 0 ? 'text-emerald-600 shrink-0' : 'text-gray-400 shrink-0'} />
            <span>
              <strong>Menu:</strong> {summary.categoriesCount} categories, {summary.itemsCount} dishes
            </span>
          </div>
          <div className="flex items-center gap-2">
            <CheckCircle2 size={14} className={summary.loyalty.isEnabled ? 'text-emerald-600 shrink-0' : 'text-gray-400 shrink-0'} />
            <span>
              <strong>Loyalty Club:</strong> {summary.loyalty.isEnabled ? summary.loyalty.programName : 'Disabled by default'}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <CheckCircle2 size={14} className={summary.integrationsCount > 0 ? 'text-emerald-600 shrink-0' : 'text-gray-400 shrink-0'} />
            <span>
              <strong>Integrations:</strong> {summary.integrationsCount > 0 ? `${summary.integrationsCount} connected` : 'None yet (optional)'}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
