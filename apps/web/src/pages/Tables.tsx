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
} from 'lucide-react';
import { api } from '../utils/api';
import { useBranchStore } from '../store/branchStore';
import { useSocket } from '../hooks/useSocket';
import { toast, confirmDialog } from '../utils/feedback';
import TablePosDrawer, { TableWithOrder } from '../components/tables/TablePosDrawer';

const SECTION_PRESETS = ['Main Hall', 'AC', 'Non-AC', 'Terrace', 'Bar', 'VIP'];

type StatusFilter = 'ALL' | 'AVAILABLE' | 'RUNNING' | 'BILLED' | 'RESERVED';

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
        toast.info(`Selected Table ${table.number}. Now tap an empty table to move this order.`);
        return;
      }

      const sourceId = moveSourceTable._id || moveSourceTable.id;
      if (sourceId === tId) {
        setMoveSourceTable(null);
        return;
      }
      if (table.status === 'OCCUPIED') {
        toast.warning(`Table ${table.number} is already occupied.`);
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
        toast.success(`Moved Table ${moveSourceTable.number} → Table ${table.number}`);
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
    <div className="h-full flex flex-col space-y-4">
      {/* Header Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-[#1D1D1F] tracking-tight">
            Table View & Floor POS
          </h1>
          <p className="text-xs text-gray-500 mt-0.5">
            Tap any table to add dishes, fire kitchen KOTs, or create an invoice directly.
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
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg border transition-colors ${
              moveMode
                ? 'bg-amber-600 text-white border-amber-600'
                : 'bg-white text-gray-700 border-gray-300 hover:bg-gray-50'
            }`}
          >
            <ArrowRightLeft size={14} />
            {moveMode
              ? moveSourceTable
                ? `Moving T${moveSourceTable.number} (Pick Target)`
                : 'Pick Running Table...'
              : 'Shift / Move Table'}
          </button>

          <button
            type="button"
            onClick={() => navigate('/pos')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-saffron hover:bg-orange-600 rounded-lg transition-colors"
          >
            <ShoppingBag size={14} />
            Takeaway / Direct POS
          </button>

          <button
            type="button"
            onClick={() => setIsAddModalOpen(true)}
            disabled={isAllBranches}
            title={isAllBranches ? 'Select a specific branch to add tables' : ''}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white rounded-lg transition-colors ${
              isAllBranches ? 'bg-gray-400 cursor-not-allowed' : 'bg-maroon hover:bg-maroon/90'
            }`}
          >
            <Plus size={14} /> Add Table
          </button>

          <button
            type="button"
            onClick={handleDownloadQRs}
            disabled={isDownloading || tables.length === 0}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-gray-700 bg-white hover:bg-gray-50 border border-gray-300 rounded-lg transition-colors disabled:opacity-45"
          >
            <QrCode size={14} />
            {isDownloading ? 'Generating...' : 'QR PDF'}
          </button>
        </div>
      </div>

      {/* Status Filter Legend + Section Filter + Search */}
      <div className="bg-white rounded-xl border border-black/[0.08] p-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              { id: 'ALL', label: 'All', dot: 'bg-gray-400' },
              { id: 'AVAILABLE', label: 'Blank', dot: 'bg-emerald-500' },
              { id: 'RUNNING', label: 'Running', dot: 'bg-sky-500' },
              { id: 'BILLED', label: 'Billed (Unpaid)', dot: 'bg-emerald-600' },
              { id: 'RESERVED', label: 'Reserved', dot: 'bg-amber-500' },
            ] as const
          ).map((pill) => (
            <button
              key={pill.id}
              type="button"
              onClick={() => setStatusFilter(pill.id)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors ${
                statusFilter === pill.id
                  ? 'bg-gray-900 text-white border-gray-900'
                  : 'bg-gray-50 text-gray-700 border-gray-200 hover:bg-gray-100'
              }`}
            >
              <span className={`w-2 h-2 rounded-full ${pill.dot}`} />
              <span>{pill.label}</span>
              <span className="opacity-75 tabular-nums">({counts[pill.id]})</span>
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {sections.length > 1 && (
            <select
              value={sectionFilter}
              onChange={(e) => setSectionFilter(e.target.value)}
              className="px-3 py-1.5 text-xs font-medium bg-gray-50 border border-gray-200 rounded-lg focus:outline-none focus:border-maroon"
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
            <Search size={14} className="absolute left-2.5 top-2 text-gray-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Find table or guest..."
              className="pl-8 pr-3 py-1.5 text-xs bg-gray-50 border border-gray-200 rounded-lg focus:outline-none focus:bg-white focus:border-maroon w-44"
            />
          </div>
        </div>
      </div>

      {/* Floor Grid */}
      {tables.length === 0 ? (
        <div className="flex-1 flex flex-col items-center justify-center bg-white rounded-2xl border border-dashed border-gray-300 p-12">
          <div className="w-16 h-16 bg-gray-100 rounded-full flex items-center justify-center mb-3">
            <Plus className="text-gray-400 w-8 h-8" />
          </div>
          <h3 className="text-lg font-bold text-gray-800 mb-1">No tables configured</h3>
          <p className="text-gray-500 text-sm mb-5">
            Add your dining tables to take orders, fire KOTs, and generate table invoices.
          </p>
          <button
            type="button"
            onClick={() => setIsAddModalOpen(true)}
            disabled={isAllBranches}
            className="text-white px-5 py-2 rounded-lg font-semibold bg-maroon hover:bg-maroon/90 inline-flex items-center gap-2 disabled:opacity-50"
          >
            <Plus size={16} /> Add First Table
          </button>
        </div>
      ) : groupedBySection.length === 0 ? (
        <div className="bg-white rounded-2xl border border-gray-200 p-10 text-center text-sm text-gray-500">
          No tables match the current filter.
        </div>
      ) : (
        <div className="space-y-6 pb-8">
          {groupedBySection.map(([secName, secTables]) => (
            <section key={secName} className="space-y-3">
              <div className="flex items-center justify-between px-1">
                <h2 className="text-xs font-semibold uppercase tracking-wider text-gray-500">
                  {secName} · {secTables.length} tables
                </h2>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-3.5">
                {secTables.map((table) => {
                  const tId = table._id || table.id;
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
                    ? 'bg-amber-50 border-amber-500 ring-2 ring-amber-400/50'
                    : state === 'BILLED'
                    ? 'bg-emerald-50/80 border-emerald-400/70 hover:border-emerald-500'
                    : state === 'RUNNING'
                    ? 'bg-sky-50/80 border-sky-300 hover:border-sky-500'
                    : state === 'RESERVED'
                    ? 'bg-amber-50/70 border-amber-300 hover:border-amber-400'
                    : 'bg-white border-gray-200 hover:border-gray-400';

                  return (
                    <div
                      key={tId}
                      onClick={() => handleTableCardClick(table, state === 'BILLED' ? 'bill' : 'order')}
                      className={`cursor-pointer rounded-xl p-3.5 flex flex-col justify-between min-h-[132px] transition-all duration-150 hover:shadow-md relative group border ${cardClasses}`}
                    >
                      {/* Top row: Table label & gear */}
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="text-base font-bold text-[#1D1D1F] leading-tight">
                            Table {table.number}
                          </div>
                          <div className="text-[11px] text-gray-500 font-medium">
                            {table.capacity} seats
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setEditingTable(table);
                          }}
                          className="p-1 text-gray-400 hover:text-gray-800 bg-white/80 rounded-md opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity border border-black/[0.06]"
                          aria-label={`Table ${table.number} settings`}
                        >
                          <Settings size={13} />
                        </button>
                      </div>

                      {/* Middle status / running ₹ total */}
                      {ord ? (
                        <div className="my-2">
                          <div className="text-lg font-bold text-[#1D1D1F] tabular-nums">
                            ₹{runningTotal.toFixed(0)}
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5 mt-0.5">
                            <span className="text-[11px] text-gray-600">
                              {orderItems.length} item{orderItems.length !== 1 ? 's' : ''}
                            </span>
                            {unsentCount > 0 && (
                              <span className="px-1.5 py-0.5 text-[10px] font-semibold bg-amber-100 text-amber-800 rounded">
                                {unsentCount} unsent
                              </span>
                            )}
                          </div>
                        </div>
                      ) : (
                        <div className="my-2">
                          <span
                            className={`inline-block text-[11px] font-semibold px-2 py-0.5 rounded-full ${
                              state === 'RESERVED'
                                ? 'bg-amber-100 text-amber-800'
                                : 'bg-gray-100 text-gray-600'
                            }`}
                          >
                            {state === 'RESERVED' ? 'Reserved' : 'Blank Table'}
                          </span>
                        </div>
                      )}

                      {/* Bottom bar: Timer & Quick Icons */}
                      <div className="flex items-center justify-between gap-1 pt-1.5 border-t border-black/[0.05]">
                        {ord ? (
                          <>
                            <span
                              className={`inline-flex items-center gap-1 text-[11px] font-semibold tabular-nums ${
                                state === 'BILLED' ? 'text-emerald-700' : 'text-sky-700'
                              }`}
                            >
                              <Clock size={11} />
                              {state === 'BILLED'
                                ? 'Billed'
                                : formatTurnTime(table.seatedAt || ord.createdAt) || 'Open'}
                            </span>

                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleTableCardClick(table, 'order');
                                }}
                                title="Open order & add items"
                                className="p-1 rounded bg-white/90 hover:bg-white text-gray-700 border border-black/[0.08]"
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
                                className="p-1 rounded bg-white/90 hover:bg-white text-maroon border border-black/[0.08]"
                              >
                                <Receipt size={12} />
                              </button>
                            </div>
                          </>
                        ) : (
                          <span className="text-[11px] font-medium text-gray-500">
                            Tap to start order
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          ))}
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
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-xl p-6 w-full max-w-md shadow-2xl">
            <div className="flex justify-between items-center mb-5 border-b pb-3">
              <h2 className="text-lg font-bold text-gray-900">Add New Table</h2>
              <button
                type="button"
                onClick={() => setIsAddModalOpen(false)}
                className="text-gray-400 hover:text-gray-600"
              >
                <X size={20} />
              </button>
            </div>
            <form onSubmit={handleAddTable} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-1">
                  Table Number / Name
                </label>
                <input
                  required
                  autoFocus
                  type="text"
                  placeholder="e.g. T1, Table 5, Terrace-1"
                  value={newTable.number}
                  onChange={(e) => setNewTable({ ...newTable, number: e.target.value })}
                  className="w-full border border-gray-300 rounded-lg p-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-maroon/20 focus:border-maroon"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-gray-700 mb-1">
                    Section / Zone
                  </label>
                  <input
                    type="text"
                    list="table-section-presets"
                    value={newTable.section}
                    onChange={(e) => setNewTable({ ...newTable, section: e.target.value })}
                    placeholder="Main Hall"
                    className="w-full border border-gray-300 rounded-lg p-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-maroon/20 focus:border-maroon"
                  />
                  <datalist id="table-section-presets">
                    {SECTION_PRESETS.map((s) => (
                      <option key={s} value={s} />
                    ))}
                  </datalist>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-gray-700 mb-1">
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
                    className="w-full border border-gray-300 rounded-lg p-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-maroon/20 focus:border-maroon"
                  />
                </div>
              </div>
              <div className="flex gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setIsAddModalOpen(false)}
                  className="flex-1 border border-gray-300 text-gray-700 py-2.5 rounded-lg text-sm font-semibold hover:bg-gray-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="flex-1 bg-maroon text-white py-2.5 rounded-lg text-sm font-semibold hover:bg-maroon/90 disabled:opacity-50"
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
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-xl p-6 w-full max-w-md shadow-2xl">
            <div className="flex justify-between items-center mb-5 border-b pb-3">
              <h2 className="text-lg font-bold text-gray-900">Edit Table Settings</h2>
              <button
                type="button"
                onClick={() => setEditingTable(null)}
                className="text-gray-400 hover:text-gray-600"
              >
                <X size={20} />
              </button>
            </div>
            <form onSubmit={handleUpdateTable} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-1">
                  Table Number / Name
                </label>
                <input
                  required
                  type="text"
                  value={editingTable.number}
                  onChange={(e) => setEditingTable({ ...editingTable, number: e.target.value })}
                  className="w-full border border-gray-300 rounded-lg p-2.5 text-sm focus:outline-none focus:border-maroon"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-gray-700 mb-1">
                    Section / Zone
                  </label>
                  <input
                    type="text"
                    list="table-section-presets"
                    value={editingTable.section || 'Main Hall'}
                    onChange={(e) => setEditingTable({ ...editingTable, section: e.target.value })}
                    className="w-full border border-gray-300 rounded-lg p-2.5 text-sm focus:outline-none focus:border-maroon"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-gray-700 mb-1">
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
                    className="w-full border border-gray-300 rounded-lg p-2.5 text-sm focus:outline-none focus:border-maroon"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-1">
                  Assigned Branch
                </label>
                <select
                  required
                  value={editingTable.branchId || ''}
                  onChange={(e) => setEditingTable({ ...editingTable, branchId: e.target.value })}
                  className="w-full border border-gray-300 rounded-lg p-2.5 text-sm focus:outline-none focus:border-maroon"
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
                  className="flex items-center gap-1 text-red-600 hover:bg-red-50 px-3 py-2 rounded-lg text-sm font-semibold"
                >
                  <Trash2 size={15} /> Delete
                </button>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setEditingTable(null)}
                    className="border border-gray-300 text-gray-700 px-4 py-2 rounded-lg text-sm font-semibold hover:bg-gray-50"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={isSubmitting}
                    className="bg-maroon text-white px-5 py-2 rounded-lg text-sm font-semibold hover:bg-maroon/90 disabled:opacity-50"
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
