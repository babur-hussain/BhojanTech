import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { MenuCategory, MenuItem, Table } from '@restaurant/types';
import { useAuth } from '../context/AuthContext';
import { useNavigate } from 'react-router-dom';
import {
  Clock,
  Plus,
  X,
  Settings,
  Trash2,
  Eye,
  Receipt,
  ArrowRightLeft,
  Search,
  ShoppingBag,
  QrCode,
  Users,
} from 'lucide-react';
import { api } from '../utils/api';
import { useBranchStore } from '../store/branchStore';
import { useSocket } from '../hooks/useSocket';
import { toast, confirmDialog } from '../utils/feedback';
import TablePosDrawer, { TableWithOrder } from '../components/tables/TablePosDrawer';

const SECTION_PRESETS = ['Main Hall', 'AC', 'Non-AC', 'Terrace', 'Bar', 'VIP'];

type StatusFilter = 'ALL' | 'AVAILABLE' | 'RUNNING' | 'BILLED' | 'RESERVED';

function formatTableLabel(num: string | number | undefined | null): string {
  const raw = String(num ?? '').trim();
  if (!raw) return 'Table';
  if (/^\d+$/.test(raw)) return `Table ${raw}`;
  if (/^table\b/i.test(raw)) return raw;
  return raw;
}

export default function Tables() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const { selectedBranchId } = useBranchStore();
  const { subscribe } = useSocket();
  const isAllBranches = selectedBranchId === 'all';

  const [tables, setTables] = useState<TableWithOrder[]>([]);
  const [categories, setCategories] = useState<MenuCategory[]>([]);
  const [menuItems, setMenuItems] = useState<MenuItem[]>([]);
  const [branches, setBranches] = useState<{ _id: string; name: string }[]>([]);
  const [currentTime, setCurrentTime] = useState(new Date());
  const [isDownloading, setIsDownloading] = useState(false);

  // Filters & Modes
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('ALL');
  const [sectionFilter, setSectionFilter] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [moveMode, setMoveMode] = useState(false);
  const [moveSourceTable, setMoveSourceTable] = useState<TableWithOrder | null>(null);

  // Drawer & Modals
  const [drawerState, setDrawerState] = useState<{
    table: TableWithOrder;
    initialTab: 'order' | 'bill' | 'kots';
  } | null>(null);
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [newTable, setNewTable] = useState({ number: '', capacity: 4, section: 'Main Hall' });
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [editingTable, setEditingTable] = useState<TableWithOrder | null>(null);

  const fetchTables = useCallback(async () => {
    try {
      const branchQuery = selectedBranchId && selectedBranchId !== 'all' ? `?branchId=${selectedBranchId}` : '';
      const res = await api.get(`/tables${branchQuery}`);
      setTables(Array.isArray(res.data) ? res.data : []);
    } catch (err) {
      console.error('Failed to fetch tables', err);
    }
  }, [selectedBranchId]);

  const fetchMenuCatalog = useCallback(async () => {
    try {
      const [catRes, itemRes] = await Promise.all([
        api.get('/menu/categories'),
        api.get('/menu/items'),
      ]);
      setCategories(Array.isArray(catRes.data) ? catRes.data : []);
      setMenuItems(Array.isArray(itemRes.data) ? itemRes.data : []);
    } catch (err) {
      console.error('Failed to preload menu catalog', err);
    }
  }, [selectedBranchId]);

  useEffect(() => {
    fetchTables();
    fetchMenuCatalog();
    api.get('/branches').then((res) => setBranches(res.data || [])).catch(() => {});

    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') setCurrentTime(new Date());
    }, 60000);
    return () => clearInterval(timer);
  }, [fetchTables, fetchMenuCatalog]);

  // Real-time table/order sync
  useEffect(() => {
    let debounceTimer: ReturnType<typeof setTimeout> | null = null;
    const scheduleRefresh = () => {
      if (debounceTimer) clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => {
        fetchTables();
      }, 250);
    };
    const unsubs = [
      subscribe('table_update', scheduleRefresh),
      subscribe('order_update', scheduleRefresh),
      subscribe('kot_created', scheduleRefresh),
      subscribe('kot_update', scheduleRefresh),
    ];
    return () => {
      if (debounceTimer) clearTimeout(debounceTimer);
      unsubs.forEach((u) => u());
    };
  }, [subscribe, fetchTables]);

  const handleDownloadQRs = async () => {
    if (!user?.restaurantId) return;
    try {
      setIsDownloading(true);
      const response = await api.get(`/qr/download/restaurant/${user.restaurantId}`, {
        responseType: 'blob',
      });
      const url = window.URL.createObjectURL(new Blob([response.data]));
      const link = document.createElement('a');
      link.href = url;
      link.setAttribute('download', `Table_QRs_${user.restaurantId}.pdf`);
      document.body.appendChild(link);
      link.click();
      if (link.parentNode) link.parentNode.removeChild(link);
      window.URL.revokeObjectURL(url);
    } catch {
      toast.error('Failed to download QR PDF. Please ensure you have the correct permissions.');
    } finally {
      setIsDownloading(false);
    }
  };

  const handleAddTable = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTable.number.trim()) return;
    try {
      setIsSubmitting(true);
      await api.post('/tables', {
        number: newTable.number.trim(),
        capacity: newTable.capacity,
        section: newTable.section.trim() || 'Main Hall',
        branchId: selectedBranchId,
      });
      setIsAddModalOpen(false);
      setNewTable({ number: '', capacity: 4, section: newTable.section });
      await fetchTables();
      toast.success(`Table ${newTable.number.trim()} added`);
    } catch (err: any) {
      toast.error(err?.response?.data?.error || 'Failed to add table');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleUpdateTable = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingTable || !editingTable.number) return;
    try {
      setIsSubmitting(true);
      await api.put(`/tables/${editingTable._id || editingTable.id}`, {
        number: editingTable.number,
        capacity: editingTable.capacity,
        section: editingTable.section || 'Main Hall',
        branchId: editingTable.branchId,
      });
      setEditingTable(null);
      await fetchTables();
      toast.success('Table updated');
    } catch {
      toast.error('Failed to update table');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDeleteTable = async () => {
    if (!editingTable) return;
    const ok = await confirmDialog(`Are you sure you want to delete Table ${editingTable.number}?`, {
      title: 'Delete Table',
      confirmText: 'Delete',
      destructive: true,
    });
    if (!ok) return;
    try {
      setIsSubmitting(true);
      await api.delete(`/tables/${editingTable._id || editingTable.id}`);
      setEditingTable(null);
      await fetchTables();
      toast.success('Table deleted');
    } catch {
      toast.error('Failed to delete table');
    } finally {
      setIsSubmitting(false);
    }
  };

  const getVisualState = (t: TableWithOrder): Exclude<StatusFilter, 'ALL'> => {
    if (t.status === 'RESERVED') return 'RESERVED';
    if (t.status === 'OCCUPIED') {
      const ord = t.currentOrderId && typeof t.currentOrderId === 'object' ? t.currentOrderId : null;
      if (ord?.status === 'BILLED') return 'BILLED';
      return 'RUNNING';
    }
    return 'AVAILABLE';
  };

  const handleTableCardClick = async (table: TableWithOrder, initialTab: 'order' | 'bill' | 'kots' = 'order') => {
    const tId = table._id || table.id;
    if (moveMode) {
      if (!moveSourceTable) {
        const hasOrder = table.status === 'OCCUPIED' && table.currentOrderId;
        if (!hasOrder) {
          toast.info('Select an occupied running table to move first.');
          return;
        }
        setMoveSourceTable(table);
        toast.info(`Selected ${formatTableLabel(table.number)}. Now tap an empty table to move this order.`);
        return;
      }

      const sourceId = moveSourceTable._id || moveSourceTable.id;
      if (sourceId === tId) {
        setMoveSourceTable(null);
        return;
      }
      if (table.status === 'OCCUPIED') {
        toast.warning(`${formatTableLabel(table.number)} is already occupied.`);
        return;
      }

      const ordId =
        typeof moveSourceTable.currentOrderId === 'object'
          ? moveSourceTable.currentOrderId._id || moveSourceTable.currentOrderId.id
          : moveSourceTable.currentOrderId;
      if (!ordId) {
        setMoveSourceTable(null);
        return;
      }

      try {
        await api.post(`/orders/${ordId}/transfer`, { targetTableId: tId });
        toast.success(`Moved ${formatTableLabel(moveSourceTable.number)} → ${formatTableLabel(table.number)}`);
        setMoveSourceTable(null);
        setMoveMode(false);
        await fetchTables();
      } catch (err: any) {
        toast.error(err?.response?.data?.error || 'Could not shift table');
      }
      return;
    }

    setDrawerState({ table, initialTab });
  };

  const formatTurnTime = (seatedAt?: Date | string) => {
    if (!seatedAt) return '';
    const seatedDate = seatedAt instanceof Date ? seatedAt : new Date(seatedAt);
    if (isNaN(seatedDate.getTime())) return '';
    const diffMins = Math.max(0, Math.floor((currentTime.getTime() - seatedDate.getTime()) / 60000));
    const hrs = Math.floor(diffMins / 60);
    const mins = diffMins % 60;
    return hrs > 0 ? `${hrs}h ${mins}m` : `${mins}m`;
  };

  const counts = useMemo(() => {
    const res = { ALL: tables.length, AVAILABLE: 0, RUNNING: 0, BILLED: 0, RESERVED: 0 };
    for (const t of tables) {
      res[getVisualState(t)] += 1;
    }
    return res;
  }, [tables]);

  const floorMetrics = useMemo(() => {
    let totalSeats = 0;
    let activeTotal = 0;
    for (const t of tables) {
      totalSeats += Number(t.capacity || 0);
      const ord = t.currentOrderId && typeof t.currentOrderId === 'object' ? t.currentOrderId : null;
      if (ord) activeTotal += Number(ord.totalAmountINR || 0);
    }
    const occupiedCount = counts.RUNNING + counts.BILLED;
    const occupancyPct = tables.length > 0 ? Math.round((occupiedCount / tables.length) * 100) : 0;
    return { totalSeats, activeTotal, occupiedCount, occupancyPct };
  }, [tables, counts]);

  const sections = useMemo(() => {
    const set = new Set<string>();
    tables.forEach((t) => set.add((t.section || 'Main Hall').trim() || 'Main Hall'));
    return Array.from(set);
  }, [tables]);

  const filteredTables = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return tables.filter((t) => {
      const state = getVisualState(t);
      if (statusFilter !== 'ALL' && state !== statusFilter) return false;
      const sec = (t.section || 'Main Hall').trim() || 'Main Hall';
      if (sectionFilter !== 'ALL' && sec !== sectionFilter) return false;
      if (q) {
        const ord = t.currentOrderId && typeof t.currentOrderId === 'object' ? t.currentOrderId : null;
        const matchNum = String(t.number).toLowerCase().includes(q);
        const matchWaiter = ord?.waiterName?.toLowerCase().includes(q);
        const matchCust = ord?.customerName?.toLowerCase().includes(q);
        if (!matchNum && !matchWaiter && !matchCust) return false;
      }
      return true;
    });
  }, [tables, statusFilter, sectionFilter, searchQuery]);

  const groupedBySection = useMemo(() => {
    const map = new Map<string, TableWithOrder[]>();
    for (const t of filteredTables) {
      const sec = (t.section || 'Main Hall').trim() || 'Main Hall';
      const list = map.get(sec) || [];
      list.push(t);
      map.set(sec, list);
    }
    return Array.from(map.entries());
  }, [filteredTables]);

  return (
    <div className="h-full flex flex-col space-y-5">
      {/* Header Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-2xl font-bold text-[#1D1D1F] tracking-tight">
              Table View & Floor POS
            </h1>
            {tables.length > 0 && (
              <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-white border border-black/[0.06] text-[#6E6E73] shadow-apple-sm tabular-nums">
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    floorMetrics.occupiedCount > 0 ? 'bg-sky-500' : 'bg-emerald-500'
                  }`}
                />
                {floorMetrics.occupiedCount}/{tables.length} occupied · {floorMetrics.totalSeats} seats
                {floorMetrics.activeTotal > 0 && (
                  <span className="text-[#1D1D1F] font-bold">
                    · ₹{Math.round(floorMetrics.activeTotal).toLocaleString('en-IN')} live
                  </span>
                )}
              </span>
            )}
          </div>
          <p className="text-xs text-[#6E6E73] mt-1">
            Tap any table to add dishes, fire kitchen KOTs, or generate an invoice.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setMoveMode((m) => !m);
              setMoveSourceTable(null);
            }}
            disabled={tables.length < 2}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-xl border transition-all shadow-apple-sm disabled:opacity-45 ${
              moveMode
                ? 'bg-amber-600 text-white border-amber-600'
                : 'bg-white text-[#1D1D1F] border-black/[0.08] hover:bg-gray-50'
            }`}
          >
            <ArrowRightLeft size={14} />
            {moveMode
              ? moveSourceTable
                ? `Moving ${formatTableLabel(moveSourceTable.number)}`
                : 'Cancel Move'
              : 'Shift / Move Table'}
          </button>

          <button
            type="button"
            onClick={() => navigate('/pos')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-saffron hover:bg-orange-600 rounded-xl transition-all shadow-apple-sm"
          >
            <ShoppingBag size={14} />
            Takeaway / Direct POS
          </button>

          <button
            type="button"
            onClick={() => setIsAddModalOpen(true)}
            disabled={isAllBranches}
            title={isAllBranches ? 'Select a specific branch to add tables' : ''}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white rounded-xl transition-all shadow-apple-sm ${
              isAllBranches ? 'bg-gray-400 cursor-not-allowed' : 'bg-maroon hover:bg-maroon/90'
            }`}
          >
            <Plus size={14} /> Add Table
          </button>

          <button
            type="button"
            onClick={handleDownloadQRs}
            disabled={isDownloading || tables.length === 0}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-[#1D1D1F] bg-white hover:bg-gray-50 border border-black/[0.08] rounded-xl transition-all shadow-apple-sm disabled:opacity-45"
          >
            <QrCode size={14} className="text-[#6E6E73]" />
            {isDownloading ? 'Generating...' : 'QR PDF'}
          </button>
        </div>
      </div>

      {/* Move Mode Contextual Banner */}
      {moveMode && (
        <div className="bg-amber-50/90 border border-amber-200 rounded-2xl px-4 py-2.5 flex items-center justify-between gap-3 shadow-apple-sm">
          <div className="flex items-center gap-2.5 text-xs text-amber-900 font-medium">
            <ArrowRightLeft size={15} className="text-amber-600 shrink-0" />
            <span>
              {moveSourceTable
                ? `Moving ${formatTableLabel(moveSourceTable.number)} — tap any available table to transfer this running order.`
                : 'Step 1: Tap any occupied running table you want to shift.'}
            </span>
          </div>
          <button
            type="button"
            onClick={() => {
              setMoveMode(false);
              setMoveSourceTable(null);
            }}
            className="text-xs font-semibold text-amber-800 hover:text-amber-950 px-2.5 py-1 rounded-lg hover:bg-amber-100 transition-colors"
          >
            Cancel
          </button>
        </div>
      )}

      {/* Segmented Status Filter + Section Filter + Search */}
      <div className="bg-white rounded-2xl border border-black/[0.06] shadow-apple-sm p-2.5 flex flex-wrap items-center justify-between gap-3">
        <div className="bg-[#F2F2F4] p-1 rounded-xl flex flex-wrap items-center gap-0.5">
          {(
            [
              { id: 'ALL', label: 'All', dot: 'bg-gray-400' },
              { id: 'AVAILABLE', label: 'Available', dot: 'bg-emerald-500' },
              { id: 'RUNNING', label: 'Running', dot: 'bg-sky-500' },
              { id: 'BILLED', label: 'Billed', dot: 'bg-emerald-600' },
              { id: 'RESERVED', label: 'Reserved', dot: 'bg-amber-500' },
            ] as const
          ).map((pill) => {
            const active = statusFilter === pill.id;
            return (
              <button
                key={pill.id}
                type="button"
                onClick={() => setStatusFilter(pill.id)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs rounded-lg transition-all ${
                  active
                    ? 'bg-white text-[#1D1D1F] font-semibold shadow-sm'
                    : 'text-[#6E6E73] hover:text-[#1D1D1F] font-medium'
                }`}
              >
                <span className={`w-1.5 h-1.5 rounded-full ${pill.dot}`} />
                <span>{pill.label}</span>
                <span
                  className={`tabular-nums text-[11px] ${
                    active ? 'text-[#6E6E73]' : 'text-gray-400'
                  }`}
                >
                  {counts[pill.id]}
                </span>
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {sections.length > 1 && (
            <select
              value={sectionFilter}
              onChange={(e) => setSectionFilter(e.target.value)}
              className="px-3 py-1.5 text-xs font-medium text-[#1D1D1F] bg-[#F5F5F7] border border-black/[0.06] rounded-xl focus:outline-none focus:bg-white focus:border-maroon/40"
            >
              <option value="ALL">All Floor Sections</option>
              {sections.map((sec) => (
                <option key={sec} value={sec}>
                  {sec}
                </option>
              ))}
            </select>
          )}

          <div className="relative">
            <Search size={13} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Find table or guest..."
              className="pl-8 pr-7 py-1.5 text-xs text-[#1D1D1F] bg-[#F5F5F7] border border-black/[0.06] rounded-xl focus:outline-none focus:bg-white focus:border-maroon/40 focus:ring-2 focus:ring-maroon/10 w-48 transition-all"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-700"
                aria-label="Clear search"
              >
                <X size={12} />
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Floor Grid */}
      {tables.length === 0 ? (
        <div className="flex-1 flex flex-col items-center justify-center bg-white rounded-2xl border border-dashed border-gray-300/80 shadow-apple-sm p-12">
          <div className="w-14 h-14 bg-[#F5F5F7] rounded-2xl flex items-center justify-center mb-3.5 border border-black/[0.05]">
            <Plus className="text-[#6E6E73] w-7 h-7" />
          </div>
          <h3 className="text-base font-bold text-[#1D1D1F] mb-1">No tables configured</h3>
          <p className="text-[#6E6E73] text-xs mb-5 text-center max-w-sm">
            Add your dining tables to take orders, fire KOTs, and generate table invoices.
          </p>
          <button
            type="button"
            onClick={() => setIsAddModalOpen(true)}
            disabled={isAllBranches}
            className="text-white px-5 py-2.5 rounded-xl text-xs font-semibold bg-maroon hover:bg-maroon/90 inline-flex items-center gap-2 shadow-apple-sm disabled:opacity-50"
          >
            <Plus size={15} /> Add First Table
          </button>
        </div>
      ) : groupedBySection.length === 0 ? (
        <div className="bg-white rounded-2xl border border-black/[0.06] shadow-apple-sm p-10 text-center text-xs text-[#6E6E73]">
          No tables match the current filter.
        </div>
      ) : (
        <div className="space-y-7 pb-8">
          {groupedBySection.map(([secName, secTables]) => {
            const secActiveCount = secTables.filter((t) => {
              const s = getVisualState(t);
              return s === 'RUNNING' || s === 'BILLED';
            }).length;

            return (
              <section key={secName} className="space-y-3.5">
                <div className="flex items-center gap-3 px-0.5">
                  <div className="flex items-center gap-2">
                    <h2 className="text-[13px] font-semibold text-[#1D1D1F] tracking-tight">
                      {secName}
                    </h2>
                    <span className="px-2 py-0.5 text-[11px] font-medium rounded-full bg-black/[0.05] text-[#6E6E73] tabular-nums">
                      {secTables.length}
                    </span>
                    {secActiveCount > 0 && (
                      <span className="px-2 py-0.5 text-[11px] font-semibold rounded-full bg-sky-50 text-sky-700 border border-sky-200/70 tabular-nums">
                        {secActiveCount} active
                      </span>
                    )}
                  </div>
                  <div className="h-px flex-1 bg-black/[0.06]" />
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-3.5">
                  {secTables.map((table) => {
                    const tId = table._id || table.id;
                    const label = formatTableLabel(table.number);
                    const state = getVisualState(table);
                    const ord =
                      table.currentOrderId && typeof table.currentOrderId === 'object'
                        ? table.currentOrderId
                        : null;
                    const orderItems: any[] = Array.isArray(ord?.items) ? ord.items : [];
                    const unsentCount = orderItems.filter((i) => !i.sentToKitchen).length;
                    const runningTotal = Number(ord?.totalAmountINR || 0);
                    const isMoveSource = (moveSourceTable?._id || moveSourceTable?.id) === tId;

                    const cardClasses = isMoveSource
                      ? 'bg-amber-50/90 border-amber-500 ring-2 ring-amber-400/40 shadow-apple-card'
                      : state === 'BILLED'
                      ? 'bg-[#ECFDF5] border-emerald-300/80 hover:border-emerald-500 shadow-apple-sm hover:shadow-apple-card hover:-translate-y-0.5'
                      : state === 'RUNNING'
                      ? 'bg-[#F0F7FF] border-sky-200/90 hover:border-sky-400 shadow-apple-sm hover:shadow-apple-card hover:-translate-y-0.5'
                      : state === 'RESERVED'
                      ? 'bg-[#FFFBEB] border-amber-200/90 hover:border-amber-400 shadow-apple-sm hover:shadow-apple-card hover:-translate-y-0.5'
                      : 'bg-white border-black/[0.07] hover:border-black/[0.16] shadow-apple-sm hover:shadow-apple-card hover:-translate-y-0.5';

                    const topAccentClass = isMoveSource
                      ? 'bg-amber-500'
                      : state === 'BILLED'
                      ? 'bg-emerald-500'
                      : state === 'RUNNING'
                      ? 'bg-sky-500'
                      : state === 'RESERVED'
                      ? 'bg-amber-400'
                      : 'bg-transparent group-hover:bg-maroon/75 transition-colors';

                    return (
                      <div
                        key={tId}
                        onClick={() => handleTableCardClick(table, state === 'BILLED' ? 'bill' : 'order')}
                        className={`cursor-pointer rounded-2xl p-4 flex flex-col justify-between min-h-[140px] transition-all duration-150 relative group border overflow-hidden ${cardClasses}`}
                      >
                        <div className={`absolute inset-x-0 top-0 h-[3px] ${topAccentClass}`} />

                        {/* Top row: Table label & gear */}
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="text-[15px] font-semibold text-[#1D1D1F] leading-snug tracking-tight truncate">
                              {label}
                            </div>
                            <div className="inline-flex items-center gap-1 mt-0.5 text-[11px] text-[#6E6E73] font-medium">
                              <Users size={11} className="opacity-75 shrink-0" />
                              <span>{table.capacity} seats</span>
                            </div>
                          </div>

                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setEditingTable(table);
                            }}
                            className="w-7 h-7 flex items-center justify-center text-gray-400 hover:text-[#1D1D1F] bg-white/80 hover:bg-white rounded-lg opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transition-all border border-black/[0.06] shrink-0"
                            aria-label={`${label} settings`}
                          >
                            <Settings size={13} />
                          </button>
                        </div>

                        {/* Middle status / running ₹ total */}
                        {ord ? (
                          <div className="my-2.5">
                            <div className="text-xl font-bold text-[#1D1D1F] tabular-nums tracking-tight leading-none">
                              ₹{Math.round(runningTotal).toLocaleString('en-IN')}
                            </div>
                            <div className="flex flex-wrap items-center gap-1.5 mt-1.5">
                              <span className="text-[11px] font-medium text-[#6E6E73]">
                                {orderItems.length} item{orderItems.length !== 1 ? 's' : ''}
                              </span>
                              {ord.customerName && (
                                <span className="text-[11px] text-[#6E6E73] truncate max-w-[90px]">
                                  · {ord.customerName}
                                </span>
                              )}
                              {unsentCount > 0 && (
                                <span className="px-1.5 py-0.5 text-[10px] font-semibold bg-amber-100 text-amber-800 rounded-md border border-amber-200/80">
                                  {unsentCount} unsent
                                </span>
                              )}
                            </div>
                          </div>
                        ) : state === 'RESERVED' ? (
                          <div className="my-2.5">
                            <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold px-2.5 py-1 rounded-lg bg-amber-100/90 text-amber-800 border border-amber-200/70">
                              <span className="w-1.5 h-1.5 rounded-full bg-amber-500" />
                              Reserved
                            </span>
                          </div>
                        ) : (
                          <div className="flex-1" />
                        )}

                        {/* Bottom bar */}
                        <div className="flex items-center justify-between gap-1.5 pt-2.5 border-t border-black/[0.05]">
                          {ord ? (
                            <>
                              <span
                                className={`inline-flex items-center gap-1 text-[11px] font-semibold tabular-nums ${
                                  state === 'BILLED' ? 'text-emerald-700' : 'text-sky-700'
                                }`}
                              >
                                {state === 'BILLED' ? (
                                  <>
                                    <Receipt size={11} />
                                    Bill Printed
                                  </>
                                ) : (
                                  <>
                                    <Clock size={11} />
                                    {formatTurnTime(table.seatedAt || ord.createdAt) || 'Open'}
                                  </>
                                )}
                              </span>

                              <div className="flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handleTableCardClick(table, 'order');
                                  }}
                                  title="Open order & add items"
                                  className="w-6 h-6 flex items-center justify-center rounded-lg bg-white/90 hover:bg-white text-gray-700 border border-black/[0.08] shadow-xs transition-colors"
                                >
                                  <Eye size={12} />
                                </button>
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handleTableCardClick(table, 'bill');
                                  }}
                                  title="Create invoice / collect payment"
                                  className="w-6 h-6 flex items-center justify-center rounded-lg bg-white/90 hover:bg-white text-maroon border border-black/[0.08] shadow-xs transition-colors"
                                >
                                  <Receipt size={12} />
                                </button>
                              </div>
                            </>
                          ) : state === 'RESERVED' ? (
                            <>
                              <span className="text-[11px] font-medium text-amber-700">
                                Hold for guest
                              </span>
                              <span className="inline-flex items-center gap-0.5 text-[11px] font-semibold text-amber-800 opacity-0 group-hover:opacity-100 transition-opacity">
                                <Plus size={12} /> Order
                              </span>
                            </>
                          ) : (
                            <>
                              <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[#6E6E73]">
                                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                                Available
                              </span>
                              <span className="inline-flex items-center gap-0.5 text-[11px] font-semibold text-gray-400 group-hover:text-maroon transition-colors">
                                <Plus size={12} /> Order
                              </span>
                            </>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
            );
          })}
        </div>
      )}

      {/* Table POS & Invoicing Drawer */}
      {drawerState && (
        <TablePosDrawer
          table={drawerState.table}
          allTables={tables}
          categories={categories}
          menuItems={menuItems}
          initialTab={drawerState.initialTab}
          onClose={() => setDrawerState(null)}
          onRefreshFloor={fetchTables}
        />
      )}

      {/* Add Table Modal */}
      {isAddModalOpen && (
        <div className="fixed inset-0 bg-black/40 backdrop-blur-[2px] flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-2xl p-6 w-full max-w-md shadow-apple-float border border-black/[0.08]">
            <div className="flex justify-between items-center mb-5 border-b border-black/[0.06] pb-3.5">
              <div>
                <h2 className="text-base font-bold text-[#1D1D1F]">Add New Table</h2>
                <p className="text-xs text-[#6E6E73]">Add a table or private booth to your floor map.</p>
              </div>
              <button
                type="button"
                onClick={() => setIsAddModalOpen(false)}
                className="w-8 h-8 rounded-lg flex items-center justify-center text-gray-400 hover:text-gray-700 hover:bg-gray-100 transition-colors"
              >
                <X size={18} />
              </button>
            </div>
            <form onSubmit={handleAddTable} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-[#1D1D1F] mb-1.5">
                  Table Number / Name
                </label>
                <input
                  required
                  autoFocus
                  type="text"
                  placeholder="e.g. 5, VIP-1, Terrace-2"
                  value={newTable.number}
                  onChange={(e) => setNewTable({ ...newTable, number: e.target.value })}
                  className="w-full border border-black/[0.12] rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-maroon/15 focus:border-maroon"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[#1D1D1F] mb-1.5">
                    Section / Zone
                  </label>
                  <input
                    type="text"
                    list="table-section-presets"
                    value={newTable.section}
                    onChange={(e) => setNewTable({ ...newTable, section: e.target.value })}
                    placeholder="Main Hall"
                    className="w-full border border-black/[0.12] rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-maroon/15 focus:border-maroon"
                  />
                  <datalist id="table-section-presets">
                    {SECTION_PRESETS.map((s) => (
                      <option key={s} value={s} />
                    ))}
                  </datalist>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#1D1D1F] mb-1.5">
                    Seating Capacity
                  </label>
                  <input
                    required
                    type="number"
                    min="1"
                    max="50"
                    value={newTable.capacity}
                    onChange={(e) =>
                      setNewTable({ ...newTable, capacity: parseInt(e.target.value, 10) || 1 })
                    }
                    className="w-full border border-black/[0.12] rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-maroon/15 focus:border-maroon"
                  />
                </div>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {SECTION_PRESETS.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setNewTable({ ...newTable, section: preset })}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-medium border transition-colors ${
                      newTable.section === preset
                        ? 'bg-maroon/10 border-maroon/30 text-maroon font-semibold'
                        : 'bg-[#F5F5F7] border-transparent text-[#6E6E73] hover:text-[#1D1D1F]'
                    }`}
                  >
                    {preset}
                  </button>
                ))}
              </div>
              <div className="flex gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => setIsAddModalOpen(false)}
                  className="flex-1 border border-black/[0.1] text-[#1D1D1F] py-2.5 rounded-xl text-xs font-semibold hover:bg-gray-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="flex-1 bg-maroon text-white py-2.5 rounded-xl text-xs font-semibold hover:bg-maroon/90 disabled:opacity-50 shadow-apple-sm"
                >
                  {isSubmitting ? 'Saving...' : 'Add Table'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Edit Table Modal */}
      {editingTable && (
        <div className="fixed inset-0 bg-black/40 backdrop-blur-[2px] flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-2xl p-6 w-full max-w-md shadow-apple-float border border-black/[0.08]">
            <div className="flex justify-between items-center mb-5 border-b border-black/[0.06] pb-3.5">
              <div>
                <h2 className="text-base font-bold text-[#1D1D1F]">Edit Table Settings</h2>
                <p className="text-xs text-[#6E6E73]">
                  Update name, floor zone, capacity, or branch assignment.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditingTable(null)}
                className="w-8 h-8 rounded-lg flex items-center justify-center text-gray-400 hover:text-gray-700 hover:bg-gray-100 transition-colors"
              >
                <X size={18} />
              </button>
            </div>
            <form onSubmit={handleUpdateTable} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-[#1D1D1F] mb-1.5">
                  Table Number / Name
                </label>
                <input
                  required
                  type="text"
                  value={editingTable.number}
                  onChange={(e) => setEditingTable({ ...editingTable, number: e.target.value })}
                  className="w-full border border-black/[0.12] rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-maroon/15 focus:border-maroon"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[#1D1D1F] mb-1.5">
                    Section / Zone
                  </label>
                  <input
                    type="text"
                    list="table-section-presets"
                    value={editingTable.section || 'Main Hall'}
                    onChange={(e) => setEditingTable({ ...editingTable, section: e.target.value })}
                    className="w-full border border-black/[0.12] rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-maroon/15 focus:border-maroon"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#1D1D1F] mb-1.5">
                    Seating Capacity
                  </label>
                  <input
                    required
                    type="number"
                    min="1"
                    max="50"
                    value={editingTable.capacity}
                    onChange={(e) =>
                      setEditingTable({ ...editingTable, capacity: parseInt(e.target.value, 10) || 1 })
                    }
                    className="w-full border border-black/[0.12] rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-maroon/15 focus:border-maroon"
                  />
                </div>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {SECTION_PRESETS.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setEditingTable({ ...editingTable, section: preset })}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-medium border transition-colors ${
                      (editingTable.section || 'Main Hall') === preset
                        ? 'bg-maroon/10 border-maroon/30 text-maroon font-semibold'
                        : 'bg-[#F5F5F7] border-transparent text-[#6E6E73] hover:text-[#1D1D1F]'
                    }`}
                  >
                    {preset}
                  </button>
                ))}
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#1D1D1F] mb-1.5">
                  Assigned Branch
                </label>
                <select
                  required
                  value={editingTable.branchId || ''}
                  onChange={(e) => setEditingTable({ ...editingTable, branchId: e.target.value })}
                  className="w-full border border-black/[0.12] rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-maroon/15 focus:border-maroon"
                >
                  <option value="" disabled>
                    Select Branch
                  </option>
                  {branches.map((b) => (
                    <option key={b._id} value={b._id}>
                      {b.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex justify-between items-center pt-2">
                <button
                  type="button"
                  onClick={handleDeleteTable}
                  disabled={isSubmitting}
                  className="flex items-center gap-1.5 text-red-600 hover:bg-red-50 px-3 py-2 rounded-xl text-xs font-semibold transition-colors"
                >
                  <Trash2 size={14} /> Delete
                </button>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setEditingTable(null)}
                    className="border border-black/[0.1] text-[#1D1D1F] px-4 py-2 rounded-xl text-xs font-semibold hover:bg-gray-50"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={isSubmitting}
                    className="bg-maroon text-white px-5 py-2 rounded-xl text-xs font-semibold hover:bg-maroon/90 disabled:opacity-50 shadow-apple-sm"
                  >
                    {isSubmitting ? 'Saving...' : 'Save'}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
