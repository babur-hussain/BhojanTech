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
  const { subscribe, emit, getSocketId } = useSocket();
  const {
    qzConnected,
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

  const applyServerResponse = useCallback((data: any) => {
    setTerminal(data?.terminal || null);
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

  // Sync QZ printer list & report state whenever terminal or QZ changes
  const syncQZPresence = useCallback(
    async (fetchList: boolean) => {
      if (!terminalRef.current) return;
      let latestPrinters = printersRef.current;
      if (fetchList && qzConnectedRef.current) {
        latestPrinters = await discoverPrinters().catch(() => printersRef.current);
      }
      emit('print_bridge:qz_state', {
        terminalId,
        qzConnected: qzConnectedRef.current,
        availablePrinters: qzConnectedRef.current ? latestPrinters : [],
      });
    },
    [discoverPrinters, emit, terminalId]
  );

  const hasTerminal = Boolean(terminal);

  useEffect(() => {
    if (!hasTerminal) return;
    emit('print_bridge:register_terminal', {
      terminalId,
      qzConnected,
      availablePrinters: qzConnected ? printersRef.current : [],
    });
    if (qzConnected) {
      syncQZPresence(true);
    }
  }, [hasTerminal, qzConnected, emit, terminalId, syncQZPresence]);

  // 25s presence heartbeat so mobile status remains accurate while counter PC tab stays open
  useEffect(() => {
    if (!hasTerminal) return;
    const timer = setInterval(() => {
      emit('print_bridge:qz_state', {
        terminalId,
        qzConnected: qzConnectedRef.current,
        availablePrinters: qzConnectedRef.current ? printersRef.current : [],
      });
    }, 25_000);
    return () => clearInterval(timer);
  }, [hasTerminal, emit, terminalId]);

  // Re-register terminal room on socket reconnect
  useEffect(() => {
    const unsubConnect = subscribe('connect', () => {
      if (terminalRef.current) {
        emit('print_bridge:register_terminal', {
          terminalId,
          qzConnected: qzConnectedRef.current,
          availablePrinters: qzConnectedRef.current ? printersRef.current : [],
        });
      }
    });
    const unsubUpdated = subscribe('print_bridge:terminal_updated', () => {
      refreshStatus();
    });
    return () => {
      unsubConnect();
      unsubUpdated();
    };
  }, [subscribe, emit, terminalId, refreshStatus]);

  // Handle incoming remote print jobs cleanly with atomic claim & zero fallback misprints
  useEffect(() => {
    const unsubJob = subscribe('print_bridge:job', async (job: any) => {
      if (!job || job.terminalId !== terminalId) return;
      const currentTerminal = terminalRef.current;
      if (!currentTerminal || job.printerName !== currentTerminal.printerName) {
        return;
      }

      try {
        await api.post(`/print-bridge/jobs/${job.jobId}/claim`, {
          terminalId,
          socketId: getSocketId(),
        });
      } catch (claimErr: any) {
        if (claimErr?.response?.status === 409) {
          // Already claimed by another open tab on this computer — skip silently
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
    });

    return () => {
      unsubJob();
    };
  }, [subscribe, terminalId, getSocketId, refreshStatus]);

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
        let latestPrinters = printersRef.current;
        if (qzConnectedRef.current && latestPrinters.length === 0) {
          latestPrinters = await discoverPrinters().catch(() => []);
        }
        const res = await api.post('/print-bridge/terminal/setup', {
          terminalId,
          branchId,
          printerName,
          terminalLabel,
          qzConnected: qzConnectedRef.current,
          availablePrinters: qzConnectedRef.current ? latestPrinters : [],
        });
        applyServerResponse(res.data);
        emit('print_bridge:register_terminal', {
          terminalId,
          qzConnected: qzConnectedRef.current,
          availablePrinters: qzConnectedRef.current ? latestPrinters : [],
        });
        toast.success('Counter printer configured & pair code ready');
      } finally {
        setSaving(false);
      }
    },
    [terminalId, discoverPrinters, applyServerResponse, emit]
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
