import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { KOT } from '@restaurant/types';
import {
  Bell,
  Volume2,
  VolumeX,
  CheckCircle,
  Clock,
  ChefHat,
  FlameKindling,
  Printer,
  ArrowLeft,
  RotateCcw,
  Maximize2,
  Minimize2,
  RefreshCw,
} from 'lucide-react';
import { useSocket } from '../hooks/useSocket';
import { useQZTray } from '../hooks/useQZTray';
import { api } from '../utils/api';
import { printKOT, type KOTData } from '../utils/thermalPrint';
import GlobalSoundPlayer from '../components/GlobalSoundPlayer';
import { playReadyAlert } from '../utils/audio';
import { useGlobalSettingsStore } from '../store/globalSettingsStore';
import { useBranchStore } from '../store/branchStore';
import { toast } from '../utils/feedback';

const STATIONS = ['ALL', 'Tandoor', 'Curry', 'Drinks', 'Dessert', 'General'];
const DEFAULT_ITEM_SLA_MINS = 15;

function formatDuration(totalMins: number): string {
  const m = Math.max(0, Math.floor(totalMins));
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  const remM = m % 60;
  if (h < 24) return remM > 0 ? `${h}h ${remM}m` : `${h}h`;
  const d = Math.floor(h / 24);
  const remH = h % 24;
  return remH > 0 ? `${d}d ${remH}h` : `${d}d`;
}

function safeDate(val: any): Date {
  const d = val ? new Date(val) : new Date();
  return Number.isNaN(d.getTime()) ? new Date() : d;
}

function getTicketSlaInfo(createdAt: Date, items: any[], now: Date) {
  const createdMs = safeDate(createdAt).getTime();
  const mins = Math.max(0, Math.floor((now.getTime() - createdMs) / 60000));
  const prepTargets = (items || [])
    .map((i) => Number(i.preparationTime))
    .filter((n) => Number.isFinite(n) && n > 0);
  const targetSla = prepTargets.length > 0 ? Math.max(...prepTargets) : 20;

  if (mins < Math.round(targetSla * 0.6)) {
    return { label: `${formatDuration(mins)} / ${targetSla}m`, classes: 'bg-green-700 text-green-100', overdue: false };
  }
  if (mins <= targetSla) {
    return { label: `${formatDuration(mins)} / ${targetSla}m`, classes: 'bg-yellow-600 text-yellow-100', overdue: false };
  }
  return {
    label: `+${formatDuration(mins - targetSla)} LATE`,
    classes: 'bg-red-700 text-red-100 animate-pulse',
    overdue: true,
  };
}

function getItemSlaTag(createdAt: Date, prepMins: number | undefined, now: Date) {
  const sla = prepMins && prepMins > 0 ? prepMins : DEFAULT_ITEM_SLA_MINS;
  const elapsed = Math.max(0, Math.floor((now.getTime() - createdAt.getTime()) / 60000));
  const ratio = elapsed / sla;
  if (ratio >= 1) {
    return { text: `SLA ${sla}m (+${formatDuration(elapsed - sla)})`, cls: 'text-red-400 font-bold' };
  }
  if (ratio >= 0.7) {
    return { text: `SLA ${sla}m (${sla - elapsed}m left)`, cls: 'text-yellow-400 font-semibold' };
  }
  return { text: `SLA ${sla}m`, cls: 'text-gray-500' };
}

export default function KDS() {
  const navigate = useNavigate();
  const { subscribe } = useSocket();
  const { qzConnected, kitchenPrinter } = useQZTray();
  const [kots, setKots] = useState<any[]>([]);
  const [now, setNow] = useState(new Date());
  const [stationFilter, setStationFilter] = useState('ALL');
  const { globalMuted, globalVolume, setGlobalMuted } = useGlobalSettingsStore();
  const [newOrderFlash, setNewOrderFlash] = useState(false);
  const [fetchError, setFetchError] = useState('');
  const [recalledStack, setRecalledStack] = useState<any[]>([]);
  const [selectedItemRef, setSelectedItemRef] = useState<{ kotId: string; itemId: string } | null>(null);
  const [mobileCol, setMobileCol] = useState<'PENDING' | 'PREPARING' | 'READY'>('PENDING');
  const [isFullscreen, setIsFullscreen] = useState<boolean>(!!document.fullscreenElement);
  const selectedBranchId = useBranchStore((s) => s.selectedBranchId);

  useEffect(() => {
    const t = setInterval(() => {
      if (document.visibilityState === 'visible') setNow(new Date());
    }, 15_000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    const onFsChange = () => setIsFullscreen(!!document.fullscreenElement);
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  const toggleFullscreen = useCallback(async () => {
    try {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen();
      } else {
        await document.exitFullscreen();
      }
    } catch {
      /* ignore browser fullscreen denial */
    }
  }, []);

  const fetchActiveKots = useCallback(() => {
    const currentBranchId = useBranchStore.getState().selectedBranchId;
    const branchQuery =
      currentBranchId && currentBranchId !== 'all' ? `?branchId=${currentBranchId}` : '';

    setFetchError('');
    api
      .get(`/kots/active${branchQuery}`)
      .then((res) => {
        const liveKots = (Array.isArray(res.data) ? res.data : []).map((k: any) => ({
          ...k,
          items: Array.isArray(k.items) ? k.items : [],
          createdAt: safeDate(k.createdAt),
        }));
        setKots(liveKots);
      })
      .catch((err) => {
        console.error(err);
        setFetchError('Unable to load active kitchen tickets.');
      });
  }, []);

  useEffect(() => {
    fetchActiveKots();
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        fetchActiveKots();
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => document.removeEventListener('visibilitychange', handleVisibility);
  }, [fetchActiveKots, selectedBranchId]);

  useEffect(() => {
    const unsub1 = subscribe('kot_created', (kot: any) => {
      if (!kot) return;
      const currentBranchId = useBranchStore.getState().selectedBranchId;
      const kotBranchId = kot.branchId?.toString();
      if (currentBranchId && currentBranchId !== 'all' && kotBranchId && kotBranchId !== currentBranchId) return;

      const parsed = {
        ...kot,
        items: Array.isArray(kot.items) ? kot.items : [],
        createdAt: safeDate(kot.createdAt),
      };
      setKots((prev) => {
        if (prev.some((existing) => (existing._id || existing.id) === (parsed._id || parsed.id))) {
          return prev;
        }
        return [parsed, ...prev];
      });
      setNewOrderFlash(true);
      setTimeout(() => setNewOrderFlash(false), 800);

      const printer = kitchenPrinter || localStorage.getItem('qz_kitchen_printer') || '';
      if (printer && qzConnected) {
        const ts = new Date();
        const kotData: KOTData = {
          kotNumber: (kot._id || kot.id)?.slice(-6),
          tableNumber: kot.tableNumber || 'Takeaway',
          waiterName: kot.waiterName,
          isOnlineOrder: !!kot.isOnlineOrder,
          deliveryPlatform: kot.deliveryPlatform,
          customerName: kot.customerName,
          items: (kot.items || []).map((i: any) => ({
            name: i.name,
            variantName: i.variantName,
            quantity: i.quantity,
            notes: i.notes,
            station: i.station,
          })),
          time: ts.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }),
        };
        printKOT(kotData, printer).catch(console.warn);
      }
    });

    const unsub2 = subscribe('kot_update', (payload: any) => {
      const { type, kot, kotId, branchId } = payload || {};
      if (type === 'KOT_REFRESH') {
        fetchActiveKots();
        return;
      }

      const currentBranchId = useBranchStore.getState().selectedBranchId;
      const kotBranchId = (kot?.branchId || branchId)?.toString();
      if (currentBranchId && currentBranchId !== 'all' && kotBranchId && kotBranchId !== currentBranchId) {
        return;
      }

      const id = kot?._id || kot?.id || kotId;
      if (!id) return;

      if (type === 'KOT_COMPLETED') {
        setKots((prev) => prev.filter((k) => (k._id || k.id) !== id));
      } else if (kot) {
        const parsed = {
          ...kot,
          items: Array.isArray(kot.items) ? kot.items : [],
          createdAt: safeDate(kot.createdAt),
        };
        setKots((prev) => {
          const exists = prev.some((k) => (k._id || k.id) === id);
          if (!exists) return [parsed, ...prev];
          return prev.map((k) => ((k._id || k.id) === id ? parsed : k));
        });
      }
    });

    const unsub3 = subscribe('order_update', (payload: any) => {
      if (payload?.autoClosed || payload?.type === 'ORDER_CANCELLED') {
        fetchActiveKots();
      }
    });

    return () => {
      unsub1();
      unsub2();
      unsub3();
    };
  }, [subscribe, kitchenPrinter, qzConnected, fetchActiveKots]);

  const handleItemTap = useCallback(
    async (kotId: string, itemId: string, current: string) => {
      const next =
        current === 'PENDING' ? 'PREPARING' : current === 'PREPARING' ? 'READY' : 'READY';

      setKots((prev) =>
        prev.map((k) => {
          if ((k._id || k.id) !== kotId) return k;
          const items = k.items.map((i: any) =>
            (i._id || i.orderItemId) === itemId ? { ...i, status: next } : i
          );
          const allReady = items.every((i: any) => i.status === 'READY');
          const anyActive = items.some(
            (i: any) => i.status === 'PREPARING' || i.status === 'READY'
          );
          if (allReady && !globalMuted) playReadyAlert(globalVolume);
          return {
            ...k,
            items,
            status: allReady ? 'READY' : anyActive ? 'PREPARING' : k.status,
          };
        })
      );

      try {
        await api.patch(`/kots/${kotId}/items/${itemId}/status`, { status: next });
      } catch (e) {
        console.error('Failed to update item status', e);
        toast.error('Failed to update item status');
      }
    },
    [globalMuted, globalVolume]
  );

  const handleNotifyWaiter = useCallback(async (kot: any) => {
    const kotId = kot._id || kot.id;
    try {
      await api.post(`/kots/${kotId}/notify`);
      setKots((prev) => prev.filter((k) => (k._id || k.id) !== kotId));
      setRecalledStack((prev) => [kot, ...prev].slice(0, 8));
      toast.success(`Bumped ${kot.isOnlineOrder ? 'Online' : `Table ${kot.tableNumber}`} (Press Z to recall)`);
    } catch (e) {
      console.error('Failed to notify waiter', e);
      toast.error('Failed to bump KOT');
    }
  }, []);

  const handleBumpTicket = useCallback(
    async (kot: any) => {
      const kotId = kot._id || kot.id;
      const itemsToAdvance = (kot.items || []).filter(
        (i: any) =>
          (stationFilter === 'ALL' || i.station === stationFilter) && i.status !== 'READY'
      );

      if (kot.status === 'READY' || itemsToAdvance.length === 0) {
        await handleNotifyWaiter(kot);
        return;
      }

      // Advance the next pending/preparing item on this ticket
      const targetItem = itemsToAdvance[0];
      await handleItemTap(kotId, targetItem._id || targetItem.orderItemId, targetItem.status);
    },
    [stationFilter, handleItemTap, handleNotifyWaiter]
  );

  const handleRecallLast = useCallback(async () => {
    const last = recalledStack[0];
    if (!last) return;
    const kotId = last._id || last.id;
    try {
      const res = await api.post(`/kots/${kotId}/recall`);
      const restored = res.data?.kot
        ? { ...res.data.kot, createdAt: new Date(res.data.kot.createdAt) }
        : { ...last, status: 'READY' };
      setRecalledStack((prev) => prev.slice(1));
      setKots((prev) => {
        if (prev.some((k) => (k._id || k.id) === kotId)) return prev;
        return [restored, ...prev];
      });
      toast.info(`Recalled ticket #${kotId.slice(-6)}`);
    } catch (e) {
      console.error('Failed to recall KOT', e);
      toast.error('Failed to recall cleared ticket');
    }
  }, [recalledStack]);

  const COLUMNS: KOT['status'][] = ['PENDING', 'PREPARING', 'READY'];

  // Ordered visible tickets matching 1–9 bump-bar hotkeys
  const visibleTickets = useMemo(() => {
    const result: any[] = [];
    for (const col of COLUMNS) {
      const colTickets = kots.filter(
        (k) =>
          k.status === col &&
          (stationFilter === 'ALL' || (k.items || []).some((i: any) => i.station === stationFilter))
      );
      result.push(...colTickets);
    }
    return result;
  }, [kots, stationFilter]);

  // Flat list of visible interactive items for arrow-key + Space navigation
  const visibleItemRefs = useMemo(() => {
    const refs: { kotId: string; itemId: string; status: string }[] = [];
    for (const kot of visibleTickets) {
      const kotId = kot._id || kot.id;
      const items =
        stationFilter === 'ALL'
          ? kot.items || []
          : (kot.items || []).filter((i: any) => i.station === stationFilter);
      for (const item of items) {
        refs.push({ kotId, itemId: item._id || item.orderItemId, status: item.status });
      }
    }
    return refs;
  }, [visibleTickets, stationFilter]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      if (target.tagName === 'INPUT' || target.tagName === 'SELECT' || target.tagName === 'TEXTAREA') {
        return;
      }

      if (e.key >= '1' && e.key <= '9') {
        const idx = Number(e.key) - 1;
        if (visibleTickets[idx]) {
          e.preventDefault();
          handleBumpTicket(visibleTickets[idx]);
        }
        return;
      }

      if (e.key.toLowerCase() === 'z') {
        e.preventDefault();
        handleRecallLast();
        return;
      }

      if (e.key.toLowerCase() === 'f') {
        e.preventDefault();
        toggleFullscreen();
        return;
      }

      if (e.key === 'ArrowDown' || e.key === 'ArrowRight') {
        if (visibleItemRefs.length === 0) return;
        e.preventDefault();
        const idx = visibleItemRefs.findIndex(
          (r) => r.kotId === selectedItemRef?.kotId && r.itemId === selectedItemRef?.itemId
        );
        const next = visibleItemRefs[(idx + 1) % visibleItemRefs.length];
        setSelectedItemRef({ kotId: next.kotId, itemId: next.itemId });
        return;
      }

      if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') {
        if (visibleItemRefs.length === 0) return;
        e.preventDefault();
        const idx = visibleItemRefs.findIndex(
          (r) => r.kotId === selectedItemRef?.kotId && r.itemId === selectedItemRef?.itemId
        );
        const prevIdx = idx <= 0 ? visibleItemRefs.length - 1 : idx - 1;
        const next = visibleItemRefs[prevIdx];
        setSelectedItemRef({ kotId: next.kotId, itemId: next.itemId });
        return;
      }

      if (e.key === ' ') {
        if (visibleItemRefs.length === 0) return;
        e.preventDefault();
        const current =
          visibleItemRefs.find(
            (r) => r.kotId === selectedItemRef?.kotId && r.itemId === selectedItemRef?.itemId
          ) || visibleItemRefs[0];
        if (current) {
          setSelectedItemRef({ kotId: current.kotId, itemId: current.itemId });
          handleItemTap(current.kotId, current.itemId, current.status);
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    visibleTickets,
    visibleItemRefs,
    selectedItemRef,
    handleBumpTicket,
    handleRecallLast,
    handleItemTap,
    toggleFullscreen,
  ]);

  const ticketNumberMap = useMemo(() => {
    const map = new Map<string, number>();
    visibleTickets.slice(0, 9).forEach((k, idx) => {
      map.set(k._id || k.id, idx + 1);
    });
    return map;
  }, [visibleTickets]);

  return (
    <div
      className={`h-[100dvh] w-full overflow-hidden flex flex-col transition-colors duration-150 ${
        newOrderFlash ? 'bg-orange-950' : 'bg-gray-950'
      }`}
      style={{ fontFamily: "'Inter', sans-serif" }}
    >
      <GlobalSoundPlayer />

      {/* ── Compact Fullscreen KDS Top Bar ── */}
      <div className="shrink-0 bg-black border-b border-gray-800 px-3 sm:px-4 md:px-6 pt-[calc(0.5rem+env(safe-area-inset-top))] pb-2.5 flex flex-wrap items-center justify-between gap-2 sm:gap-3">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => navigate('/')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-gray-900 hover:bg-gray-800 text-gray-200 border border-gray-700 text-xs font-bold transition-colors"
          >
            <ArrowLeft size={14} /> Exit KDS
          </button>
          <ChefHat size={24} className="text-amber-400" />
          <h1 className="text-amber-400 text-lg md:text-xl font-black tracking-widest uppercase">
            Kitchen Display
          </h1>
          <span className="hidden xl:inline-block text-[11px] text-gray-500 bg-gray-900 border border-gray-800 px-2.5 py-1 rounded">
            [1–9] Bump · [Arrows + Space] Item · [Z] Recall · [F] Fullscreen
          </span>
        </div>

        <div className="flex items-center gap-2 md:gap-3 flex-wrap">
          {/* Station Quick Pills */}
          <div className="hidden md:flex items-center gap-1 bg-gray-900 p-1 rounded-lg border border-gray-800">
            <FlameKindling size={14} className="text-gray-500 mx-1.5" />
            {STATIONS.map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => setStationFilter(s)}
                className={`px-2.5 py-1 rounded text-xs font-bold transition-colors ${
                  stationFilter === s
                    ? 'bg-amber-500 text-black'
                    : 'text-gray-400 hover:text-white hover:bg-gray-800'
                }`}
              >
                {s === 'ALL' ? 'All' : s}
              </button>
            ))}
          </div>

          {/* Mobile Station Select */}
          <select
            value={stationFilter}
            onChange={(e) => setStationFilter(e.target.value)}
            className="md:hidden bg-gray-900 border border-gray-700 text-white rounded px-2.5 py-1.5 text-xs focus:outline-none focus:border-amber-500"
          >
            {STATIONS.map((s) => (
              <option key={s} value={s}>
                {s === 'ALL' ? 'All Stations' : s}
              </option>
            ))}
          </select>

          {/* Recall Last Cleared Button */}
          <button
            type="button"
            disabled={recalledStack.length === 0}
            onClick={handleRecallLast}
            title="Recall last bumped KOT (Hotkey: Z)"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-950/80 hover:bg-amber-900 disabled:opacity-40 disabled:cursor-not-allowed text-amber-200 border border-amber-700/60 text-xs font-bold transition-colors"
          >
            <RotateCcw size={14} />
            Recall ({recalledStack.length})
          </button>

          {/* Sound toggle */}
          <button
            type="button"
            onClick={() => setGlobalMuted(!globalMuted)}
            className={`p-2 rounded-lg border text-xs transition-colors ${
              globalMuted
                ? 'bg-red-950 border-red-800 text-red-300'
                : 'bg-gray-900 border-gray-700 text-emerald-400 hover:bg-gray-800'
            }`}
            title={globalMuted ? 'Unmute alerts' : 'Mute alerts'}
          >
            {globalMuted ? <VolumeX size={16} /> : <Volume2 size={16} />}
          </button>

          {/* QZ Tray Status */}
          <div className="hidden sm:flex items-center gap-1.5 text-xs font-semibold px-2.5 py-1.5 rounded-lg bg-gray-900 border border-gray-800">
            <Printer size={13} className={qzConnected ? 'text-green-400' : 'text-gray-500'} />
            <span className={qzConnected ? 'text-green-400' : 'text-gray-500'}>
              {qzConnected ? 'KOT Print ON' : 'KOT Print OFF'}
            </span>
          </div>

          {/* Fullscreen Toggle */}
          <button
            type="button"
            onClick={toggleFullscreen}
            className="p-2 rounded-lg bg-gray-900 border border-gray-700 text-gray-300 hover:text-white hover:bg-gray-800"
            title="Toggle Fullscreen (Hotkey: F)"
          >
            {isFullscreen ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
          </button>
        </div>
      </div>

      {fetchError && (
        <div className="bg-red-950 border-b border-red-800 text-red-200 px-6 py-2 text-xs flex items-center justify-between">
          <span>{fetchError}</span>
          <button
            type="button"
            onClick={fetchActiveKots}
            className="inline-flex items-center gap-1 px-2.5 py-1 bg-red-800 hover:bg-red-700 rounded font-bold text-white"
          >
            <RefreshCw size={12} /> Retry
          </button>
        </div>
      )}

      {/* ── Mobile Column Switcher (<md) ── */}
      <div className="md:hidden shrink-0 grid grid-cols-3 gap-1.5 px-3 pt-2.5 pb-1 bg-gray-950">
        {COLUMNS.map((col) => {
          const count = kots.filter(
            (k) =>
              k.status === col &&
              (stationFilter === 'ALL' || (k.items || []).some((i: any) => i.station === stationFilter))
          ).length;
          const active = mobileCol === col;
          return (
            <button
              key={col}
              type="button"
              onClick={() => setMobileCol(col)}
              className={`py-2 px-2 rounded-lg text-xs font-bold uppercase tracking-wider border transition-colors flex items-center justify-center gap-1.5 ${
                active
                  ? col === 'PENDING'
                    ? 'bg-red-950 text-red-200 border-red-700'
                    : col === 'PREPARING'
                      ? 'bg-yellow-950 text-yellow-200 border-yellow-700'
                      : 'bg-green-950 text-green-200 border-green-700'
                  : 'bg-gray-900 text-gray-400 border-gray-800'
              }`}
            >
              <span>{col}</span>
              <span className="font-mono text-[11px] bg-black/40 px-1.5 py-0.5 rounded">{count}</span>
            </button>
          );
        })}
      </div>

      {/* ── Kanban Board ── */}
      <div className="flex-1 flex gap-4 overflow-x-auto p-3 sm:p-4 pb-safe min-h-0">
        {COLUMNS.map((col) => {
          const colKots = kots.filter(
            (k) =>
              k.status === col &&
              (stationFilter === 'ALL' || (k.items || []).some((i: any) => i.station === stationFilter))
          );

          return (
            <div
              key={col}
              className={`${mobileCol === col ? 'flex' : 'hidden md:flex'} flex-1 min-w-0 md:min-w-[300px] flex-col rounded-xl border border-gray-800 overflow-hidden bg-gray-900`}
            >
              <div
                className={`shrink-0 px-4 py-3 font-bold tracking-widest text-sm uppercase flex items-center justify-between
                ${col === 'PENDING' ? 'bg-red-950 text-red-300 border-b border-red-900' : ''}
                ${col === 'PREPARING' ? 'bg-yellow-950 text-yellow-300 border-b border-yellow-900' : ''}
                ${col === 'READY' ? 'bg-green-950 text-green-300 border-b border-green-900' : ''}
              `}
              >
                <span>{col}</span>
                <span className="bg-black/40 px-2 py-0.5 rounded text-xs font-mono">
                  {colKots.length}
                </span>
              </div>

              <div className="flex-1 overflow-y-auto p-3 space-y-3">
                {colKots.length === 0 && (
                  <p className="text-center text-gray-700 text-sm pt-8">— empty —</p>
                )}

                {colKots.map((kot) => {
                  const kotId = kot._id || kot.id;
                  const hotkeyNum = ticketNumberMap.get(kotId);
                  const timeInfo = getTicketSlaInfo(kot.createdAt, kot.items, now);
                  const allReady = kot.status === 'READY';
                  const displayItems =
                    stationFilter === 'ALL'
                      ? kot.items
                      : kot.items.filter((i: any) => i.station === stationFilter);

                  return (
                    <div
                      key={kotId}
                      className={`rounded-xl border-2 overflow-hidden transition-shadow ${
                        allReady
                          ? 'border-green-500 shadow-[0_0_20px_rgba(34,197,94,0.25)]'
                          : timeInfo.overdue
                            ? 'border-red-500 shadow-[0_0_16px_rgba(239,68,68,0.25)]'
                            : col === 'PENDING'
                              ? 'border-red-800'
                              : 'border-yellow-800'
                      }`}
                    >
                      {/* Card Header */}
                      <div className="bg-black/60 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2.5 min-w-0 flex-1">
                          {(() => {
                            const badgeLabel = kot.isOnlineOrder ? 'WEB' : String(kot.tableNumber || 'POS');
                            const isLongLabel = badgeLabel.length > 4;
                            return (
                              <div
                                className={`text-black font-black leading-none rounded-lg text-center whitespace-nowrap shrink-0 ${
                                  isLongLabel
                                    ? 'text-xs tracking-wider px-2.5 py-2'
                                    : 'text-xl md:text-2xl px-3 py-1.5 min-w-[46px]'
                                } ${
                                  kot.isOnlineOrder
                                    ? kot.deliveryPlatform === 'ZOMATO'
                                      ? 'bg-red-500'
                                      : kot.deliveryPlatform === 'SWIGGY'
                                        ? 'bg-orange-500'
                                        : kot.deliveryPlatform === 'ONDC'
                                          ? 'bg-blue-500'
                                          : 'bg-purple-300'
                                    : 'bg-white'
                                }`}
                              >
                                {badgeLabel}
                              </div>
                            );
                          })()}
                          <div className="min-w-0 flex-1">
                            <p className="text-gray-200 text-sm font-semibold flex items-center gap-1.5 truncate">
                              <span className="truncate">
                                {kot.isOnlineOrder
                                  ? kot.customerName || 'Online Order'
                                  : kot.waiterName || 'Staff'}
                              </span>
                              {kot.isOnlineOrder && (
                                <span
                                  className={`shrink-0 text-white text-[10px] font-black px-2 py-0.5 rounded uppercase tracking-widest ${
                                    kot.deliveryPlatform === 'ZOMATO'
                                      ? 'bg-red-700'
                                      : kot.deliveryPlatform === 'SWIGGY'
                                        ? 'bg-orange-700'
                                        : kot.deliveryPlatform === 'ONDC'
                                          ? 'bg-blue-700'
                                          : 'bg-purple-600'
                                  }`}
                                >
                                  {kot.deliveryPlatform || 'ONLINE'}
                                </span>
                              )}
                            </p>
                            <div className="flex items-center gap-2 mt-0.5">
                              <p className="text-gray-500 text-xs font-mono shrink-0">
                                #{kotId.slice(-6)}
                              </p>
                              {hotkeyNum && (
                                <span className="text-[10px] font-mono font-bold bg-gray-800 text-amber-300 px-1.5 py-0.5 rounded border border-gray-700 whitespace-nowrap shrink-0">
                                  KEY [{hotkeyNum}]
                                </span>
                              )}
                            </div>
                          </div>
                        </div>

                        <div
                          className={`flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-bold whitespace-nowrap shrink-0 ${timeInfo.classes}`}
                        >
                          <Clock size={12} />
                          {timeInfo.label}
                        </div>
                      </div>

                      {/* Items */}
                      <div className="px-3 py-2 space-y-1.5 bg-gray-950">
                        {displayItems.map((item: any) => {
                          const itemId = item._id || item.orderItemId;
                          const isSelected =
                            selectedItemRef?.kotId === kotId &&
                            selectedItemRef?.itemId === itemId;
                          const itemSla = getItemSlaTag(
                            kot.createdAt,
                            item.preparationTime,
                            now
                          );

                          return (
                            <button
                              key={itemId}
                              type="button"
                              onClick={() => {
                                setSelectedItemRef({ kotId, itemId });
                                handleItemTap(kotId, itemId, item.status);
                              }}
                              className={`w-full text-left px-3 py-2.5 rounded-lg border-l-4 flex items-start justify-between gap-3 transition-all active:scale-[0.98] ${
                                isSelected ? 'ring-2 ring-amber-400' : ''
                              } ${
                                item.status === 'PENDING'
                                  ? 'bg-gray-900 border-red-500 hover:bg-gray-800'
                                  : ''
                              } ${
                                item.status === 'PREPARING'
                                  ? 'bg-yellow-950 border-yellow-500 hover:bg-yellow-900'
                                  : ''
                              } ${
                                item.status === 'READY'
                                  ? 'bg-green-950 border-green-600 opacity-60'
                                  : ''
                              }`}
                            >
                              <div className="flex-1 min-w-0">
                                <p
                                  className={`font-bold text-base leading-snug ${
                                    item.status === 'READY'
                                      ? 'line-through text-gray-500'
                                      : 'text-white'
                                  }`}
                                >
                                  <span className="text-gray-400 mr-1">{item.quantity}×</span>
                                  {item.name}
                                  {item.variantName && item.variantName !== 'Regular' && (
                                    <span className="text-gray-400 text-sm font-normal ml-1">
                                      ({item.variantName})
                                    </span>
                                  )}
                                </p>
                                <div className="flex items-center gap-2 mt-0.5 flex-wrap">
                                  <span className={`text-[11px] ${itemSla.cls}`}>
                                    {itemSla.text}
                                  </span>
                                  {item.station && (
                                    <span className="text-[10px] uppercase tracking-wider text-gray-500 bg-gray-900 px-1.5 py-0.5 rounded">
                                      {item.station}
                                    </span>
                                  )}
                                </div>
                                {item.notes && (
                                  <span className="inline-block mt-1.5 bg-yellow-400 text-black text-xs font-black px-2 py-0.5 rounded uppercase tracking-wide">
                                    ⚠ {item.notes}
                                  </span>
                                )}
                              </div>

                              <div className="shrink-0 mt-0.5">
                                {item.status === 'PENDING' && (
                                  <span className="text-xs text-red-400 font-semibold uppercase">
                                    Tap to start
                                  </span>
                                )}
                                {item.status === 'PREPARING' && (
                                  <span className="text-xs text-yellow-400 font-bold animate-pulse uppercase">
                                    Cooking…
                                  </span>
                                )}
                                {item.status === 'READY' && (
                                  <CheckCircle size={18} className="text-green-400" />
                                )}
                              </div>
                            </button>
                          );
                        })}
                      </div>

                      {/* Notify Waiter CTA */}
                      {allReady && (
                        <button
                          type="button"
                          onClick={() => handleNotifyWaiter(kot)}
                          className="w-full py-3.5 bg-green-600 hover:bg-green-500 text-white font-black text-base md:text-lg tracking-wide flex items-center justify-center gap-2 transition-colors"
                        >
                          <Bell size={20} />
                          ORDER READY — BUMP {hotkeyNum ? `[${hotkeyNum}]` : ''}
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
