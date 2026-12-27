import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';
import { Endpoints } from '../constants/api';
import { SocketEvents } from '../constants/socketEvents';
import { api } from '../services/api';
import { getSocket } from '../services/socket';

const DEVICE_ID_KEY = '@bhojantech/mobile_device_id';
const PRINT_PREF_KEY = '@bhojantech/print_via_web_pref';

export type BridgeConnectionStatus =
    | 'READY'
    | 'PRINTER_OFFLINE'
    | 'PRINTER_MISMATCH'
    | 'QZ_OFFLINE'
    | 'WEB_OFFLINE'
    | 'UNPAIRED';

export interface MobileBridgeStatusPayload {
    paired: boolean;
    connected: boolean;
    status: BridgeConnectionStatus;
    pairingId?: string;
    terminalDocId?: string;
    terminalId?: string;
    terminalLabel?: string;
    printerName?: string;
    branchId?: string;
    branchName?: string;
    webOnline: boolean;
    qzConnected: boolean;
    printerReady: boolean;
    reason?: string;
}

export interface RemotePrintResult {
    success: boolean;
    jobId?: string;
    invoiceNumber?: string;
    printerName?: string;
    terminalLabel?: string;
    errorMessage?: string;
}

interface PendingJobWaiter {
    resolve: (res: RemotePrintResult) => void;
}

const pendingJobWaiters = new Map<string, PendingJobWaiter>();

function createUuid(): string {
    return `mob_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}`;
}

async function resolveMobileDeviceId(): Promise<string> {
    try {
        const existing = await AsyncStorage.getItem(DEVICE_ID_KEY);
        if (existing && existing.length >= 8) return existing;
        const generated = createUuid();
        await AsyncStorage.setItem(DEVICE_ID_KEY, generated);
        return generated;
    } catch {
        return createUuid();
    }
}

interface PrintBridgeState {
    mobileDeviceId: string | null;
    paired: boolean;
    connected: boolean;
    status: BridgeConnectionStatus;
    pairingId?: string;
    terminalDocId?: string;
    terminalId?: string;
    terminalLabel?: string;
    printerName?: string;
    branchId?: string;
    branchName?: string;
    webOnline: boolean;
    qzConnected: boolean;
    printerReady: boolean;
    reason?: string;

    printViaWebEnabled: boolean;
    loading: boolean;
    pairing: boolean;
    printingInvoiceId: string | null;
    pairModalVisible: boolean;

    openPairModal: () => void;
    closePairModal: () => void;
    setPrintViaWebEnabled: (enabled: boolean) => void;
    initialize: () => Promise<void>;
    refreshStatus: () => Promise<void>;
    subscribeSocketRoom: () => void;
    pairWithCode: (pairCode: string, deviceLabel?: string) => Promise<MobileBridgeStatusPayload>;
    pairWithQr: (qrPayload: string, deviceLabel?: string) => Promise<MobileBridgeStatusPayload>;
    unpair: () => Promise<void>;
    applyStatus: (payload: MobileBridgeStatusPayload) => void;
    handleUnpaired: (reason?: string) => void;
    handleJobResult: (payload: {
        jobId: string;
        invoiceNumber?: string;
        printerName?: string;
        status: 'COMPLETED' | 'FAILED';
        errorMessage?: string;
    }) => void;
    printInvoiceViaWeb: (
        invoiceId: string,
        opts?: { idempotencyKey?: string; waitForAckMs?: number },
    ) => Promise<RemotePrintResult>;
    clearSession: () => void;
}

const DEFAULT_DISCONNECTED: Pick<
    PrintBridgeState,
    | 'paired'
    | 'connected'
    | 'status'
    | 'pairingId'
    | 'terminalDocId'
    | 'terminalId'
    | 'terminalLabel'
    | 'printerName'
    | 'branchId'
    | 'branchName'
    | 'webOnline'
    | 'qzConnected'
    | 'printerReady'
    | 'reason'
> = {
    paired: false,
    connected: false,
    status: 'UNPAIRED',
    pairingId: undefined,
    terminalDocId: undefined,
    terminalId: undefined,
    terminalLabel: undefined,
    printerName: undefined,
    branchId: undefined,
    branchName: undefined,
    webOnline: false,
    qzConnected: false,
    printerReady: false,
    reason: undefined,
};

export const usePrintBridgeStore = create<PrintBridgeState>((set, get) => ({
    mobileDeviceId: null,
    ...DEFAULT_DISCONNECTED,
    printViaWebEnabled: false,
    loading: false,
    pairing: false,
    printingInvoiceId: null,
    pairModalVisible: false,

    openPairModal: () => {
        set({ pairModalVisible: true });
        get().refreshStatus();
    },
    closePairModal: () => set({ pairModalVisible: false }),

    setPrintViaWebEnabled: (enabled) => {
        set({ printViaWebEnabled: enabled });
        AsyncStorage.setItem(PRINT_PREF_KEY, enabled ? '1' : '0').catch(() => {});
    },

    initialize: async () => {
        const [deviceId, storedPref] = await Promise.all([
            get().mobileDeviceId ? Promise.resolve(get().mobileDeviceId!) : resolveMobileDeviceId(),
            AsyncStorage.getItem(PRINT_PREF_KEY).catch(() => null),
        ]);
        set({
            mobileDeviceId: deviceId,
            ...(storedPref !== null ? { printViaWebEnabled: storedPref === '1' } : {}),
        });
        await get().refreshStatus();
    },

    refreshStatus: async () => {
        const deviceId = get().mobileDeviceId || (await resolveMobileDeviceId());
        if (!get().mobileDeviceId) {
            set({ mobileDeviceId: deviceId });
        }
        set({ loading: true });
        try {
            const payload = await api<MobileBridgeStatusPayload>(
                `${Endpoints.PRINT_BRIDGE_MOBILE_STATUS}?mobileDeviceId=${encodeURIComponent(deviceId)}`,
            );
            get().applyStatus(payload);
        } catch {
            // Leave prior state if offline temporarily; don't disturb active UI
        } finally {
            set({ loading: false });
        }
    },

    subscribeSocketRoom: () => {
        const { pairingId, mobileDeviceId, paired } = get();
        const sock = getSocket();
        if (sock?.connected && paired && pairingId && mobileDeviceId) {
            sock.emit(SocketEvents.PRINT_BRIDGE_SUBSCRIBE_MOBILE, {
                pairingId,
                mobileDeviceId,
            });
        }
    },

    applyStatus: (payload) => {
        set({
            paired: Boolean(payload.paired),
            connected: Boolean(payload.connected),
            status: payload.status || 'UNPAIRED',
            pairingId: payload.pairingId,
            terminalDocId: payload.terminalDocId,
            terminalId: payload.terminalId,
            terminalLabel: payload.terminalLabel,
            printerName: payload.printerName,
            branchId: payload.branchId,
            branchName: payload.branchName,
            webOnline: Boolean(payload.webOnline),
            qzConnected: Boolean(payload.qzConnected),
            printerReady: Boolean(payload.printerReady),
            reason: payload.reason,
        });
        if (payload.paired && payload.pairingId) {
            get().subscribeSocketRoom();
        }
    },

    handleUnpaired: (reason) => {
        set({
            ...DEFAULT_DISCONNECTED,
            reason: reason || 'Disconnected from web counter computer.',
        });
    },

    pairWithCode: async (pairCode, deviceLabel) => {
        const deviceId = get().mobileDeviceId || (await resolveMobileDeviceId());
        set({ pairing: true, mobileDeviceId: deviceId });
        try {
            const payload = await api<MobileBridgeStatusPayload>(Endpoints.PRINT_BRIDGE_PAIR, {
                method: 'POST',
                body: {
                    pairCode: pairCode.replace(/\D/g, ''),
                    mobileDeviceId: deviceId,
                    deviceLabel,
                },
            });
            get().applyStatus(payload);
            // Default auto-print ON right after explicit pairing
            if (!get().printViaWebEnabled) {
                get().setPrintViaWebEnabled(true);
            }
            return payload;
        } finally {
            set({ pairing: false });
        }
    },

    pairWithQr: async (qrPayload, deviceLabel) => {
        const deviceId = get().mobileDeviceId || (await resolveMobileDeviceId());
        set({ pairing: true, mobileDeviceId: deviceId });
        try {
            const payload = await api<MobileBridgeStatusPayload>(Endpoints.PRINT_BRIDGE_PAIR, {
                method: 'POST',
                body: {
                    qrPayload: String(qrPayload || '').trim(),
                    mobileDeviceId: deviceId,
                    deviceLabel,
                },
            });
            get().applyStatus(payload);
            if (!get().printViaWebEnabled) {
                get().setPrintViaWebEnabled(true);
            }
            return payload;
        } finally {
            set({ pairing: false });
        }
    },

    unpair: async () => {
        const deviceId = get().mobileDeviceId;
        set({ pairing: true });
        try {
            if (deviceId) {
                await api(
                    `${Endpoints.PRINT_BRIDGE_UNPAIR}?mobileDeviceId=${encodeURIComponent(deviceId)}`,
                    { method: 'DELETE' },
                );
            }
            set({ ...DEFAULT_DISCONNECTED, printViaWebEnabled: false });
            AsyncStorage.setItem(PRINT_PREF_KEY, '0').catch(() => {});
        } finally {
            set({ pairing: false });
        }
    },

    handleJobResult: (payload) => {
        if (!payload?.jobId) return;
        const waiter = pendingJobWaiters.get(payload.jobId);
        if (waiter) {
            pendingJobWaiters.delete(payload.jobId);
            waiter.resolve({
                success: payload.status === 'COMPLETED',
                jobId: payload.jobId,
                invoiceNumber: payload.invoiceNumber,
                printerName: payload.printerName,
                errorMessage: payload.errorMessage,
            });
        }
    },

    printInvoiceViaWeb: async (invoiceId, opts) => {
        const state = get();
        const deviceId = state.mobileDeviceId || (await resolveMobileDeviceId());
        if (!state.paired || !state.pairingId) {
            return {
                success: false,
                errorMessage: 'Not paired to a web counter printer.',
            };
        }

        set({ printingInvoiceId: invoiceId });
        const idempotencyKey =
            opts?.idempotencyKey || `inv_${invoiceId}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

        try {
            const dispatch = await api<{
                jobId: string;
                status: 'DISPATCHED' | 'PRINTING' | 'COMPLETED' | 'FAILED';
                invoiceNumber: string;
                printerName: string;
                terminalLabel?: string;
                errorMessage?: string;
            }>(Endpoints.PRINT_BRIDGE_PRINT_INVOICE, {
                method: 'POST',
                body: {
                    invoiceId,
                    pairingId: state.pairingId,
                    mobileDeviceId: deviceId,
                    idempotencyKey,
                },
            });

            if (dispatch.status === 'COMPLETED') {
                return {
                    success: true,
                    jobId: dispatch.jobId,
                    invoiceNumber: dispatch.invoiceNumber,
                    printerName: dispatch.printerName,
                    terminalLabel: dispatch.terminalLabel,
                };
            }
            if (dispatch.status === 'FAILED') {
                return {
                    success: false,
                    jobId: dispatch.jobId,
                    invoiceNumber: dispatch.invoiceNumber,
                    printerName: dispatch.printerName,
                    errorMessage: dispatch.errorMessage || 'Print failed on counter computer',
                };
            }

            // Wait briefly for Web computer QZ ACK (socket push + quick poll fallback)
            const waitMs = opts?.waitForAckMs ?? 8000;
            const ackResult = await new Promise<RemotePrintResult>((resolve) => {
                let settled = false;
                const finish = (res: RemotePrintResult) => {
                    if (settled) return;
                    settled = true;
                    clearTimeout(timeoutTimer);
                    clearInterval(pollTimer);
                    pendingJobWaiters.delete(dispatch.jobId);
                    resolve(res);
                };

                pendingJobWaiters.set(dispatch.jobId, { resolve: finish });

                const checkJob = async (isFinal = false) => {
                    try {
                        const job = await api<{
                            status: string;
                            errorMessage?: string;
                        }>(Endpoints.PRINT_BRIDGE_JOB_STATUS(dispatch.jobId));
                        if (job.status === 'COMPLETED') {
                            finish({
                                success: true,
                                jobId: dispatch.jobId,
                                invoiceNumber: dispatch.invoiceNumber,
                                printerName: dispatch.printerName,
                                terminalLabel: dispatch.terminalLabel,
                            });
                            return true;
                        }
                        if (job.status === 'FAILED') {
                            finish({
                                success: false,
                                jobId: dispatch.jobId,
                                invoiceNumber: dispatch.invoiceNumber,
                                printerName: dispatch.printerName,
                                errorMessage: job.errorMessage || 'Counter printer rejected job',
                            });
                            return true;
                        }
                        if (isFinal) {
                            if (job.status === 'PRINTING') {
                                finish({
                                    success: true,
                                    jobId: dispatch.jobId,
                                    invoiceNumber: dispatch.invoiceNumber,
                                    printerName: dispatch.printerName,
                                    terminalLabel: dispatch.terminalLabel,
                                });
                            } else {
                                get().refreshStatus();
                                finish({
                                    success: false,
                                    jobId: dispatch.jobId,
                                    invoiceNumber: dispatch.invoiceNumber,
                                    printerName: dispatch.printerName,
                                    errorMessage:
                                        'Counter computer did not pick up the print job. Check that BhojanTech Web and QZ Tray are open.',
                                });
                            }
                        }
                    } catch {
                        if (isFinal) {
                            finish({
                                success: false,
                                jobId: dispatch.jobId,
                                invoiceNumber: dispatch.invoiceNumber,
                                printerName: dispatch.printerName,
                                errorMessage: 'Could not confirm print completion with counter PC.',
                            });
                        }
                    }
                    return false;
                };

                const pollTimer = setInterval(() => {
                    checkJob(false);
                }, 1100);

                const timeoutTimer = setTimeout(() => {
                    checkJob(true);
                }, waitMs);
            });

            return ackResult;
        } catch (err: any) {
            // If backend reported offline/unpaired state, refresh store immediately
            if (err?.code === 'UNPAIRED' || err?.status === 409) {
                get().refreshStatus();
            }
            return {
                success: false,
                errorMessage: err?.message || 'Could not reach paired web printer.',
            };
        } finally {
            set({ printingInvoiceId: null });
        }
    },

    clearSession: () => {
        pendingJobWaiters.clear();
        set({
            ...DEFAULT_DISCONNECTED,
            printingInvoiceId: null,
            pairModalVisible: false,
        });
    },
}));
