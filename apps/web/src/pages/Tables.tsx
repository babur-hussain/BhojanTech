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
  Layers,
  ChevronDown,
  Pencil,
  Check,
  UserCheck,
  BellRing,
} from 'lucide-react';
import { api } from '../utils/api';
import { useBranchStore } from '../store/branchStore';
import { useSocket } from '../hooks/useSocket';
import { toast, confirmDialog } from '../utils/feedback';
import TablePosDrawer from '../components/tables/TablePosDrawer';
import type { OrderUpdatePayload, TableWithOrder, WaiterNotificationPayload, WebOrder } from '../types/order';
import { formatMoney } from '../utils/format';

const SECTION_PRESETS = [
  'Hall',
  'Main Hall',
  'Interior Hall',
  'AC Hall',
  'Non-AC Hall',
  'First Floor',
  'Second Floor',
  'Terrace',
  'Family Room',
  'VIP Cabin',
];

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

  // Table Grouping State
  const [collapsedSections, setCollapsedSections] = useState<Record<string, boolean>>({});
  const [isGroupModalOpen, setIsGroupModalOpen] = useState(false);
  const [selectedGroupTableIds, setSelectedGroupTableIds] = useState<string[]>([]);
  const [targetGroupName, setTargetGroupName] = useState('AC Hall');
  const [renamingGroup, setRenamingGroup] = useState<{ from: string; to: string } | null>(null);
  const [groupModalSourceFilter, setGroupModalSourceFilter] = useState<string>('ALL');
  const [isSavingGroup, setIsSavingGroup] = useState(false);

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

    const handleOrderUpdate = (payload: OrderUpdatePayload) => {
      const updatedOrder = payload?.order;
      if (updatedOrder && (payload.type === 'BILL_REQUESTED' || payload.type === 'ITEMS_UPDATED')) {
        const updatedId = String(updatedOrder._id || updatedOrder.id || '');
        if (updatedId) {
          setTables((prev) =>
            prev.map((t) => {
              const cur =
                t.currentOrderId && typeof t.currentOrderId === 'object' ? t.currentOrderId : null;
              const curId = cur ? String(cur._id || cur.id || '') : String(t.currentOrderId || '');
              if (curId && curId === updatedId) {
                return { ...t, currentOrderId: updatedOrder };
              }
              return t;
            })
          );
        }
      }
      scheduleRefresh();
    };

    const handleWaiterNotification = (payload: WaiterNotificationPayload) => {
      if (payload?.type !== 'BILL_REQUESTED') return;
      const targetOrderId = payload.orderId ? String(payload.orderId) : '';
      const targetTableId = payload.tableId ? String(payload.tableId) : '';
      if (targetOrderId || targetTableId) {
        setTables((prev) =>
          prev.map((t) => {
            const tId = String(t._id || t.id || '');
            const cur =
              t.currentOrderId && typeof t.currentOrderId === 'object' ? t.currentOrderId : null;
            const curId = cur ? String(cur._id || cur.id || '') : String(t.currentOrderId || '');
            if ((targetOrderId && curId === targetOrderId) || (targetTableId && tId === targetTableId)) {
              if (cur) {
                return {
                  ...t,
                  currentOrderId: {
                    ...cur,
                    billRequested: true,
                    billRequestedAt: new Date().toISOString(),
                    billRequestedBy: payload.waiterName || cur.billRequestedBy,
                  },
                };
              }
            }
            return t;
          })
        );
      }
      scheduleRefresh();
    };

    const unsubs = [
      subscribe('table_update', scheduleRefresh),
      subscribe('order_update', handleOrderUpdate),
      subscribe('waiter_notification', handleWaiterNotification),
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
      const branchQuery =
        selectedBranchId && selectedBranchId !== 'all' ? `?branchId=${selectedBranchId}` : '';
      const response = await api.get(
        `/qr/download/restaurant/${user.restaurantId}${branchQuery}`,
        {
          responseType: 'blob',
        }
      );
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

  const handleDownloadSingleTableQR = async () => {
    if (!editingTable) return;
    const tId = editingTable._id || editingTable.id;
    if (!tId) return;
    try {
      const response = await api.get(`/qr/table-sv/${tId}`, { responseType: 'blob' });
      const url = window.URL.createObjectURL(new Blob([response.data], { type: 'image/svg+xml' }));
      const link = document.createElement('a');
      link.href = url;
      link.setAttribute('download', `QR_${formatTableLabel(editingTable.number).replace(/\s+/g, '_')}.svg`);
      document.body.appendChild(link);
      link.click();
      if (link.parentNode) link.parentNode.removeChild(link);
      window.URL.revokeObjectURL(url);
    } catch {
      toast.error('Failed to download table QR');
    }
  };

  const handleRotateTableQR = async () => {
    if (!editingTable) return;
    const tId = editingTable._id || editingTable.id;
    if (!tId) return;
    const ok = await confirmDialog(
      `Regenerate QR for ${formatTableLabel(editingTable.number)}? Any previously printed or saved QR links for this table will stop working immediately.`,
      {
        title: 'Regenerate Table QR',
        confirmText: 'Regenerate QR',
        destructive: true,
      }
    );
    if (!ok) return;
    try {
      setIsSubmitting(true);
      await api.post(`/qr/table/${tId}/rotate`);
      toast.success(`QR regenerated for ${formatTableLabel(editingTable.number)}. Download fresh QR before printing.`);
      await fetchTables();
    } catch {
      toast.error('Failed to regenerate table QR');
    } finally {
      setIsSubmitting(false);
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
        moveSourceTable.currentOrderId && typeof moveSourceTable.currentOrderId === 'object'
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

  const sectionStats = useMemo(() => {
    const stats = new Map<string, { total: number; active: number; seats: number }>();
    for (const t of tables) {
      const sec = (t.section || 'Main Hall').trim() || 'Main Hall';
      const cur = stats.get(sec) || { total: 0, active: 0, seats: 0 };
      cur.total += 1;
      cur.seats += Number(t.capacity || 0);
      const st = getVisualState(t);
      if (st === 'RUNNING' || st === 'BILLED') cur.active += 1;
      stats.set(sec, cur);
    }
    return stats;
  }, [tables]);

  const toggleSectionCollapse = (secName: string) => {
    setCollapsedSections((prev) => ({ ...prev, [secName]: !prev[secName] }));
  };

  const openGroupModal = (initialTarget?: string) => {
    setSelectedGroupTableIds([]);
    setRenamingGroup(null);
    setGroupModalSourceFilter('ALL');
    if (initialTarget) {
      setTargetGroupName(initialTarget);
    } else {
      const nextPreset =
        SECTION_PRESETS.find((p) => !sections.includes(p)) || sections[0] || 'AC Hall';
      setTargetGroupName(nextPreset);
    }
    setIsGroupModalOpen(true);
  };

  const handleBulkAssignGroup = async () => {
    const cleanTarget = targetGroupName.trim();
    if (!cleanTarget) {
      toast.warning('Enter or choose a group name');
      return;
    }
    if (selectedGroupTableIds.length === 0) {
      toast.warning('Select at least one table to assign');
      return;
    }
    try {
      setIsSavingGroup(true);
      try {
        await api.patch('/tables/bulk-section', {
          tableIds: selectedGroupTableIds,
          section: cleanTarget,
        });
      } catch (err: any) {
        if (err?.response?.status === 404) {
          const byId = new Map(tables.map((t) => [t._id || t.id || '', t]));
          await Promise.all(
            selectedGroupTableIds.map((id) => {
              const t = byId.get(id);
              return api.put(`/tables/${id}`, {
                number: t?.number,
                capacity: t?.capacity,
                branchId: t?.branchId,
                section: cleanTarget,
              });
            })
          );
        } else {
          throw err;
        }
      }
      toast.success(
        `Moved ${selectedGroupTableIds.length} table${selectedGroupTableIds.length !== 1 ? 's' : ''} to ${cleanTarget}`
      );
      setSelectedGroupTableIds([]);
      await fetchTables();
    } catch (err: any) {
      toast.error(err?.response?.data?.error || 'Failed to update table group');
    } finally {
      setIsSavingGroup(false);
    }
  };

  const handleRenameGroup = async (fromName: string, toName: string) => {
    const cleanTo = toName.trim();
    if (!cleanTo || cleanTo === fromName) {
      setRenamingGroup(null);
      return;
    }
    try {
      setIsSavingGroup(true);
      try {
        await api.patch('/tables/bulk-section', {
          renameFrom: fromName,
          section: cleanTo,
        });
      } catch (err: any) {
        if (err?.response?.status === 404) {
          const matching = tables.filter(
            (t) => ((t.section || 'Main Hall').trim() || 'Main Hall') === fromName
          );
          await Promise.all(
            matching.map((t) =>
              api.put(`/tables/${t._id || t.id}`, {
                number: t.number,
                capacity: t.capacity,
                branchId: t.branchId,
                section: cleanTo,
              })
            )
          );
        } else {
          throw err;
        }
      }
      if (sectionFilter === fromName) setSectionFilter(cleanTo);
      if (targetGroupName === fromName) setTargetGroupName(cleanTo);
      setRenamingGroup(null);
      toast.success(`Renamed group "${fromName}" → "${cleanTo}"`);
      await fetchTables();
    } catch (err: any) {
      toast.error(err?.response?.data?.error || 'Failed to rename group');
    } finally {
      setIsSavingGroup(false);
    }
  };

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
                    · {formatMoney(floorMetrics.activeTotal)} live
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
            onClick={() => openGroupModal()}
            disabled={tables.length === 0 || isAllBranches}
            title={isAllBranches ? 'Select a specific branch to organise table groups' : ''}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[#1D1D1F] bg-white hover:bg-gray-50 border border-black/[0.08] rounded-xl transition-all shadow-apple-sm disabled:opacity-45"
          >
            <Layers size={14} className="text-maroon" />
            Table Groups
          </button>

          <button
            type="button"
            onClick={() => {
              setNewTable({
                number: '',
                capacity: 4,
                section: sectionFilter !== 'ALL' ? sectionFilter : sections[0] || 'Main Hall',
              });
              setIsAddModalOpen(true);
            }}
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

      {/* Segmented Status Filter + Floor Group Strip + Search */}
      <div className="bg-white rounded-2xl border border-black/[0.06] shadow-apple-sm p-2.5 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="bg-[#F2F2F4] p-1 rounded-xl flex items-center gap-0.5 max-w-full overflow-x-auto no-scrollbar">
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

          <div className="relative w-full sm:w-auto">
            <Search size={13} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Find table or guest..."
              className="pl-8 pr-7 py-1.5 text-xs text-[#1D1D1F] bg-[#F5F5F7] border border-black/[0.06] rounded-xl focus:outline-none focus:bg-white focus:border-maroon/40 focus:ring-2 focus:ring-maroon/10 w-full sm:w-52 transition-all"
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

        {tables.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-black/[0.05]">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#6E6E73] mr-1">
                <Layers size={12} className="text-maroon/80" />
                Groups:
              </span>
              <button
                type="button"
                onClick={() => setSectionFilter('ALL')}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium border transition-all ${
                  sectionFilter === 'ALL'
                    ? 'bg-[#1D1D1F] text-white border-[#1D1D1F]'
                    : 'bg-[#F5F5F7] text-[#1D1D1F] border-transparent hover:bg-black/[0.06]'
                }`}
              >
                <span>All Groups</span>
                <span className={`text-[10px] tabular-nums ${sectionFilter === 'ALL' ? 'text-white/75' : 'text-[#6E6E73]'}`}>
                  {tables.length}
                </span>
              </button>
              {sections.map((sec) => {
                const st = sectionStats.get(sec);
                const active = sectionFilter === sec;
                return (
                  <button
                    key={sec}
                    type="button"
                    onClick={() => setSectionFilter(sec)}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium border transition-all ${
                      active
                        ? 'bg-maroon text-white border-maroon shadow-xs'
                        : 'bg-[#F5F5F7] text-[#1D1D1F] border-transparent hover:bg-black/[0.06]'
                    }`}
                  >
                    {st && st.active > 0 && (
                      <span className={`w-1.5 h-1.5 rounded-full ${active ? 'bg-white' : 'bg-sky-500'}`} />
                    )}
                    <span>{sec}</span>
                    <span className={`text-[10px] tabular-nums ${active ? 'text-white/80' : 'text-[#6E6E73]'}`}>
                      {st?.total ?? 0}
                    </span>
                  </button>
                );
              })}
            </div>

            {!isAllBranches && (
              <button
                type="button"
                onClick={() => openGroupModal()}
                className="inline-flex items-center gap-1 text-[11px] font-semibold text-maroon hover:text-maroon/80 px-2.5 py-1 rounded-lg hover:bg-maroon/[0.06] transition-colors"
              >
                <Pencil size={11} />
                Organise Groups
              </button>
            )}
          </div>
        )}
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
            const secSeats = secTables.reduce((sum, t) => sum + Number(t.capacity || 0), 0);
            const isCollapsed = !!collapsedSections[secName];

            return (
              <section key={secName} className="space-y-3.5">
                <div className="flex items-center gap-3 px-0.5 group/sec">
                  <button
                    type="button"
                    onClick={() => toggleSectionCollapse(secName)}
                    className="flex items-center gap-2 text-left hover:opacity-80 transition-opacity"
                  >
                    <ChevronDown
                      size={15}
                      className={`text-[#6E6E73] transition-transform duration-150 ${
                        isCollapsed ? '-rotate-90' : ''
                      }`}
                    />
                    <h2 className="text-[13px] font-semibold text-[#1D1D1F] tracking-tight">
                      {secName}
                    </h2>
                    <span className="px-2 py-0.5 text-[11px] font-medium rounded-full bg-black/[0.05] text-[#6E6E73] tabular-nums">
                      {secTables.length} · {secSeats} seats
                    </span>
                    {secActiveCount > 0 && (
                      <span className="px-2 py-0.5 text-[11px] font-semibold rounded-full bg-sky-50 text-sky-700 border border-sky-200/70 tabular-nums">
                        {secActiveCount} active
                      </span>
                    )}
                  </button>
                  <div className="h-px flex-1 bg-black/[0.06]" />
                  {!isAllBranches && (
                    <div className="flex items-center gap-1 opacity-100 sm:opacity-0 sm:group-hover/sec:opacity-100 transition-opacity">
                      <button
                        type="button"
                        onClick={() => {
                          setNewTable({ number: '', capacity: 4, section: secName });
                          setIsAddModalOpen(true);
                        }}
                        className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-[#6E6E73] hover:text-[#1D1D1F] bg-white border border-black/[0.06] rounded-lg shadow-xs"
                      >
                        <Plus size={11} /> Add to group
                      </button>
                      <button
                        type="button"
                        onClick={() => openGroupModal(secName)}
                        className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-[#6E6E73] hover:text-maroon bg-white border border-black/[0.06] rounded-lg shadow-xs"
                      >
                        <Layers size={11} /> Assign
                      </button>
                    </div>
                  )}
                </div>

                {!isCollapsed && (
                  <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-3.5">
                  {secTables.map((table) => {
                    const tId = table._id || table.id;
                    const label = formatTableLabel(table.number);
                    const state = getVisualState(table);
                    const ord: WebOrder | null =
                      table.currentOrderId && typeof table.currentOrderId === 'object'
                        ? table.currentOrderId
                        : null;
                    const ordId = ord ? String(ord._id || ord.id || '') : '';
                    const isBillRequested = Boolean(ord?.billRequested);
                    const orderItems: any[] = Array.isArray(ord?.items) ? ord.items : [];
                    const unsentCount = orderItems.filter((i) => !i.sentToKitchen).length;
                    const runningTotal = Number(ord?.totalAmountINR || 0);
                    const isMoveSource = (moveSourceTable?._id || moveSourceTable?.id) === tId;

                    const cardClasses = isMoveSource
                      ? 'bg-amber-50/90 border-amber-500 ring-2 ring-amber-400/40 shadow-apple-card'
                      : isBillRequested
                      ? 'bg-rose-50/80 border-rose-300 ring-1 ring-rose-300/60 hover:border-rose-500 shadow-apple-sm hover:shadow-apple-card hover:-translate-y-0.5'
                      : state === 'BILLED'
                      ? 'bg-[#ECFDF5] border-emerald-300/80 hover:border-emerald-500 shadow-apple-sm hover:shadow-apple-card hover:-translate-y-0.5'
                      : state === 'RUNNING'
                      ? 'bg-[#F0F7FF] border-sky-200/90 hover:border-sky-400 shadow-apple-sm hover:shadow-apple-card hover:-translate-y-0.5'
                      : state === 'RESERVED'
                      ? 'bg-[#FFFBEB] border-amber-200/90 hover:border-amber-400 shadow-apple-sm hover:shadow-apple-card hover:-translate-y-0.5'
                      : 'bg-white border-black/[0.07] hover:border-black/[0.16] shadow-apple-sm hover:shadow-apple-card hover:-translate-y-0.5';

                    const topAccentClass = isMoveSource
                      ? 'bg-amber-500'
                      : isBillRequested
                      ? 'bg-rose-500'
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
                        className={`cv-auto cursor-pointer rounded-2xl p-4 flex flex-col justify-between min-h-[140px] transition-all duration-150 relative group border overflow-hidden ${cardClasses}`}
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

                        {/* Bill Requested prominent badge */}
                        {isBillRequested && (
                          <div className="mt-2 inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-rose-600 text-white text-[10px] font-bold tracking-tight shadow-xs animate-pulse w-fit max-w-full">
                            <BellRing size={10} className="shrink-0" />
                            <span className="truncate">Bill Requested · {label}</span>
                          </div>
                        )}

                        {/* Middle status / running total */}
                        {ord ? (
                          <div className="my-2.5 space-y-1.5">
                            <div className="text-xl font-bold text-[#1D1D1F] tabular-nums tracking-tight leading-none">
                              {formatMoney(runningTotal)}
                            </div>
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="text-[11px] font-medium text-[#6E6E73]">
                                {orderItems.length} item{orderItems.length !== 1 ? 's' : ''}
                              </span>
                              {typeof ord.guestCount === 'number' && ord.guestCount > 0 && (
                                <span className="inline-flex items-center gap-0.5 text-[11px] font-semibold text-[#1D1D1F]">
                                  · <Users size={10} className="text-gray-500" /> {ord.guestCount} guest{ord.guestCount !== 1 ? 's' : ''}
                                </span>
                              )}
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
                            {ord.waiterName && (
                              <div className="inline-flex items-center gap-1 text-[11px] font-medium text-[#6E6E73] truncate max-w-full">
                                <UserCheck size={10} className="shrink-0 text-sky-600" />
                                <span className="truncate">{ord.waiterName}</span>
                              </div>
                            )}
                            {isBillRequested && ordId && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  navigate(`/bill/${ordId}`);
                                }}
                                className="w-full mt-1 inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-lg bg-maroon hover:bg-maroon/90 text-white text-[11px] font-bold shadow-xs transition-colors"
                              >
                                <Receipt size={11} />
                                Generate / Print Bill
                              </button>
                            )}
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
                                    if (ordId) {
                                      navigate(`/bill/${ordId}`);
                                    } else {
                                      handleTableCardClick(table, 'bill');
                                    }
                                  }}
                                  title="Generate / Print Bill"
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
                )}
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
              <div className="rounded-xl bg-[#F5F5F7] border border-black/[0.06] p-3 flex flex-wrap items-center justify-between gap-2">
                <div className="text-[11px] text-[#6E6E73]">
                  <span className="font-semibold text-[#1D1D1F]">Signed QR Code</span> · Tamper-proof link
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={handleDownloadSingleTableQR}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white border border-black/[0.08] text-[11px] font-semibold text-[#1D1D1F] hover:bg-gray-50"
                  >
                    <QrCode size={12} /> SVG
                  </button>
                  <button
                    type="button"
                    onClick={handleRotateTableQR}
                    disabled={isSubmitting}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white border border-black/[0.08] text-[11px] font-semibold text-amber-700 hover:bg-amber-50 disabled:opacity-50"
                  >
                    Regenerate QR
                  </button>
                </div>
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

      {/* Organise Table Groups Modal */}
      {isGroupModalOpen && (
        <div className="fixed inset-0 bg-black/40 backdrop-blur-[2px] flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-2xl w-full max-w-2xl shadow-apple-float border border-black/[0.08] overflow-hidden flex flex-col max-h-[90vh]">
            <div className="flex justify-between items-center px-6 py-4 border-b border-black/[0.06]">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-maroon/10 flex items-center justify-center">
                  <Layers size={18} className="text-maroon" />
                </div>
                <div>
                  <h2 className="text-base font-bold text-[#1D1D1F]">Organise Table Groups</h2>
                  <p className="text-xs text-[#6E6E73]">
                    Group tables by hall, floor, AC zone, or cabin — move multiple tables in one click.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsGroupModalOpen(false)}
                className="w-8 h-8 rounded-lg flex items-center justify-center text-gray-400 hover:text-gray-700 hover:bg-gray-100 transition-colors"
              >
                <X size={18} />
              </button>
            </div>

            <div className="p-6 space-y-5 overflow-y-auto">
              {/* Current Groups with inline rename */}
              <div>
                <div className="text-[11px] font-semibold uppercase tracking-wider text-[#6E6E73] mb-2">
                  Current Groups ({sections.length})
                </div>
                <div className="flex flex-wrap gap-2">
                  {sections.map((sec) => {
                    const count = sectionStats.get(sec)?.total ?? 0;
                    const isRenaming = renamingGroup?.from === sec;
                    if (isRenaming) {
                      return (
                        <div
                          key={sec}
                          className="inline-flex items-center gap-1 bg-white border border-maroon rounded-xl px-2 py-1 shadow-xs"
                        >
                          <input
                            autoFocus
                            type="text"
                            value={renamingGroup.to}
                            onChange={(e) =>
                              setRenamingGroup({ from: sec, to: e.target.value })
                            }
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                handleRenameGroup(sec, renamingGroup.to);
                              } else if (e.key === 'Escape') {
                                setRenamingGroup(null);
                              }
                            }}
                            className="text-xs font-medium text-[#1D1D1F] w-32 focus:outline-none"
                          />
                          <button
                            type="button"
                            disabled={isSavingGroup}
                            onClick={() => handleRenameGroup(sec, renamingGroup.to)}
                            className="p-1 rounded-md bg-maroon text-white hover:bg-maroon/90"
                            title="Save group name"
                          >
                            <Check size={11} />
                          </button>
                          <button
                            type="button"
                            onClick={() => setRenamingGroup(null)}
                            className="p-1 rounded-md text-gray-400 hover:text-gray-700"
                          >
                            <X size={11} />
                          </button>
                        </div>
                      );
                    }
                    return (
                      <div
                        key={sec}
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs border transition-colors ${
                          targetGroupName === sec
                            ? 'bg-maroon/10 border-maroon/30 text-maroon font-semibold'
                            : 'bg-[#F5F5F7] border-black/[0.05] text-[#1D1D1F]'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => setTargetGroupName(sec)}
                          className="hover:underline text-left"
                        >
                          {sec} <span className="opacity-65 tabular-nums">({count})</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setRenamingGroup({ from: sec, to: sec })}
                          className="p-0.5 text-gray-400 hover:text-maroon rounded transition-colors"
                          title={`Rename ${sec}`}
                        >
                          <Pencil size={11} />
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Step 1: Target Group Name */}
              <div className="bg-[#F5F5F7]/70 rounded-2xl p-4 border border-black/[0.05] space-y-3">
                <label className="block text-xs font-semibold text-[#1D1D1F]">
                  1. Target Group Name
                </label>
                <input
                  type="text"
                  value={targetGroupName}
                  onChange={(e) => setTargetGroupName(e.target.value)}
                  placeholder="e.g. AC Hall, Interior Hall, First Floor, Second Floor"
                  className="w-full bg-white border border-black/[0.12] rounded-xl px-3.5 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-maroon/15 focus:border-maroon"
                />
                <div className="flex flex-wrap gap-1.5">
                  {SECTION_PRESETS.map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setTargetGroupName(preset)}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-medium border transition-colors ${
                        targetGroupName === preset
                          ? 'bg-maroon text-white border-maroon font-semibold'
                          : 'bg-white border-black/[0.08] text-[#6E6E73] hover:text-[#1D1D1F]'
                      }`}
                    >
                      {preset}
                    </button>
                  ))}
                </div>
              </div>

              {/* Step 2: Select Tables */}
              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[#1D1D1F]">
                    2. Select Tables to Move ({selectedGroupTableIds.length} selected)
                  </span>
                  <div className="flex items-center gap-2">
                    {sections.length > 1 && (
                      <select
                        value={groupModalSourceFilter}
                        onChange={(e) => setGroupModalSourceFilter(e.target.value)}
                        className="px-2.5 py-1 text-[11px] font-medium bg-[#F5F5F7] border border-black/[0.06] rounded-lg focus:outline-none"
                      >
                        <option value="ALL">From All Groups</option>
                        {sections.map((s) => (
                          <option key={s} value={s}>
                            From: {s}
                          </option>
                        ))}
                      </select>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        const visibleIds = tables
                          .filter(
                            (t) =>
                              groupModalSourceFilter === 'ALL' ||
                              ((t.section || 'Main Hall').trim() || 'Main Hall') ===
                                groupModalSourceFilter
                          )
                          .map((t) => t._id || t.id || '')
                          .filter(Boolean);
                        setSelectedGroupTableIds(visibleIds);
                      }}
                      className="text-[11px] font-semibold text-maroon hover:underline"
                    >
                      Select All
                    </button>
                    {selectedGroupTableIds.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setSelectedGroupTableIds([])}
                        className="text-[11px] font-medium text-[#6E6E73] hover:text-[#1D1D1F]"
                      >
                        Clear
                      </button>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 max-h-56 overflow-y-auto pr-1">
                  {tables
                    .filter(
                      (t) =>
                        groupModalSourceFilter === 'ALL' ||
                        ((t.section || 'Main Hall').trim() || 'Main Hall') ===
                          groupModalSourceFilter
                    )
                    .map((t) => {
                      const tId = t._id || t.id || '';
                      const selected = selectedGroupTableIds.includes(tId);
                      const curSec = (t.section || 'Main Hall').trim() || 'Main Hall';
                      return (
                        <button
                          key={tId}
                          type="button"
                          onClick={() =>
                            setSelectedGroupTableIds((prev) =>
                              prev.includes(tId)
                                ? prev.filter((id) => id !== tId)
                                : [...prev, tId]
                            )
                          }
                          className={`flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl border text-left transition-all ${
                            selected
                              ? 'bg-maroon/[0.06] border-maroon text-[#1D1D1F] shadow-xs'
                              : 'bg-white border-black/[0.08] hover:border-black/20 text-[#1D1D1F]'
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="text-xs font-semibold truncate">
                              {formatTableLabel(t.number)}
                            </div>
                            <div className="text-[10px] text-[#6E6E73] truncate">
                              {t.capacity} seats · {curSec}
                            </div>
                          </div>
                          <div
                            className={`w-4 h-4 rounded-md flex items-center justify-center shrink-0 border ${
                              selected
                                ? 'bg-maroon border-maroon text-white'
                                : 'border-gray-300 bg-white'
                            }`}
                          >
                            {selected && <Check size={11} strokeWidth={3} />}
                          </div>
                        </button>
                      );
                    })}
                </div>
              </div>
            </div>

            <div className="px-6 py-4 border-t border-black/[0.06] bg-[#FAFAFB] flex items-center justify-between gap-3">
              <button
                type="button"
                onClick={() => setIsGroupModalOpen(false)}
                className="px-4 py-2 rounded-xl text-xs font-semibold text-[#1D1D1F] border border-black/[0.1] bg-white hover:bg-gray-50"
              >
                Done
              </button>
              <button
                type="button"
                disabled={isSavingGroup || selectedGroupTableIds.length === 0 || !targetGroupName.trim()}
                onClick={handleBulkAssignGroup}
                className="px-5 py-2.5 rounded-xl text-xs font-semibold bg-maroon text-white hover:bg-maroon/90 disabled:opacity-45 shadow-apple-sm transition-all"
              >
                {isSavingGroup
                  ? 'Updating...'
                  : `Move ${selectedGroupTableIds.length || ''} Table${
                      selectedGroupTableIds.length === 1 ? '' : 's'
                    } → ${targetGroupName.trim() || 'Group'}`}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
