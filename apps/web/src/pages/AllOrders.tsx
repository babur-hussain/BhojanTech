import React, { useState, useEffect, useCallback, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Search, Filter, ChevronLeft, ChevronRight, RefreshCw, Loader2,
  UtensilsCrossed, Globe, ShoppingBag, CheckCircle2, Clock, Receipt, XCircle, ChevronRight as InspectArrow, ExternalLink, Printer, MessageCircle, X
} from 'lucide-react';
import { api } from '../utils/api';

import { printReceipt, toWordsEN, type ReceiptData } from '../utils/thermalPrint';
import InvoicePrint from '../components/Billing/InvoicePrint';
import OrderDetailsPanel, { type OrderDetailsData } from '../components/Orders/OrderDetailsPanel';
import PageHeader from '../components/UI/PageHeader';
import SegmentedControl from '../components/UI/SegmentedControl';
import { TableRowSkeleton } from '../components/UI/Skeletons';
import { useAuth } from '../context/AuthContext';
import { UserRole } from '@restaurant/types';
import { useBranchStore } from '../store/branchStore';
import { toast, promptDialog } from '../utils/feedback';
import { formatMoney } from '../utils/format';

const STATUS_CONFIG: Record<string, { label: string; color: string; icon: React.ReactNode }> = {
  OPEN:      { label: 'Open',      color: 'bg-green-100 text-green-700 border-green-200',     icon: <Clock size={11} /> },
  BILLED:    { label: 'Billed',    color: 'bg-yellow-100 text-yellow-700 border-yellow-200', icon: <Receipt size={11} /> },
  PAID:      { label: 'Paid',      color: 'bg-blue-100 text-blue-700 border-blue-200',       icon: <CheckCircle2 size={11} /> },
  COMPLETED: { label: 'Completed', color: 'bg-emerald-100 text-emerald-700 border-emerald-200', icon: <CheckCircle2 size={11} /> },
  CANCELLED: { label: 'Cancelled', color: 'bg-red-100 text-red-600 border-red-200',         icon: <XCircle size={11} /> },
};

const PAGE_LIMIT = 20;

export default function AllOrders() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [orders, setOrders] = useState<any[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [page, setPage] = useState(1);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [detailsCache, setDetailsCache] = useState<
    Record<string, { loading: boolean; data?: OrderDetailsData; error?: string }>
  >({});
  const [printingId, setPrintingId] = useState<string | null>(null);
  const [sendingWaId, setSendingWaId] = useState<string | null>(null);
  const [restaurant, setRestaurant] = useState<any>(null);
  const receiptRef = useRef<HTMLDivElement>(null);
  const [printPreview, setPrintPreview] = useState<any>(null);

  // Filters
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('all');
  const [type, setType] = useState('all');
  const [branchId, setBranchId] = useState('all');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [branches, setBranches] = useState<any[]>([]);

  const isOwner = user?.role === UserRole.SUPER_OWNER || user?.role === UserRole.OWNER;
  const { selectedBranchId } = useBranchStore();
  const debounceRef = useRef<NodeJS.Timeout>();

  const fetchOrders = useCallback(async (p = page) => {
    try {
      setLoading(true);
      const params: any = { page: p, limit: PAGE_LIMIT, status, type };
      if (search) params.search = search;
      if (isOwner && branchId !== 'all') params.branchId = branchId;
      // Non-owners are branch auto-scoped server-side
      if (dateFrom) params.dateFrom = dateFrom;
      if (dateTo) params.dateTo = dateTo;

      const res = await api.get('/orders/all', { params });
      setOrders(res.data.orders);
      setTotal(res.data.total);
    } catch (e) {
      console.error(e);
    } finally {
      setLoading(false);
    }
  }, [page, search, status, type, branchId, dateFrom, dateTo]);

  // Load branches for owner
  useEffect(() => {
    if (isOwner) {
      api.get('/branches').then(r => setBranches(r.data)).catch(() => {});
    }
    api.get('/restaurant/print-info').then(r => setRestaurant(r.data)).catch(() => {});
  }, [isOwner]);

  // Debounced re-fetch on filter changes
  useEffect(() => {
    clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => {
      setPage(1);
      fetchOrders(1);
    }, 350);
  }, [search, status, type, branchId, dateFrom, dateTo, selectedBranchId]);

  useEffect(() => {
    fetchOrders(page);
  }, [page]);

  // Print Bill handler - fetches live preview and sends to QZ Tray
  const handlePrint = async (orderId: string) => {
    try {
      setPrintingId(orderId);
      const res = await api.get(`/billing/preview/${orderId}`);
      const preview = res.data;
      setPrintPreview(preview);

      // Wait a tick for InvoicePrint to render into receiptRef
      await new Promise(r => setTimeout(r, 80));

      const now = new Date();
      const printerName = restaurant?.printerName || localStorage.getItem('qz_receipt_printer') || '';
      const receiptData: ReceiptData = {
        restaurantName: restaurant?.name || '',
        address: restaurant?.address || '',
        contactNumber: restaurant?.contactNumber || '',
        gstin: restaurant?.gstin || '',
        fssai: restaurant?.fssaiNumber || '',
        upiId: restaurant?.upiId || '',
        invoiceNumber: `PROFORMA-${orderId.slice(-6).toUpperCase()}`,
        tableNumber: preview.order.tableNumber || 'Takeaway',
        waiterName: preview.order.waiterName || 'Staff',
        paymentMode: preview.order.paymentMode || 'CASH',
        date: now.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }),
        time: now.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }),
        items: (preview.lineItems || []).map((li: any) => ({
          name: li.name,
          variantName: li.variantName,
          quantity: li.quantity,
          unitPrice: li.unitPrice,
          lineTotal: li.lineTotal,
          gstSlab: li.gstSlab,
        })),
        subtotal: preview.subtotalINR ?? 0,
        discountFlat: 0,
        roundOff: preview.roundOff ?? 0,
        grandTotal: preview.grandTotalINR ?? 0,
        gstBreakup: preview.gstBreakup ?? [],
        totalGST: (preview.gstBreakup ?? []).reduce((s: number, g: any) => s + (g.cgst ?? 0) + (g.sgst ?? 0), 0),
        amountInWords: toWordsEN(preview.grandTotalINR ?? 0),
      };

      await printReceipt({
        receiptData,
        receiptContainerRef: receiptRef.current,
        printerName,
      });
    } catch (e: any) {
      toast.error(e?.response?.data?.error || 'Failed to print bill');
    } finally {
      setPrintingId(null);
      setPrintPreview(null);
    }
  };

  const toggleExpand = async (orderId: string) => {
    if (expandedId === orderId) {
      setExpandedId(null);
      return;
    }

    setExpandedId(orderId);
    const cached = detailsCache[orderId];
    if (cached?.data || cached?.loading) return;

    setDetailsCache((prev) => ({ ...prev, [orderId]: { loading: true } }));
    try {
      const res = await api.get(`/orders/${orderId}/details`);
      setDetailsCache((prev) => ({
        ...prev,
        [orderId]: { loading: false, data: res.data },
      }));
    } catch (err: any) {
      setDetailsCache((prev) => ({
        ...prev,
        [orderId]: {
          loading: false,
          error: err?.response?.data?.error || 'Could not fetch invoice/KOT details',
        },
      }));
    }
  };

  const handleResendWhatsApp = async (orderId: string, phone: string) => {
    let targetPhone = phone;
    if (!targetPhone || targetPhone === '9999999999') {
      const p = await promptDialog('Enter customer phone number with country code (e.g. 919876543210):', {
        title: 'Send WhatsApp Receipt',
        placeholder: '919876543210',
        confirmText: 'Send Receipt',
      });
      if (!p) return;
      targetPhone = p;
    }

    try {
      setSendingWaId(orderId);
      await api.post(`/billing/whatsapp/${orderId}`, { customerPhone: targetPhone });
      toast.success('WhatsApp Receipt Sent Successfully!');
    } catch (err: any) {
      toast.error(err.response?.data?.error || 'Failed to send WhatsApp');
    } finally {
      setSendingWaId(null);
    }
  };

  const totalPages = Math.ceil(total / PAGE_LIMIT);

  const typeIcon = (order: any) => {
    if (order.isOnlineOrder) return <Globe size={13} className="text-blue-500" />;
    if (order.tableNumber === 'TAKEAWAY') return <ShoppingBag size={13} className="text-orange-500" />;
    return <UtensilsCrossed size={13} className="text-maroon" />;
  };

  const typeLabel = (order: any) => {
    if (order.isOnlineOrder) return 'Online';
    if (order.tableNumber === 'TAKEAWAY') return 'Takeaway';
    return `Table ${order.tableNumber}`;
  };

  const formatTime = (d: string) => {
    const date = new Date(d);
    return date.toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  };

  const totalRevenue = orders.filter(o => o.status === 'PAID' || o.status === 'COMPLETED').reduce((s, o) => s + (o.totalAmountINR || 0), 0);
  const openCount = orders.filter(o => o.status === 'OPEN').length;
  const billedCount = orders.filter(o => o.status === 'BILLED').length;
  const inspectedOrder = expandedId ? orders.find(o => o._id === expandedId) : null;

  useEffect(() => {
    if (!expandedId) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setExpandedId(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [expandedId]);

  return (
    <div className="space-y-6">
      {/* Header */}
      <PageHeader
        title="All Orders"
        subtitle={`${total.toLocaleString()} total orders across selected scope`}
        actions={
          <button
            onClick={() => fetchOrders(page)}
            className="flex items-center gap-2 px-4 py-2 bg-white border border-black/[0.08] rounded-full text-sm font-semibold text-[#1D1D1F] hover:bg-gray-50 shadow-apple-sm transition"
          >
            <RefreshCw size={14} className={loading ? 'animate-spin' : ''} /> Refresh
          </button>
        }
      />

      {/* Summary KPIs */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        {[
          { label: 'Showing Orders', value: orders.length, sub: `of ${total.toLocaleString()} total`, color: 'text-[#1D1D1F]' },
          { label: 'Open / Billed', value: `${openCount} / ${billedCount}`, sub: 'on this page', color: 'text-saffron' },
          { label: 'Page Revenue (Paid)', value: formatMoney(totalRevenue), sub: 'paid orders on this page', color: 'text-emerald-700' },
        ].map(kpi => (
          <div key={kpi.label} className="apple-card px-5 py-4">
            <p className="text-xs text-gray-500 font-bold uppercase tracking-[0.05em] mb-1">{kpi.label}</p>
            <p className={`text-2xl md:text-[26px] font-bold tracking-tight tabular-nums ${kpi.color}`}>{kpi.value}</p>
            <p className="text-[13px] font-medium text-gray-500 mt-0.5">{kpi.sub}</p>
          </div>
        ))}
      </div>

      {/* Filters Bar */}
      <div className="apple-card p-4 space-y-3.5">
        <div className="flex flex-wrap gap-3 items-center justify-between">
          <SegmentedControl
            value={status}
            onChange={(val) => setStatus(val)}
            options={[
              { value: 'all', label: 'All' },
              { value: 'OPEN', label: 'Open' },
              { value: 'BILLED', label: 'Billed' },
              { value: 'PAID', label: 'Paid' },
              { value: 'COMPLETED', label: 'Completed' },
              { value: 'CANCELLED', label: 'Cancelled' },
            ]}
          />
          <SegmentedControl
            value={type}
            onChange={(val) => setType(val)}
            options={[
              { value: 'all', label: 'All Types' },
              { value: 'dine-in', label: 'Dine-In' },
              { value: 'takeaway', label: 'Takeaway' },
              { value: 'online', label: 'Online' },
            ]}
          />
        </div>

        <div className="flex flex-wrap gap-3 items-end pt-1 border-t border-black/[0.05]">
          {/* Search */}
          <div className="flex-1 min-w-48">
            <label className="block text-xs font-bold text-gray-500 mb-1.5 uppercase tracking-wide">Search</label>
            <div className="relative">
              <Search size={15} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-400" />
              <input
                type="text" value={search} onChange={e => setSearch(e.target.value)}
                placeholder="Table, waiter, customer…"
                className="w-full pl-9 pr-3 py-2 border border-black/[0.08] bg-black/[0.02] rounded-xl text-sm font-medium focus:bg-white focus:ring-2 focus:ring-maroon/25 focus:border-maroon/40 outline-none transition-all"
              />
            </div>
          </div>

          {/* Branch (owners only) */}
          {isOwner && branches.length > 0 && (
            <div>
              <label className="block text-xs font-bold text-gray-500 mb-1.5 uppercase tracking-wide">Branch</label>
              <select value={branchId} onChange={e => setBranchId(e.target.value)}
                className="border border-black/[0.08] rounded-xl px-3 py-2 text-sm font-semibold bg-white focus:ring-2 focus:ring-maroon/25 focus:border-maroon/40 outline-none">
                <option value="all">All Branches</option>
                {branches.map((b: any) => <option key={b._id} value={b._id}>{b.name}</option>)}
              </select>
            </div>
          )}

          {/* Date Range */}
          <div>
            <label className="block text-xs font-bold text-gray-500 mb-1.5 uppercase tracking-wide">From</label>
            <input type="date" value={dateFrom} onChange={e => setDateFrom(e.target.value)}
              className="border border-black/[0.08] rounded-xl px-3 py-2 text-sm font-medium bg-white focus:ring-2 focus:ring-maroon/25 focus:border-maroon/40 outline-none" />
          </div>
          <div>
            <label className="block text-xs font-bold text-gray-500 mb-1.5 uppercase tracking-wide">To</label>
            <input type="date" value={dateTo} onChange={e => setDateTo(e.target.value)}
              className="border border-black/[0.08] rounded-xl px-3 py-2 text-sm font-medium bg-white focus:ring-2 focus:ring-maroon/25 focus:border-maroon/40 outline-none" />
          </div>

          {/* Clear */}
          {(search || status !== 'all' || type !== 'all' || branchId !== 'all' || dateFrom || dateTo) && (
            <button onClick={() => { setSearch(''); setStatus('all'); setType('all'); setBranchId('all'); setDateFrom(''); setDateTo(''); }}
              className="px-4 py-2 text-sm text-rose-600 bg-rose-50 border border-rose-200/70 rounded-xl hover:bg-rose-100 font-semibold transition">
              Reset Filters
            </button>
          )}
        </div>
      </div>

      {/* Orders Table */}
      <div className="apple-card overflow-hidden">
        {loading ? (
          <TableRowSkeleton rows={8} cols={7} />
        ) : orders.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-20 text-gray-400">
            <Filter size={40} className="mb-3 opacity-30" />
            <p className="font-bold text-gray-600">No orders found</p>
            <p className="text-sm mt-1">Try adjusting your filters or date range</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-[#FBFBFD] border-b border-black/[0.06] text-xs font-bold text-gray-500 uppercase tracking-wide">
                <tr>
                  <th className="px-4 py-3.5 text-left">Order / Table</th>
                  <th className="px-4 py-3.5 text-left">Customer</th>
                  <th className="px-4 py-3.5 text-left">Waiter</th>
                  <th className="px-4 py-3.5 text-center">Items</th>
                  <th className="px-4 py-3.5 text-right">Amount</th>
                  <th className="px-4 py-3.5 text-center">Status</th>
                  <th className="px-4 py-3.5 text-left">Date & Time</th>
                  <th className="px-4 py-3.5 text-center">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-black/[0.05]">
                {orders.map(order => {
                  const cfg = STATUS_CONFIG[order.status] || STATUS_CONFIG.OPEN;
                  const isSelected = expandedId === order._id;
                  return (
                    <tr
                      key={order._id}
                      onClick={() => toggleExpand(order._id)}
                      className={`transition-colors cursor-pointer ${isSelected ? 'bg-maroon/[0.06]' : 'hover:bg-black/[0.02]'}`}
                    >
                      <td className="px-4 py-3.5">
                        <div className="flex items-center gap-2.5">
                          <span className="w-8 h-8 rounded-xl bg-black/[0.04] flex items-center justify-center shrink-0">
                            {typeIcon(order)}
                          </span>
                          <div>
                            <p className="font-bold text-[#1D1D1F]">{typeLabel(order)}</p>
                            <p className="text-xs text-gray-500 font-mono">{order._id.slice(-8)}</p>
                          </div>
                        </div>
                      </td>
                      <td className="px-4 py-3.5">
                        {order.customerName ? (
                          <div>
                            <p className="font-semibold text-[#1D1D1F]">{order.customerName}</p>
                            {order.customerPhone && <p className="text-xs text-gray-500 tabular-nums">{order.customerPhone}</p>}
                          </div>
                        ) : <span className="text-gray-400 text-xs font-medium">Walk-in</span>}
                      </td>
                      <td className="px-4 py-3.5">
                        <span className="font-medium text-gray-700">{order.waiterName || '—'}</span>
                      </td>
                      <td className="px-4 py-3.5 text-center">
                        <span className="font-bold text-gray-700 tabular-nums">{order.items?.length || 0}</span>
                      </td>
                      <td className="px-4 py-3.5 text-right font-bold text-[#1D1D1F] text-[15px] tabular-nums">
                        {formatMoney(order.totalAmountINR || 0)}
                      </td>
                      <td className="px-4 py-3.5 text-center">
                        <span className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-bold border ${cfg.color}`}>
                          {cfg.icon} {cfg.label}
                        </span>
                      </td>
                      <td className="px-4 py-3.5 text-gray-500 text-[13px] font-medium whitespace-nowrap tabular-nums">
                        {formatTime(order.createdAt)}
                      </td>
                      <td className="px-4 py-3.5 text-center" onClick={(e) => e.stopPropagation()}>
                        <div className="flex items-center justify-center gap-1.5">
                          <button
                            onClick={() => handlePrint(order._id)}
                            disabled={printingId === order._id}
                            className="inline-flex items-center gap-1 text-xs px-3 py-1.5 bg-black/[0.04] text-[#1D1D1F] rounded-lg hover:bg-black/[0.08] font-semibold transition disabled:opacity-50"
                          >
                            {printingId === order._id
                              ? <Loader2 size={12} className="animate-spin" />
                              : <Printer size={12} />}
                            Print
                          </button>
                          {(order.status === 'OPEN' || order.status === 'BILLED') && (
                            <button onClick={() => navigate(`/bill/${order._id}`)}
                              className="inline-flex items-center gap-1 text-xs px-3 py-1.5 bg-maroon text-white rounded-lg hover:bg-maroon/90 font-semibold transition">
                              <ExternalLink size={12} /> Bill
                            </button>
                          )}
                          {(order.status === 'PAID' || order.status === 'BILLED' || order.status === 'COMPLETED') && (
                            <button
                              onClick={() => handleResendWhatsApp(order._id, order.customerPhone)}
                              disabled={sendingWaId === order._id}
                              className="inline-flex items-center gap-1 text-xs px-3 py-1.5 bg-emerald-600 text-white rounded-lg hover:bg-emerald-700 font-semibold transition disabled:opacity-50"
                            >
                              {sendingWaId === order._id ? <Loader2 size={12} className="animate-spin" /> : <MessageCircle size={12} />}
                              WA
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => toggleExpand(order._id)}
                            className="p-1.5 rounded-lg text-gray-400 hover:text-maroon hover:bg-black/[0.05] transition"
                            title="Inspect order"
                            aria-label="Inspect order details"
                          >
                            <InspectArrow size={15} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* macOS Slide-Over Order Inspector Drawer */}
      {inspectedOrder && (
        <div
          className="fixed inset-0 z-40 bg-black/25 backdrop-blur-sm flex justify-end"
          onClick={() => setExpandedId(null)}
        >
          <aside
            className="w-full max-w-2xl h-full bg-white/95 backdrop-blur-2xl shadow-apple-float border-l border-black/[0.08] flex flex-col animate-fadeIn"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 border-b border-black/[0.06] flex items-center justify-between shrink-0">
              <div>
                <p className="text-xs font-bold uppercase tracking-wider text-gray-400">Order Inspector</p>
                <h2 className="text-lg font-bold text-[#1D1D1F] tracking-tight">
                  {typeLabel(inspectedOrder)} · <span className="font-mono text-sm text-gray-500">#{inspectedOrder._id.slice(-8)}</span>
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setExpandedId(null)}
                className="p-2 rounded-full bg-black/[0.05] hover:bg-black/[0.09] text-gray-600 transition-colors"
                aria-label="Close order inspector"
              >
                <X size={18} />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto">
              <OrderDetailsPanel
                order={inspectedOrder}
                detailsState={detailsCache[inspectedOrder._id]}
                onPrint={handlePrint}
                onResendWhatsApp={handleResendWhatsApp}
                onNavigate={(path) => navigate(path)}
                printingId={printingId}
                sendingWaId={sendingWaId}
              />
            </div>
          </aside>
        </div>
      )}

      {/* Pagination */}
      {totalPages > 1 && (
        <div className="flex flex-col sm:flex-row items-center justify-between gap-2.5 apple-card px-4 sm:px-5 py-3.5">
          <p className="text-sm font-medium text-gray-600 tabular-nums">
            Showing <span className="font-bold text-[#1D1D1F]">{(page - 1) * PAGE_LIMIT + 1}–{Math.min(page * PAGE_LIMIT, total)}</span> of <span className="font-bold text-[#1D1D1F]">{total}</span> orders
          </p>
          <div className="flex items-center gap-2">
            <button onClick={() => setPage(p => Math.max(1, p - 1))} disabled={page === 1}
              className="p-2 rounded-xl border border-black/[0.08] hover:bg-black/[0.04] disabled:opacity-40 disabled:cursor-not-allowed transition">
              <ChevronLeft size={16} />
            </button>
            <div className="flex gap-1">
              {Array.from({ length: Math.min(5, totalPages) }, (_, i) => {
                const pg = Math.max(1, Math.min(totalPages - 4, page - 2)) + i;
                return (
                  <button key={pg} onClick={() => setPage(pg)}
                    className={`w-8 h-8 rounded-xl text-sm font-bold tabular-nums transition ${pg === page ? 'bg-maroon text-white shadow-apple-sm' : 'border border-black/[0.08] hover:bg-black/[0.04] text-gray-700'}`}>
                    {pg}
                  </button>
                );
              })}
            </div>
            <button onClick={() => setPage(p => Math.min(totalPages, p + 1))} disabled={page === totalPages}
              className="p-2 rounded-xl border border-black/[0.08] hover:bg-black/[0.04] disabled:opacity-40 disabled:cursor-not-allowed transition">
              <ChevronRight size={16} />
            </button>
          </div>
        </div>
      )}

      {/* Hidden receipt DOM node for popup print fallback */}
      <div className="hidden">
        <div ref={receiptRef}>
          {printPreview && (
            <InvoicePrint
              preview={printPreview}
              finalTotal={printPreview.grandTotalINR ?? 0}
              discountFlat={0}
              roundOff={printPreview.roundOff ?? 0}
              paymentMode={printPreview.order?.paymentMode || 'CASH'}
              invoiceNumber={`PROFORMA-${(printPreview.order?._id || '').slice(-6).toUpperCase()}`}
              restaurant={{
                name: restaurant?.name || '',
                address: restaurant?.address || '',
                contactNumber: restaurant?.contactNumber || '',
                gstin: restaurant?.gstin || '',
                fssai: restaurant?.fssaiNumber || '',
                upiId: restaurant?.upiId || '',
              }}
            />
          )}
        </div>
      </div>
    </div>
  );
}
