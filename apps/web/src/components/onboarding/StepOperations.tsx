import React, { useState } from 'react';
import {
  CheckCircle2,
  Download,
  ExternalLink,
  Loader2,
  Printer,
  RefreshCw,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { useQZTray } from '../../hooks/useQZTray';
import { printTestReceipt } from '../../utils/thermalPrint';
import { toast } from '../../utils/feedback';
import { useCurrency } from '../../context/CurrencyContext';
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
  const { taxConfig } = useCurrency();
  const {
    qzConnected,
    checking: qzChecking,
    printers,
    discovering,
    kitchenPrinter,
    checkStatus,
    discoverPrinters,
    setKitchenPrinter,
  } = useQZTray();

  const [testingPrint, setTestingPrint] = useState(false);

  const update = <K extends keyof OperationsFormState>(key: K, val: OperationsFormState[K]) => {
    onChange({ ...value, [key]: val });
  };

  const handlePrinterNameChange = (name: string) => {
    update('printerName', name);
    try {
      if (name.trim()) {
        localStorage.setItem('qz_receipt_printer', name.trim());
      } else {
        localStorage.removeItem('qz_receipt_printer');
      }
    } catch {
      // Ignore storage failures
    }
  };

  const handleCheckQZ = async () => {
    const ok = await checkStatus(true);
    if (ok) {
      toast.success('QZ Tray is connected and ready');
      discoverPrinters();
    } else {
      toast.info('QZ Tray was not detected on this device. Install or start QZ Tray, then retry.');
    }
  };

  const handleTestReceipt = async () => {
    setTestingPrint(true);
    try {
      const ok = await checkStatus(true);
      if (!ok) {
        toast.error('QZ Tray is not running on this computer.');
        return;
      }
      await printTestReceipt(value.printerName || null);
      toast.success('Test receipt sent to printer');
    } catch (err: any) {
      toast.error(err?.message || 'Test print failed');
    } finally {
      setTestingPrint(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-semibold text-[#1D1D1F] tracking-tight">
          Billing, QZ Tray Printing & Operations
        </h2>
        <p className="text-sm text-gray-500 mt-1">
          Set your counter UPI ID, configure silent thermal receipt & KOT printing via QZ Tray, and review your launch summary. Everything here is optional.
        </p>
      </div>

      {/* UPI & GST Allocation */}
      <div className="p-4 rounded-xl border border-gray-200 bg-white space-y-4">
        <div>
          <label className="block text-xs font-medium text-gray-700 mb-1">
            Merchant UPI ID <span className="text-gray-400 font-normal">(optional — prints payment QR on bills)</span>
          </label>
          <input
            type="text"
            value={value.upiId}
            onChange={(e) => update('upiId', e.target.value)}
            placeholder="e.g. spicegarden@okicici"
            className="w-full px-3.5 py-2 text-sm bg-white border border-gray-300 rounded-lg focus:outline-none focus:border-maroon"
          />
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
              Line-level {taxConfig.taxLabel || 'tax'} discount allocation
            </div>
            <div className="text-xs text-gray-500">
              Proportionally split bill discounts across each dish&apos;s tax rate before computing {taxConfig.taxLabel || 'tax'}.
            </div>
          </div>
        </label>
      </div>

      {/* Complete QZ Tray Thermal Printing Setup */}
      <div className="p-4 rounded-xl border border-gray-200 bg-white space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Printer size={16} className="text-maroon" />
            <div>
              <h3 className="text-sm font-semibold text-gray-900">
                Thermal Printing Setup (QZ Tray)
              </h3>
              <p className="text-xs text-gray-500">
                Required only if you want one-click silent printing on thermal receipt & KOT printers.
              </p>
            </div>
          </div>

          <span
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium border ${
              qzChecking
                ? 'bg-amber-50 text-amber-800 border-amber-200'
                : qzConnected
                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                : 'bg-gray-100 text-gray-600 border-gray-200'
            }`}
          >
            {qzChecking ? (
              <Loader2 size={12} className="animate-spin" />
            ) : qzConnected ? (
              <Wifi size={12} />
            ) : (
              <WifiOff size={12} />
            )}
            {qzChecking ? 'Checking...' : qzConnected ? 'QZ Tray Connected' : 'Not Connected'}
          </span>
        </div>

        {/* Certificate Download + Setup Steps */}
        <div className="p-3.5 rounded-lg bg-gray-50 border border-gray-200 space-y-3">
          <div className="text-xs text-gray-700 space-y-1">
            <div className="font-semibold text-gray-900">Quick Setup Guide</div>
            <p>1. Install and launch QZ Tray on this billing PC/Mac.</p>
            <p>
              2. Download <code className="px-1 py-0.5 bg-white border border-gray-200 rounded text-[11px]">override.crt</code> and place it in QZ Tray&apos;s{' '}
              <strong>Resources</strong> folder to allow silent printing without popups.
            </p>
            <p>3. Click Check Connection, then Discover Printers to select your receipt & KOT printers.</p>
          </div>

          <div className="flex flex-wrap gap-2">
            <a
              href="/override.crt"
              download="override.crt"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-maroon hover:bg-maroon/90 rounded-lg transition-colors"
            >
              <Download size={13} />
              Download Certificate (override.crt)
            </a>

            <a
              href="https://qz.io/download/"
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-gray-700 bg-white hover:bg-gray-100 border border-gray-300 rounded-lg transition-colors"
            >
              <ExternalLink size={13} />
              Download QZ Tray App
            </a>

            <button
              type="button"
              onClick={handleCheckQZ}
              disabled={qzChecking}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-gray-800 bg-white hover:bg-gray-100 border border-gray-300 rounded-lg transition-colors disabled:opacity-50"
            >
              <RefreshCw size={13} className={qzChecking ? 'animate-spin' : ''} />
              Check Connection
            </button>

            <button
              type="button"
              onClick={handleTestReceipt}
              disabled={testingPrint || qzChecking}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-gray-800 bg-white hover:bg-gray-100 border border-gray-300 rounded-lg transition-colors disabled:opacity-50"
            >
              {testingPrint ? <Loader2 size={13} className="animate-spin" /> : <Printer size={13} />}
              Test Print
            </button>
          </div>
        </div>

        {/* Printer Discovery & Selection */}
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-gray-700 uppercase tracking-wider">
              Printer Assignment
            </span>
            <button
              type="button"
              onClick={discoverPrinters}
              disabled={discovering}
              className="inline-flex items-center gap-1 text-xs font-medium text-maroon hover:underline disabled:opacity-50"
            >
              <RefreshCw size={12} className={discovering ? 'animate-spin' : ''} />
              {discovering ? 'Scanning printers...' : 'Discover Printers'}
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-gray-600 mb-1">
                Billing / Receipt Printer
              </label>
              {printers.length > 0 && (
                <select
                  value={value.printerName}
                  onChange={(e) => handlePrinterNameChange(e.target.value)}
                  className="w-full mb-1.5 px-3 py-2 text-xs bg-gray-50 border border-gray-300 rounded-lg font-mono focus:outline-none focus:border-maroon"
                >
                  <option value="">-- Select detected printer --</option>
                  {printers.map((p) => (
                    <option key={p} value={p}>
                      {p}
                    </option>
                  ))}
                </select>
              )}
              <input
                type="text"
                value={value.printerName}
                onChange={(e) => handlePrinterNameChange(e.target.value)}
                placeholder="e.g. EPSON TM-T82"
                className="w-full px-3 py-2 text-sm bg-white border border-gray-300 rounded-lg font-mono focus:outline-none focus:border-maroon"
              />
            </div>

            <div>
              <label className="block text-xs text-gray-600 mb-1">
                Kitchen KOT Printer <span className="text-gray-400">(saved on this PC)</span>
              </label>
              {printers.length > 0 && (
                <select
                  value={kitchenPrinter}
                  onChange={(e) => setKitchenPrinter(e.target.value)}
                  className="w-full mb-1.5 px-3 py-2 text-xs bg-gray-50 border border-gray-300 rounded-lg font-mono focus:outline-none focus:border-maroon"
                >
                  <option value="">-- Select kitchen printer --</option>
                  {printers.map((p) => (
                    <option key={p} value={p}>
                      {p}
                    </option>
                  ))}
                </select>
              )}
              <input
                type="text"
                value={kitchenPrinter}
                onChange={(e) => setKitchenPrinter(e.target.value)}
                placeholder="e.g. KOT-80mm (optional)"
                className="w-full px-3 py-2 text-sm bg-white border border-gray-300 rounded-lg font-mono focus:outline-none focus:border-maroon"
              />
            </div>
          </div>
        </div>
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
            <CheckCircle2
              size={14}
              className={summary.tablesCount > 0 ? 'text-emerald-600 shrink-0' : 'text-gray-400 shrink-0'}
            />
            <span>
              <strong>Tables:</strong> {summary.tablesCount > 0 ? `${summary.tablesCount} configured` : 'Takeaway / skipped'}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <CheckCircle2
              size={14}
              className={summary.itemsCount > 0 ? 'text-emerald-600 shrink-0' : 'text-gray-400 shrink-0'}
            />
            <span>
              <strong>Menu:</strong> {summary.categoriesCount} categories, {summary.itemsCount} dishes
            </span>
          </div>
          <div className="flex items-center gap-2">
            <CheckCircle2
              size={14}
              className={summary.loyalty.isEnabled ? 'text-emerald-600 shrink-0' : 'text-gray-400 shrink-0'}
            />
            <span>
              <strong>Loyalty Club:</strong> {summary.loyalty.isEnabled ? summary.loyalty.programName : 'Disabled by default'}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <CheckCircle2
              size={14}
              className={summary.integrationsCount > 0 ? 'text-emerald-600 shrink-0' : 'text-gray-400 shrink-0'}
            />
            <span>
              <strong>Integrations:</strong> {summary.integrationsCount > 0 ? `${summary.integrationsCount} connected` : 'None yet (optional)'}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <CheckCircle2
              size={14}
              className={qzConnected || value.printerName ? 'text-emerald-600 shrink-0' : 'text-gray-400 shrink-0'}
            />
            <span>
              <strong>Printing:</strong> {value.printerName || (qzConnected ? 'QZ Tray ready' : 'Browser print / optional')}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
