import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Copy,
  Link2,
  Printer,
  QrCode,
  RefreshCw,
  Smartphone,
  Unlink,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import { usePrintBridge } from '../context/PrintBridgeContext';
import { useBranchStore } from '../store/branchStore';
import { useAuth } from '../context/AuthContext';
import { toast } from '../utils/feedback';

const QrCodeSvg = lazy(() => import('./QrCodeSvg'));

interface PrintBridgePanelProps {
  compact?: boolean;
  onClose?: () => void;
}

export default function PrintBridgePanel({ compact = false, onClose }: PrintBridgePanelProps) {
  const { user } = useAuth();
  const { branches, selectedBranchId, fetchBranches } = useBranchStore();
  const {
    terminal,
    pairedDevices,
    recentJobs,
    qzConnected,
    printers,
    discovering,
    saving,
    probeQZForPairing,
    setupTerminal,
    rotatePairCode,
    togglePairing,
    unpairDevice,
  } = usePrintBridge();

  const [branchId, setBranchId] = useState<string>('');
  const [printerName, setPrinterName] = useState<string>('');
  const [terminalLabel, setTerminalLabel] = useState<string>('Counter PC');
  const [copied, setCopied] = useState(false);
  const [formDirty, setFormDirty] = useState(false);

  const kitchenPrinter = useMemo(
    () => localStorage.getItem('qz_kitchen_printer') || '',
    []
  );

  useEffect(() => {
    if (branches.length === 0) {
      fetchBranches().catch(() => {});
    }
  }, [branches.length, fetchBranches]);

  const didProbeRef = useRef(false);
  useEffect(() => {
    if (didProbeRef.current) return;
    didProbeRef.current = true;
    if (!qzConnected) {
      probeQZForPairing().catch(() => {});
    }
  }, [qzConnected, probeQZForPairing]);

  useEffect(() => {
    if (terminal) {
      if (!formDirty) {
        setBranchId(terminal.branchId);
        setPrinterName(terminal.printerName || '');
        setTerminalLabel(terminal.terminalLabel || 'Counter PC');
      }
      return;
    }
    const fallbackBranch =
      (selectedBranchId && selectedBranchId !== 'all' ? selectedBranchId : '') ||
      user?.branchId ||
      (branches.length === 1 ? branches[0]._id : '');
    if (fallbackBranch) setBranchId((prev) => prev || fallbackBranch);

    const savedReceipt = localStorage.getItem('qz_receipt_printer') || '';
    if (savedReceipt) {
      setPrinterName((prev) => prev || savedReceipt);
    }
  }, [
    terminal?.id,
    terminal?.branchId,
    terminal?.printerName,
    terminal?.terminalLabel,
    formDirty,
    selectedBranchId,
    user?.branchId,
    branches,
  ]);

  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!branchId) {
      toast.error('Select which branch this counter computer serves.');
      return;
    }
    if (!printerName.trim()) {
      toast.error('Select a specific receipt printer connected to this computer.');
      return;
    }
    try {
      await setupTerminal({
        branchId,
        printerName: printerName.trim(),
        terminalLabel: terminalLabel.trim() || 'Counter PC',
      });
      setFormDirty(false);
    } catch (err: any) {
      toast.error(err?.response?.data?.error || 'Could not save printer pairing setup.');
    }
  };

  const handleCopyCode = async () => {
    if (!terminal?.pairCode) return;
    try {
      await navigator.clipboard.writeText(terminal.pairCode);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      toast.info(`Pair Code: ${terminal.pairCode}`);
    }
  };

  const formattedCode = terminal?.pairCode
    ? `${terminal.pairCode.slice(0, 3)} ${terminal.pairCode.slice(3)}`
    : '';

  const printerMatchesKitchen =
    Boolean(kitchenPrinter) && printerName.trim() === kitchenPrinter.trim();

  const dirtyConfig =
    !terminal ||
    terminal.branchId !== branchId ||
    terminal.printerName !== printerName.trim() ||
    terminal.terminalLabel !== (terminalLabel.trim() || 'Counter PC');

  return (
    <div className={compact ? 'space-y-4' : 'space-y-5'}>
      {/* Header when rendered as popover */}
      {onClose && (
        <div className="flex items-center justify-between pb-3 border-b border-black/[0.06]">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-[#F5F5F7] border border-black/[0.06] flex items-center justify-center text-maroon">
              <Printer size={16} />
            </div>
            <div>
              <h3 className="text-sm font-bold text-[#1D1D1F] leading-tight">
                Web Printer & App Pair
              </h3>
              <p className="text-[11px] text-gray-500">
                Print invoices from mobile strictly on this computer&apos;s printer
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-full text-gray-400 hover:text-gray-700 hover:bg-black/[0.05]"
            aria-label="Close printer panel"
          >
            <X size={16} />
          </button>
        </div>
      )}

      {/* Live QZ Tray Connection Strip */}
      <div
        className={`flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl border text-xs ${
          qzConnected
            ? 'bg-emerald-50/80 border-emerald-200/80 text-emerald-800'
            : 'bg-amber-50/80 border-amber-200/80 text-amber-800'
        }`}
      >
        <div className="flex items-center gap-2 min-w-0">
          {qzConnected ? <Wifi size={15} /> : <WifiOff size={15} />}
          <span className="font-semibold truncate">
            {qzConnected
              ? `QZ Tray active (${printers.length} printer${printers.length === 1 ? '' : 's'})`
              : 'QZ Tray offline on this computer'}
          </span>
        </div>
        <button
          type="button"
          onClick={() => probeQZForPairing()}
          disabled={discovering}
          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white border border-black/[0.08] text-[11px] font-semibold text-[#1D1D1F] hover:bg-gray-50 shrink-0 disabled:opacity-50"
        >
          <RefreshCw size={11} className={discovering ? 'animate-spin' : ''} />
          {discovering ? 'Scanning…' : 'Refresh'}
        </button>
      </div>

      {/* Counter PC + Exact Printer Binding Form */}
      <form onSubmit={handleSaveConfig} className="space-y-3">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <div>
            <label className="block text-[11px] font-semibold text-gray-500 uppercase tracking-wide mb-1">
              Computer Name
            </label>
            <input
              type="text"
              value={terminalLabel}
              onChange={(e) => {
                setFormDirty(true);
                setTerminalLabel(e.target.value);
              }}
              maxLength={60}
              placeholder="e.g. Front Counter PC"
              className="w-full px-3 py-2 rounded-xl border border-black/[0.09] bg-white text-xs font-medium text-[#1D1D1F] focus:ring-2 focus:ring-maroon/20 focus:border-maroon outline-none"
            />
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-gray-500 uppercase tracking-wide mb-1">
              Branch Scope
            </label>
            <select
              value={branchId}
              onChange={(e) => {
                setFormDirty(true);
                setBranchId(e.target.value);
              }}
              disabled={branches.length <= 1 && Boolean(branchId)}
              className="w-full px-3 py-2 rounded-xl border border-black/[0.09] bg-white text-xs font-medium text-[#1D1D1F] focus:ring-2 focus:ring-maroon/20 focus:border-maroon outline-none disabled:bg-gray-50"
            >
              <option value="">Select branch…</option>
              {branches.map((b) => (
                <option key={b._id} value={b._id}>
                  {b.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div>
          <div className="flex items-center justify-between mb-1">
            <label className="block text-[11px] font-semibold text-gray-500 uppercase tracking-wide">
              Paired Receipt Printer (This Computer Only)
            </label>
            <button
              type="button"
              onClick={() => probeQZForPairing()}
              disabled={discovering}
              className="text-[11px] font-semibold text-maroon hover:underline"
            >
              {discovering ? 'Scanning…' : 'Scan printers'}
            </button>
          </div>
          {printers.length > 0 ? (
            <select
              value={printerName}
              onChange={(e) => {
                setFormDirty(true);
                setPrinterName(e.target.value);
              }}
              className="w-full px-3 py-2 rounded-xl border border-black/[0.09] bg-white text-xs font-mono text-[#1D1D1F] focus:ring-2 focus:ring-maroon/20 focus:border-maroon outline-none"
            >
              <option value="">— Select exact printer —</option>
              {printerName.trim() && !printers.includes(printerName.trim()) && (
                <option value={printerName.trim()}>
                  {printerName.trim()} (Not detected on this PC)
                </option>
              )}
              {printers.map((p) => (
                <option key={p} value={p}>
                  {p}
                  {kitchenPrinter && p === kitchenPrinter ? ' (Kitchen KDS Printer)' : ''}
                </option>
              ))}
            </select>
          ) : (
            <input
              type="text"
              value={printerName}
              onChange={(e) => {
                setFormDirty(true);
                setPrinterName(e.target.value);
              }}
              placeholder="e.g. EPSON TM-T88V"
              className="w-full px-3 py-2 rounded-xl border border-black/[0.09] bg-white text-xs font-mono text-[#1D1D1F] focus:ring-2 focus:ring-maroon/20 focus:border-maroon outline-none"
            />
          )}

          {qzConnected && printers.length > 0 && printerName.trim() && !printers.includes(printerName.trim()) && (
            <p className="mt-1.5 text-[11px] text-rose-700 bg-rose-50 border border-rose-200/80 rounded-lg px-2.5 py-1.5">
              &ldquo;{printerName.trim()}&rdquo; was not found on this computer. Pick one of the
              detected printers above and click Update Printer so mobile prints work.
            </p>
          )}

          {printerMatchesKitchen && (
            <p className="mt-1.5 text-[11px] text-amber-700 bg-amber-50 border border-amber-200/80 rounded-lg px-2.5 py-1.5">
              Note: This is currently saved as your Kitchen KDS printer. Choose your counter
              receipt printer if you want invoices separate from kitchen slips.
            </p>
          )}
        </div>

        {(dirtyConfig || !terminal) && (
          <button
            type="submit"
            disabled={saving || !branchId || !printerName.trim()}
            className="w-full py-2 px-4 rounded-xl bg-maroon text-white text-xs font-bold hover:bg-maroon/90 disabled:opacity-50 transition-colors"
          >
            {saving
              ? 'Saving…'
              : terminal
                ? 'Update Printer & Refresh Code'
                : 'Enable Pairing & Get Code'}
          </button>
        )}
      </form>

      {/* Active Pair Code Display */}
      {terminal && (
        <div className="p-3.5 rounded-2xl bg-[#FBFBFD] border border-black/[0.07] space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <p className="text-[11px] font-semibold text-gray-500 uppercase tracking-wide">
                Mobile App Pair Code
              </p>
              <p className="text-[11px] text-gray-500 mt-0.5">
                {terminal.branchName} ·{' '}
                <span className="font-mono text-[#1D1D1F]">{terminal.printerName}</span>
              </p>
            </div>
            <button
              type="button"
              onClick={() => togglePairing(!terminal.pairingEnabled)}
              disabled={saving}
              className={`px-2.5 py-1 rounded-full text-[11px] font-semibold border transition-colors ${
                terminal.pairingEnabled
                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                  : 'bg-gray-100 text-gray-600 border-gray-200'
              }`}
            >
              {terminal.pairingEnabled ? 'Pairing Open' : 'Pairing Paused'}
            </button>
          </div>

          <div className="bg-white border border-black/[0.07] rounded-2xl p-4 flex flex-col items-center text-center gap-3">
            {terminal.qrPayload ? (
              <div className="p-2.5 rounded-2xl bg-white border border-black/[0.08] shadow-apple-sm">
                <Suspense
                  fallback={
                    <div className="w-[192px] h-[192px] rounded-xl bg-gray-100 animate-pulse" />
                  }
                >
                  <QrCodeSvg
                    value={terminal.qrPayload}
                    size={192}
                    className="rounded-lg block"
                    ariaLabel={`Pair QR for ${terminal.terminalLabel}`}
                  />
                </Suspense>
              </div>
            ) : (
              <div className="w-[192px] h-[192px] rounded-2xl border border-dashed border-gray-200 flex flex-col items-center justify-center text-gray-400 text-xs text-center p-4">
                <QrCode size={28} className="mb-2 opacity-50" />
                Select a printer above to generate QR
              </div>
            )}

            <div className="w-full pt-2 border-t border-black/[0.06] flex items-center justify-between gap-2">
              <div className="text-left">
                <p className="text-[10px] font-semibold uppercase tracking-wide text-gray-400">
                  Or Enter 6-Digit Code
                </p>
                <span className="font-mono text-xl sm:text-2xl font-extrabold tracking-[0.16em] text-[#1D1D1F] tabular-nums block">
                  {formattedCode}
                </span>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={handleCopyCode}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#F5F5F7] hover:bg-gray-200/70 text-[11px] font-semibold text-gray-700 transition-colors"
                  title="Copy pair code"
                >
                  {copied ? (
                    <>
                      <Check size={12} className="text-emerald-600" />
                      Copied
                    </>
                  ) : (
                    <>
                      <Copy size={12} />
                      Copy
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => rotatePairCode(false)}
                  disabled={saving}
                  className="px-2.5 py-1.5 rounded-lg bg-[#F5F5F7] hover:bg-gray-200/70 text-[11px] font-semibold text-gray-700 transition-colors"
                  title="Generate a fresh pair code & QR"
                >
                  New Code
                </button>
              </div>
            </div>
          </div>

          {/* Connected Staff Phones */}
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <span className="text-[11px] font-semibold text-gray-500 flex items-center gap-1">
                <Link2 size={12} />
                Paired Apps ({pairedDevices.length})
              </span>
              {pairedDevices.length > 0 && (
                <button
                  type="button"
                  onClick={() => rotatePairCode(true)}
                  disabled={saving}
                  className="text-[11px] font-semibold text-rose-600 hover:underline"
                >
                  Disconnect all
                </button>
              )}
            </div>

            {pairedDevices.length === 0 ? (
              <p className="text-[11px] text-gray-400 py-1">
                No mobile apps paired yet. Tap the printer icon at the top of the app to scan this
                QR or enter the 6-digit code.
              </p>
            ) : (
              <div className="space-y-1.5 max-h-32 overflow-y-auto">
                {pairedDevices.map((dev) => (
                  <div
                    key={dev.id}
                    className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl bg-white border border-black/[0.06] text-xs"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <Smartphone size={13} className="text-emerald-600 shrink-0" />
                      <div className="min-w-0">
                        <p className="font-semibold text-[#1D1D1F] truncate">
                          {dev.userName} · {dev.deviceLabel}
                        </p>
                        <p className="text-[10px] text-gray-400 truncate">
                          Bound to {dev.printerName}
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => unpairDevice(dev.id)}
                      disabled={saving}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-semibold text-rose-600 hover:bg-rose-50 shrink-0"
                    >
                      <Unlink size={11} />
                      Unpair
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Compact Recent Mobile Print Feed */}
          {recentJobs.length > 0 && (
            <div className="pt-2 border-t border-black/[0.06]">
              <p className="text-[10px] font-semibold text-gray-400 uppercase tracking-wide mb-1">
                Recent App Prints
              </p>
              <div className="space-y-1 max-h-24 overflow-y-auto">
                {recentJobs.slice(0, 4).map((job) => (
                  <div
                    key={job.id}
                    className="flex items-center justify-between gap-2 text-[11px]"
                  >
                    <span className="font-mono text-gray-700 truncate">
                      {job.invoiceNumber} · {job.requestedByName}
                    </span>
                    <span
                      className={`font-semibold shrink-0 ${
                        job.status === 'COMPLETED'
                          ? 'text-emerald-600'
                          : job.status === 'FAILED'
                            ? 'text-rose-600'
                            : 'text-amber-600'
                      }`}
                    >
                      {job.status === 'COMPLETED'
                        ? 'Printed'
                        : job.status === 'FAILED'
                          ? 'Failed'
                          : 'Printing…'}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
