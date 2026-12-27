import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from 'react';
import { api } from '../utils/api';
import { useAuth } from './AuthContext';
import { useQZTray } from '../hooks/useQZTray';
import { useSocket } from '../hooks/useSocket';
import { printExactReceiptViaQZ } from '../utils/thermalPrint';
import { toast } from '../utils/feedback';

const LS_TERMINAL_ID = 'bhojantech_web_terminal_id';

function getOrCreateTerminalId(): string {
  try {
    const existing = localStorage.getItem(LS_TERMINAL_ID);
    if (existing && existing.length >= 8) return existing;
    const generated =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `term_${Date.now()}_${Math.random().toString(36).slice(2, 12)}`;
    localStorage.setItem(LS_TERMINAL_ID, generated);
    return generated;
  } catch {
    return `term_${Date.now()}`;
  }
}

export interface WebTerminalInfo {
  id: string;
  terminalId: string;
  terminalLabel: string;
  branchId: string;
  branchName: string;
  printerName: string;
  pairCode: string;
  qrPayload?: string;
  pairingEnabled: boolean;
  qzConnected: boolean;
  availablePrinters: string[];
  isOnline: boolean;
  lastSeenAt?: string;
}

export interface PairedMobileDevice {
  id: string;
  userId: string;
  userName: string;
  userRole: string;
  deviceLabel: string;
  printerName: string;
  pairedAt: string;
  lastPrintAt?: string;
}

export interface RecentRemotePrintJob {
  id: string;
  invoiceNumber: string;
  printerName: string;
  requestedByName: string;
  status: 'DISPATCHED' | 'PRINTING' | 'COMPLETED' | 'FAILED';
  errorMessage?: string;
  createdAt: string;
  completedAt?: string;
}

interface PrintBridgeContextValue {
  terminalId: string;
  terminal: WebTerminalInfo | null;
  pairedDevices: PairedMobileDevice[];
  recentJobs: RecentRemotePrintJob[];
  qzConnected: boolean;
  printers: string[];
  discovering: boolean;
  loading: boolean;
  saving: boolean;
  discoverPrinters: () => Promise<string[]>;
  checkQZStatus: (manual?: boolean) => Promise<boolean>;
  probeQZForPairing: () => Promise<boolean>;
  refreshStatus: () => Promise<void>;
  setupTerminal: (input: {
    branchId: string;
    printerName: string;
    terminalLabel?: string;
  }) => Promise<void>;
  rotatePairCode: (revokeExisting?: boolean) => Promise<void>;
  togglePairing: (enabled: boolean) => Promise<void>;
  unpairDevice: (pairingId: string) => Promise<void>;
}

const PrintBridgeContext = createContext<PrintBridgeContextValue | null>(null);

export function PrintBridgeProvider({ children }: { children: React.ReactNode }) {
  const { user, accessToken } = useAuth();
  const { subscribe, emit, getSocketId, isConnected } = useSocket();
  const {
    qzConnected,
    checking: qzChecking,
    printers,
    discovering,
    checkStatus: checkQZStatus,
    discoverPrinters,
  } = useQZTray();

  const [terminalId] = useState<string>(() => getOrCreateTerminalId());
  const [terminal, setTerminal] = useState<WebTerminalInfo | null>(null);
  const [pairedDevices, setPairedDevices] = useState<PairedMobileDevice[]>([]);
  const [recentJobs, setRecentJobs] = useState<RecentRemotePrintJob[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);

  const printersRef = useRef<string[]>(printers);
  printersRef.current = printers;
  const terminalRef = useRef<WebTerminalInfo | null>(terminal);
  terminalRef.current = terminal;
  const qzConnectedRef = useRef<boolean>(qzConnected);
  qzConnectedRef.current = qzConnected;
  const qzAutoProbedRef = useRef(false);
  const processingJobsRef = useRef<Set<string>>(new Set());

  const applyServerResponse = useCallback((data: any) => {
    const nextTerminal: WebTerminalInfo | null = data?.terminal || null;
    setTerminal(nextTerminal);
    if (nextTerminal?.printerName) {
      try {
        localStorage.setItem('qz_receipt_printer', nextTerminal.printerName);
      } catch {
        // ignore storage restrictions
      }
    }
    setPairedDevices(Array.isArray(data?.pairedDevices) ? data.pairedDevices : []);
    setRecentJobs(Array.isArray(data?.recentJobs) ? data.recentJobs : []);
  }, []);

  const refreshStatus = useCallback(async () => {
    if (!user?.restaurantId || !accessToken) return;
    setLoading(true);
    try {
      const res = await api.get('/print-bridge/terminal/status', {
        params: { terminalId },
      });
      applyServerResponse(res.data);
    } catch {
      // ignore on roles without print bridge access (e.g. Accountant)
    } finally {
      setLoading(false);
    }
  }, [user?.restaurantId, accessToken, terminalId, applyServerResponse]);

  useEffect(() => {
    refreshStatus();
  }, [refreshStatus]);

  const emitTerminalState = useCallback(
    (connectedFlag: boolean, printerList: string[]) => {
      if (!terminalRef.current || !isConnected()) return;
      emit('print_bridge:register_terminal', {
        terminalId,
        qzConnected: connectedFlag,
        availablePrinters: connectedFlag ? printerList : [],
      });
    },
    [emit, isConnected, terminalId]
  );

  // Sync QZ printer list & immediately report state to backend
  const syncQZPresence = useCallback(
    async (fetchList: boolean) => {
      if (!terminalRef.current) return;
      let latestPrinters = printersRef.current;
      if (fetchList && qzConnectedRef.current) {
        latestPrinters = await discoverPrinters().catch(() => printersRef.current);
      }
      if (isConnected()) {
        emit('print_bridge:qz_state', {
          terminalId,
          qzConnected: qzConnectedRef.current,
          availablePrinters: qzConnectedRef.current ? latestPrinters : [],
        });
      }
    },
    [discoverPrinters, emit, isConnected, terminalId]
  );

  const probeQZForPairing = useCallback(async (): Promise<boolean> => {
    const ok = qzConnectedRef.current || (await checkQZStatus(true));
    let list = printersRef.current;
    if (ok) {
      list = await discoverPrinters().catch(() => printersRef.current);
    }
    if (terminalRef.current && isConnected()) {
      emit('print_bridge:qz_state', {
        terminalId,
        qzConnected: ok,
        availablePrinters: ok ? list : [],
      });
    }
    return ok;
  }, [checkQZStatus, discoverPrinters, emit, isConnected, terminalId]);

  const hasTerminal = Boolean(terminal);
  const terminalPrinterName = terminal?.printerName || '';

  // Auto-probe QZ Tray once when a configured terminal is loaded
  useEffect(() => {
    if (!hasTerminal || !terminalPrinterName) return;
    if (qzConnected) {
      qzAutoProbedRef.current = true;
      return;
    }
    if (!qzAutoProbedRef.current && !qzChecking) {
      qzAutoProbedRef.current = true;
      probeQZForPairing();
    }
  }, [hasTerminal, terminalPrinterName, qzConnected, qzChecking, probeQZForPairing]);

  useEffect(() => {
    if (!hasTerminal) return;
    emitTerminalState(qzConnected, printersRef.current);
    if (qzConnected) {
      syncQZPresence(true);
    }
  }, [hasTerminal, qzConnected, emitTerminalState, syncQZPresence]);

  // Keep server synced whenever printers array changes while QZ is connected
  useEffect(() => {
    if (!hasTerminal || !qzConnected) return;
    emitTerminalState(true, printers);
  }, [hasTerminal, qzConnected, printers, emitTerminalState]);

  // 25s presence heartbeat so mobile status remains accurate while counter PC tab stays open
  useEffect(() => {
    if (!hasTerminal) return;
    const timer = setInterval(() => {
      if (!isConnected()) return;
      emit('print_bridge:qz_state', {
        terminalId,
        qzConnected: qzConnectedRef.current,
        availablePrinters: qzConnectedRef.current ? printersRef.current : [],
      });
    }, 25_000);
    return () => clearInterval(timer);
  }, [hasTerminal, emit, isConnected, terminalId]);

  const processIncomingJob = useCallback(
    async (job: any) => {
      if (!job || job.terminalId !== terminalId || !job.jobId) return;
      const currentTerminal = terminalRef.current;
      if (
        !currentTerminal ||
        (job.printerName || '').trim() !== (currentTerminal.printerName || '').trim()
      ) {
        return;
      }
      if (processingJobsRef.current.has(job.jobId)) return;
      processingJobsRef.current.add(job.jobId);

      try {
        try {
          await api.post(`/print-bridge/jobs/${job.jobId}/claim`, {
            terminalId,
            socketId: getSocketId(),
          });
        } catch (claimErr: any) {
          if (claimErr?.response?.status === 409) {
            return;
          }
          return;
        }

        try {
          await printExactReceiptViaQZ(job.receiptData, job.printerName);
          await api.post(`/print-bridge/jobs/${job.jobId}/complete`, {
            terminalId,
            success: true,
          });
          toast.success(
            `Printed ${job.invoiceNumber} from ${job.requestedByName || 'Mobile App'} on ${job.printerName}`
          );
        } catch (printErr: any) {
          const message = printErr?.message || 'Failed to print on counter printer';
          await api
            .post(`/print-bridge/jobs/${job.jobId}/complete`, {
              terminalId,
              success: false,
              errorMessage: message,
            })
            .catch(() => {});
          toast.error(`Mobile print failed (${job.invoiceNumber}): ${message}`);
        } finally {
          refreshStatus();
        }
      } finally {
        processingJobsRef.current.delete(job.jobId);
      }
    },
    [terminalId, getSocketId, refreshStatus]
  );

  // Pull any missed DISPATCHED jobs over REST on reconnect / tab wake / QZ reconnect
  const syncPendingJobs = useCallback(async () => {
    if (!terminalRef.current || !qzConnectedRef.current) return;
    try {
      const res = await api.get('/print-bridge/terminal/pending-jobs', {
        params: { terminalId },
      });
      const jobs = Array.isArray(res.data?.jobs) ? res.data.jobs : [];
      for (const job of jobs) {
        await processIncomingJob(job);
      }
    } catch {
      // ignore transient errors
    }
  }, [terminalId, processIncomingJob]);

  // Re-register terminal room on socket reconnect and recover missed jobs
  useEffect(() => {
    const unsubConnect = subscribe('connect', () => {
      if (terminalRef.current) {
        emit('print_bridge:register_terminal', {
          terminalId,
          qzConnected: qzConnectedRef.current,
          availablePrinters: qzConnectedRef.current ? printersRef.current : [],
        });
        syncPendingJobs();
      }
    });
    const unsubUpdated = subscribe('print_bridge:terminal_updated', () => {
      refreshStatus();
    });
    const onVisibility = () => {
      if (document.visibilityState === 'visible' && terminalRef.current) {
        emitTerminalState(qzConnectedRef.current, printersRef.current);
        syncPendingJobs();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      unsubConnect();
      unsubUpdated();
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [subscribe, emit, terminalId, refreshStatus, emitTerminalState, syncPendingJobs]);

  useEffect(() => {
    if (hasTerminal && qzConnected) {
      syncPendingJobs();
    }
  }, [hasTerminal, qzConnected, syncPendingJobs]);

  // Handle incoming remote print jobs cleanly with atomic claim & zero fallback misprints
  useEffect(() => {
    const unsubJob = subscribe('print_bridge:job', processIncomingJob);
    return () => {
      unsubJob();
    };
  }, [subscribe, processIncomingJob]);

  const setupTerminal = useCallback(
    async ({
      branchId,
      printerName,
      terminalLabel,
    }: {
      branchId: string;
      printerName: string;
      terminalLabel?: string;
    }) => {
      setSaving(true);
      try {
        const ok = qzConnectedRef.current || (await checkQZStatus(false));
        let latestPrinters = printersRef.current;
        if (ok && latestPrinters.length === 0) {
          latestPrinters = await discoverPrinters().catch(() => []);
        }
        const trimmedPrinter = printerName.trim();
        try {
          if (trimmedPrinter) localStorage.setItem('qz_receipt_printer', trimmedPrinter);
        } catch {
          // ignore
        }
        const res = await api.post('/print-bridge/terminal/setup', {
          terminalId,
          branchId,
          printerName: trimmedPrinter,
          terminalLabel,
          qzConnected: ok,
          availablePrinters: ok ? latestPrinters : [],
        });
        applyServerResponse(res.data);
        emit('print_bridge:register_terminal', {
          terminalId,
          qzConnected: ok,
          availablePrinters: ok ? latestPrinters : [],
        });
        toast.success('Counter printer configured & pair code ready');
      } finally {
        setSaving(false);
      }
    },
    [terminalId, checkQZStatus, discoverPrinters, applyServerResponse, emit]
  );

  const rotatePairCode = useCallback(
    async (revokeExisting = false) => {
      setSaving(true);
      try {
        const res = await api.post('/print-bridge/terminal/rotate-code', {
          terminalId,
          revokeExisting,
        });
        applyServerResponse(res.data);
        toast.success(
          revokeExisting ? 'New pair code generated & previous apps disconnected' : 'New pair code generated'
        );
      } finally {
        setSaving(false);
      }
    },
    [terminalId, applyServerResponse]
  );

  const togglePairing = useCallback(
    async (enabled: boolean) => {
      setSaving(true);
      try {
        const res = await api.post('/print-bridge/terminal/toggle-pairing', {
          terminalId,
          pairingEnabled: enabled,
        });
        applyServerResponse(res.data);
      } finally {
        setSaving(false);
      }
    },
    [terminalId, applyServerResponse]
  );

  const unpairDevice = useCallback(
    async (pairingId: string) => {
      setSaving(true);
      try {
        await api.delete(`/print-bridge/terminal/pairings/${pairingId}`);
        await refreshStatus();
        toast.success('Mobile device unpaired');
      } finally {
        setSaving(false);
      }
    },
    [refreshStatus]
  );

  return (
    <PrintBridgeContext.Provider
      value={{
        terminalId,
        terminal,
        pairedDevices,
        recentJobs,
        qzConnected,
        printers,
        discovering,
        loading,
        saving,
        discoverPrinters,
        checkQZStatus,
        probeQZForPairing,
        refreshStatus,
        setupTerminal,
        rotatePairCode,
        togglePairing,
        unpairDevice,
      }}
    >
      {children}
    </PrintBridgeContext.Provider>
  );
}

export function usePrintBridge(): PrintBridgeContextValue {
  const ctx = useContext(PrintBridgeContext);
  if (!ctx) {
    throw new Error('usePrintBridge must be used within PrintBridgeProvider');
  }
  return ctx;
}
