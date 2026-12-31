import React, { useState, useEffect, useRef, useCallback } from 'react';
import { DashboardSkeleton } from '../components/UI/Skeletons';
import {
  AreaChart, Area, BarChart, Bar, PieChart, Pie, Cell,
  XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer,
} from 'recharts';
import {
  TrendingUp, TrendingDown, ShoppingBag, Users,
  Table, Activity, RefreshCw, Share2, FileText, MonitorPlay, FileBarChart, PlusCircle, ListOrdered, Receipt, Calendar
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { inrFormat, pctFormat, shortInr } from '../utils/format';
import InsightsWidget from '../components/AI/InsightsWidget';
import { useBranchStore } from '../store/branchStore';
import { useSocket } from '../hooks/useSocket';
import { Building2, Award } from 'lucide-react';

import { api } from '../utils/api';

const MODE_COLORS: Record<string, string> = { CASH: '#16a34a', CARD: '#3b82f6', UPI: '#8b5cf6', SPLIT: '#f59e0b' };
const PIE_COLORS = ['#800000', '#FF9933', '#FFD700', '#4f46e5', '#10b981'];

function timeAgo(d: Date) {
  const mins = Math.floor((Date.now() - new Date(d).getTime()) / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  return `${Math.floor(mins / 60)}h ago`;
}

// ─── Custom Tooltip ───────────────────────────────────────────────────────────
const RevenueTooltip = ({ active, payload, label }: any) => {
  if (!active || !payload?.length) return null;
  return (
    <div className="bg-white/95 backdrop-blur-xl text-[#1D1D1F] text-[13px] rounded-2xl shadow-apple-float ring-1 ring-black/[0.08] px-3.5 py-2.5 tabular-nums">
      <p className="font-bold text-gray-500 text-xs mb-1">{label}</p>
      {payload.map((p: any) => (
        <p key={p.dataKey} className="font-bold" style={{ color: p.color || '#7C1D1D' }}>
          {p.dataKey === 'revenue' ? inrFormat(p.value) : `${p.value} orders`}
        </p>
      ))}
    </div>
  );
};

// ─── Main Dashboard ───────────────────────────────────────────────────────────
export default function AnalyticsDashboard() {
  const { selectedBranchId } = useBranchStore();
  const { subscribe } = useSocket();
  const [kpi, setKpi] = useState<any>(null);
  const [error, setError] = useState(false);
  const [trend, setTrend] = useState<any[]>([]);
  const [hourly, setHourly] = useState<any[]>([]);
  const [pie, setPie] = useState<any[]>([]);
  const [monthly, setMonthly] = useState<any[]>([]);
  const [lastUpdate, setLastUpdate] = useState(new Date());
  const [liveOrders, setLiveOrders] = useState<any[]>([]);
  const [activeOnlineCount, setActiveOnlineCount] = useState(0);
  const [pendingBookings, setPendingBookings] = useState(0);

  const fetchData = useCallback(async () => {
    try {
      setError(false);
      const qs = selectedBranchId !== 'all' ? `?branchId=${selectedBranchId}` : '';
      const istToday = new Date(Date.now() + 5.5 * 60 * 60 * 1000).toISOString().split('T')[0];
      const eodQs = `${qs ? `${qs}&` : '?'}date=${istToday}`;

      const [dashRes, trendRes, hourlyRes, catRes, monthRes, liveRes, eodRes] = await Promise.all([
        api.get(`/analytics/dashboard${qs}`),
        api.get(`/analytics/revenue-trend${qs}`),
        api.get(`/analytics/hourly-volume${qs}`),
        api.get(`/analytics/revenue-by-category${qs}`),
        api.get(`/analytics/monthly-comparison${qs}`),
        api.get(`/analytics/live-activity${qs}`).catch(() => ({ data: null })),
        api.get(`/billing/eod${eodQs}`).catch(() => ({ data: null })),
      ]);

      const dash = dashRes.data;
      const live = liveRes?.data;
      const eod = eodRes?.data;

      // Prefer uncached live-activity / EOD figures over potentially cached dashboard metrics
      const liveRevenue =
        typeof live?.todayRevenue === 'number' && (live.todayRevenue > 0 || (eod?.totalRevenue ?? 0) === 0)
          ? live.todayRevenue
          : (typeof eod?.totalRevenue === 'number' ? eod.totalRevenue : dash.todayRevenue);
      const liveOrdersCount =
        typeof live?.todayOrders === 'number' && (live.todayOrders > 0 || (eod?.totalOrders ?? 0) === 0)
          ? live.todayOrders
          : (typeof eod?.totalOrders === 'number' ? eod.totalOrders : dash.todayOrders);
      const mergedRevenue = Math.max(liveRevenue ?? 0, dash.todayRevenue ?? 0);
      const mergedOrders = Math.max(liveOrdersCount ?? 0, dash.todayOrders ?? 0);
      const mergedAvg = mergedOrders > 0 ? +(mergedRevenue / mergedOrders).toFixed(2) : 0;
      const totalTables = live?.totalTables ?? dash.totalTables;
      const occupiedTables = live?.occupiedTables ?? dash.occupiedTables;
      const occupancyRate = totalTables > 0 ? Math.round((occupiedTables / totalTables) * 100) : dash.occupancyRate;

      setKpi({
        ...dash,
        todayRevenue: mergedRevenue,
        todayOrders: mergedOrders,
        avgOrderValue: mergedAvg,
        totalTables,
        occupiedTables,
        occupancyRate,
        activeOrders: typeof live?.openOrdersCount === 'number' ? live.openOrdersCount : dash.activeOrders,
        recentOrders:
          Array.isArray(dash.recentOrders) && dash.recentOrders.length > 0
            ? dash.recentOrders
            : (live?.recentInvoices ?? []),
      });

      const mappedTrend = trendRes.data.map((d: any, idx: number, arr: any[]) => {
        const isToday = idx === arr.length - 1;
        return {
          ...d,
          revenue: isToday ? Math.max(d.revenue || 0, mergedRevenue) : d.revenue,
          orders: isToday ? Math.max(d.orders || 0, mergedOrders) : d.orders,
          date: new Date(d.date).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }),
        };
      });
      setTrend(mappedTrend);

      // Map hours 0-23 to readable format (merge live hourly if cached hourly is empty)
      const rawHourly =
        Array.isArray(hourlyRes.data) && hourlyRes.data.some((h: any) => h.revenue > 0 || h.orders > 0)
          ? hourlyRes.data
          : (Array.isArray(live?.hourlyData) && live.hourlyData.length > 0 ? live.hourlyData : hourlyRes.data);
      setHourly(rawHourly.map((d: any) => {
        const ampm = d.hour >= 12 ? 'PM' : 'AM';
        const h = d.hour % 12 || 12;
        return { ...d, hour: `${h}${ampm}` };
      }));

      // Map category data
      setPie(catRes.data.map((d: any, idx: number) => ({
        name: d._id || 'General',
        value: d.total,
        color: PIE_COLORS[idx % PIE_COLORS.length]
      })));

      setMonthly(monthRes.data.map((d: any) => {
        const [y, m] = d.month.split('-');
        const date = new Date(parseInt(y), parseInt(m) - 1);
        return { ...d, month: date.toLocaleDateString('en-US', { month: 'short' }) };
      }));

      setLastUpdate(new Date());

      // Live open orders & pending bookings for badges/panel
      try {
        const [ordersRes, bookingsRes] = await Promise.all([
          api.get(`/orders/active`),
          api.get(`/bookings?date=${istToday}`)
        ]);
        const allOrders = Array.isArray(ordersRes.data) ? ordersRes.data : [];
        const openAll = allOrders.filter((o: any) => o.status === 'OPEN');
        setActiveOnlineCount(openAll.filter((o: any) => !o.tableNumber || o.tableNumber === 'TAKEAWAY').length);
        setLiveOrders(openAll.filter((o: any) => o.tableNumber && o.tableNumber !== 'TAKEAWAY'));
        const allBookings = Array.isArray(bookingsRes.data) ? bookingsRes.data : [];
        setPendingBookings(allBookings.filter((b: any) => ['PENDING', 'CONFIRMED', 'READY'].includes(b.status)).length);
      } catch (e) {
        console.warn('Live orders fetch failed:', e);
      }
    } catch (e) {
      console.error('Failed to fetch analytics', e);
      setError(true);
    }
  }, [selectedBranchId]);

  const fetchDataRef = useRef(fetchData);
  fetchDataRef.current = fetchData;

  useEffect(() => {
    fetchData();
    const t = setInterval(() => {
      if (document.visibilityState === 'visible') {
        fetchData();
      }
    }, 30000);
    const onVis = () => {
      if (document.visibilityState === 'visible') fetchData();
    };
    document.addEventListener('visibilitychange', onVis);

    let debounceTimer: ReturnType<typeof setTimeout> | null = null;
    const scheduleRefresh = () => {
      if (debounceTimer) clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => {
        fetchDataRef.current();
      }, 400);
    };
    const unsubs = [
      subscribe('order_update', scheduleRefresh),
      subscribe('table_update', scheduleRefresh),
      subscribe('kot_created', scheduleRefresh),
      subscribe('bill_requested', scheduleRefresh),
      subscribe('waiter_notification', scheduleRefresh),
      subscribe('delivery_order_placed', scheduleRefresh),
    ];

    return () => {
      clearInterval(t);
      if (debounceTimer) clearTimeout(debounceTimer);
      document.removeEventListener('visibilitychange', onVis);
      unsubs.forEach(u => u());
    };
  }, [fetchData, subscribe]);

  if (!kpi) {
    if (error) {
      return (
        <div className="flex flex-col items-center justify-center h-64 gap-4 text-gray-500">
          <p className="text-lg font-semibold">Failed to load analytics</p>
          <p className="text-sm text-gray-400">The server may be starting up. Please try again.</p>
          <button
            onClick={fetchData}
            className="flex items-center gap-2 px-4 py-2 bg-maroon text-white rounded-xl text-sm font-semibold hover:bg-opacity-90 transition-colors"
          >
            <RefreshCw size={14} /> Retry
          </button>
        </div>
      );
    }
    return <DashboardSkeleton />;
  }

  const shareWhatsApp = () => {
    const msg = `📊 *Today's Summary*\n\n` +
      `💰 Revenue: ${inrFormat(kpi.todayRevenue)}\n` +
      `🧾 Orders: ${kpi.todayOrders}\n` +
      `📈 vs Yesterday: ${pctFormat(kpi.vsYesterday)}\n` +
      `🪑 Occupancy: ${kpi.occupancyRate}%\n` +
      `⏱ Active Orders: ${kpi.activeOrders}\n\n` +
      `_Generated by RestaurantOS_`;
    window.open(`https://wa.me/?text=${encodeURIComponent(msg)}`);
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <div>
          <h1 className="text-2xl md:text-[28px] font-bold tracking-tight text-[#1D1D1F]">Live Dashboard</h1>
          <p className="text-gray-500 text-[13px] mt-1 flex items-center gap-1.5 font-semibold">
            <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
            <span>Live · Updated {timeAgo(lastUpdate)}</span>
          </p>
        </div>
        <div className="flex items-center gap-2 w-full sm:w-auto">
          <button
            onClick={fetchData}
            className="flex-1 sm:flex-none flex items-center justify-center gap-1.5 px-4 py-2 bg-white border border-black/[0.08] shadow-apple-sm rounded-full text-sm font-semibold text-[#1D1D1F] hover:bg-gray-50 transition-colors"
          >
            <RefreshCw size={14} className="text-gray-600" />
            <span>Refresh</span>
          </button>
          <button
            onClick={shareWhatsApp}
            className="flex-1 sm:flex-none flex items-center justify-center gap-1.5 px-4 py-2 bg-emerald-600 text-white rounded-full text-sm font-semibold shadow-apple-sm hover:bg-emerald-700 transition-colors"
          >
            <Share2 size={14} />
            <span>Share</span>
          </button>
        </div>
      </div>

      {/* AI Insights Widget */}
      <InsightsWidget />

      {/* Quick Actions */}
      <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-3.5">
        <Link
          to="/live-orders"
          className="apple-card relative flex flex-col items-center justify-center p-4 hover:shadow-apple-card hover:-translate-y-0.5 transition-all group"
        >
          {liveOrders.length > 0 && (
            <span className="absolute top-2.5 right-2.5 min-w-[22px] h-[22px] flex items-center justify-center bg-rose-500 text-white text-xs font-bold tabular-nums rounded-full px-1.5 shadow-sm">
              {liveOrders.length}
            </span>
          )}
          <div className="w-11 h-11 bg-rose-50 text-maroon rounded-2xl flex items-center justify-center mb-2.5 group-hover:scale-105 transition-transform">
            <ListOrdered size={22} />
          </div>
          <span className="text-sm font-bold text-[#1D1D1F]">View Orders</span>
        </Link>
        <Link
          to="/bookings"
          className="apple-card relative flex flex-col items-center justify-center p-4 hover:shadow-apple-card hover:-translate-y-0.5 transition-all group"
        >
          {pendingBookings > 0 && (
            <span className="absolute top-2.5 right-2.5 min-w-[22px] h-[22px] flex items-center justify-center bg-saffron text-white text-xs font-bold tabular-nums rounded-full px-1.5 shadow-sm">
              {pendingBookings}
            </span>
          )}
          <div className="w-11 h-11 bg-pink-50 text-pink-600 rounded-2xl flex items-center justify-center mb-2.5 group-hover:scale-105 transition-transform">
            <Calendar size={22} />
          </div>
          <span className="text-sm font-bold text-[#1D1D1F]">Bookings</span>
        </Link>
        <Link
          to="/pos"
          className="apple-card flex flex-col items-center justify-center p-4 hover:shadow-apple-card hover:-translate-y-0.5 transition-all group"
        >
          <div className="w-11 h-11 bg-blue-50 text-blue-600 rounded-2xl flex items-center justify-center mb-2.5 group-hover:scale-105 transition-transform">
            <Receipt size={22} />
          </div>
          <span className="text-sm font-bold text-[#1D1D1F]">Create Invoice</span>
        </Link>
        <Link
          to="/tables"
          className="apple-card flex flex-col items-center justify-center p-4 hover:shadow-apple-card hover:-translate-y-0.5 transition-all group"
        >
          <div className="w-11 h-11 bg-purple-50 text-purple-600 rounded-2xl flex items-center justify-center mb-2.5 group-hover:scale-105 transition-transform">
            <Table size={22} />
          </div>
          <span className="text-sm font-bold text-[#1D1D1F]">Tables</span>
        </Link>
        <Link
          to="/reports"
          className="apple-card flex flex-col items-center justify-center p-4 hover:shadow-apple-card hover:-translate-y-0.5 transition-all group col-span-2 sm:col-span-1"
        >
          <div className="w-11 h-11 bg-emerald-50 text-emerald-600 rounded-2xl flex items-center justify-center mb-2.5 group-hover:scale-105 transition-transform">
            <FileBarChart size={22} />
          </div>
          <span className="text-sm font-bold text-[#1D1D1F]">Reports</span>
        </Link>
      </div>

      {/* Live Table Orders Panel */}
      <div className="apple-card overflow-hidden">
        <div className="px-5 py-3.5 border-b border-black/[0.06] flex justify-between items-center bg-white">
          <div className="flex items-center gap-2.5">
            <span
              className={`w-2.5 h-2.5 rounded-full ${liveOrders.length > 0 ? 'bg-rose-500 animate-pulse' : 'bg-gray-300'
                }`}
            />
            <h2 className="text-base font-bold tracking-tight text-[#1D1D1F]">
              Live Table Orders
            </h2>
            <span
              className={`text-xs font-bold tabular-nums px-2.5 py-0.5 rounded-full ${liveOrders.length > 0
                  ? 'bg-rose-50 text-rose-600 border border-rose-200/70'
                  : 'bg-black/[0.05] text-gray-600'
                }`}
            >
              {liveOrders.length} OPEN
            </span>
          </div>
          <Link to="/live-orders" className="text-[13px] font-bold text-maroon hover:underline">
            View All →
          </Link>
        </div>
        <div className="divide-y divide-black/[0.05] overflow-y-auto max-h-72">
          {liveOrders.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-10 text-gray-500 gap-1.5">
              <Activity size={28} className="text-gray-300" />
              <p className="text-sm font-semibold text-gray-600">No open table orders right now</p>
              <p className="text-[13px] font-medium text-gray-400">Orders will appear here as soon as a table is occupied</p>
            </div>
          ) : liveOrders.map((order: any, i: number) => (
            <Link to={`/bill/${order._id}`} key={i} className="px-5 py-3.5 flex items-center justify-between hover:bg-black/[0.02] transition-colors block">
              <div className="flex items-center justify-between w-full">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 bg-maroon/10 text-maroon rounded-xl flex items-center justify-center font-bold text-[13px]">
                    {order.tableNumber || 'TK'}
                  </div>
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <p className="text-sm font-bold text-[#1D1D1F]">
                        {order.isOnlineOrder ? 'Delivery Order' : `Table ${order.tableNumber}`}
                      </p>
                      {order.billRequested && (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-600 text-white animate-pulse">
                          Bill Requested · Table {order.tableNumber}
                        </span>
                      )}
                    </div>
                    <p className="text-[13px] font-medium text-gray-500">
                      {order.waiterName || 'Staff'}
                      {typeof order.guestCount === 'number' && order.guestCount > 0 ? ` · ${order.guestCount} guest${order.guestCount !== 1 ? 's' : ''}` : ''}
                      {` · ${order.items?.length || 0} item${(order.items?.length || 0) !== 1 ? 's' : ''} · ${timeAgo(order.createdAt)}`}
                    </p>
                  </div>
                </div>
                <div className="text-right">
                  <p className="font-bold text-[#1D1D1F] text-[15px] tabular-nums">{inrFormat(order.totalAmountINR || 0)}</p>
                  <span className={`text-[11px] px-2.5 py-0.5 rounded-full font-bold ${
                    order.billRequested ? 'bg-maroon text-white' : 'bg-emerald-50 text-emerald-700'
                  }`}>
                    {order.billRequested ? 'Generate / Print Bill' : 'OPEN'}
                  </span>
                </div>
              </div>
            </Link>
          ))}
        </div>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <KPICard
          title={selectedBranchId === 'all' ? 'Consolidated Revenue' : 'Revenue'}
          value={inrFormat(kpi.todayRevenue)}
          sub={`${pctFormat(kpi.vsYesterday)} vs yesterday`}
          subColor={kpi.vsYesterday >= 0 ? 'text-emerald-600' : 'text-rose-500'}
          icon={<TrendingUp size={18} className="text-saffron" />}
          iconBg="bg-orange-50"
        />
        <KPICard
          title="Orders Today"
          value={String(kpi.todayOrders)}
          sub={`Avg ${inrFormat(kpi.avgOrderValue)} / order`}
          icon={<ShoppingBag size={18} className="text-blue-600" />}
          iconBg="bg-blue-50"
        />
        <KPICard
          title="Table Occupancy"
          value={`${kpi.occupancyRate}%`}
          sub={`${kpi.occupiedTables} of ${kpi.totalTables} tables`}
          icon={<Table size={18} className="text-purple-600" />}
          iconBg="bg-purple-50"
        />
        <KPICard
          title="Active Orders"
          value={String(kpi.activeOrders)}
          sub={`${activeOnlineCount} Online/Takeaway · ${kpi.activeOrders - activeOnlineCount} Dine-In`}
          subColor="text-gray-500"
          icon={<Activity size={18} className="text-emerald-600" />}
          iconBg="bg-emerald-50"
        />
      </div>

      {/* Charts Row 1 */}
      <div className="grid lg:grid-cols-3 gap-4">
        {/* Revenue Trend */}
        <div className="lg:col-span-2 apple-card p-5">
          <h2 className="text-base font-bold tracking-tight text-[#1D1D1F] mb-4">7-Day Revenue Trend</h2>
          <ResponsiveContainer width="100%" height={220}>
            <AreaChart data={trend}>
              <defs>
                <linearGradient id="revenueAreaGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#7C1D1D" stopOpacity={0.22} />
                  <stop offset="100%" stopColor="#7C1D1D" stopOpacity={0.0} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" stroke="#F0F0F3" vertical={false} />
              <XAxis dataKey="date" tick={{ fontSize: 12, fontWeight: 500, fill: '#6E6E73' }} tickLine={false} axisLine={false} />
              <YAxis tickFormatter={v => shortInr(v)} tick={{ fontSize: 12, fontWeight: 500, fill: '#6E6E73' }} tickLine={false} axisLine={false} />
              <Tooltip content={<RevenueTooltip />} />
              <Area
                type="monotone"
                dataKey="revenue"
                stroke="#7C1D1D"
                strokeWidth={2.5}
                fill="url(#revenueAreaGrad)"
                isAnimationActive={false}
                dot={{ r: 3.5, fill: '#7C1D1D', strokeWidth: 0 }}
                activeDot={{ r: 6, fill: '#7C1D1D', stroke: '#fff', strokeWidth: 2 }}
              />
            </AreaChart>
          </ResponsiveContainer>
        </div>

        {/* Revenue by Category Pie */}
        <div className="apple-card p-5">
          <h2 className="text-base font-bold tracking-tight text-[#1D1D1F] mb-2">Revenue by Category</h2>
          <ResponsiveContainer width="100%" height={200}>
            <PieChart>
              <Pie data={pie} cx="50%" cy="50%" innerRadius={52} outerRadius={80}
                dataKey="value" nameKey="name" paddingAngle={3} isAnimationActive={false}>
                {pie.map((entry, i) => <Cell key={i} fill={entry.color} />)}
              </Pie>
              <Tooltip formatter={(v: any) => inrFormat(v)} />
            </PieChart>
          </ResponsiveContainer>
          <div className="space-y-1.5 mt-1">
            {pie.map(p => (
              <div key={p.name} className="flex items-center justify-between text-[13px]">
                <div className="flex items-center gap-2">
                  <div className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: p.color }} />
                  <span className="font-medium text-gray-700">{p.name}</span>
                </div>
                <span className="font-bold text-[#1D1D1F] tabular-nums">{inrFormat(p.value)}</span>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Charts Row 2 */}
      <div className="grid lg:grid-cols-2 gap-4">
        {/* Hourly Volume */}
        <div className="apple-card p-5">
          <h2 className="text-base font-bold tracking-tight text-[#1D1D1F] mb-0.5">Hourly Order Volume</h2>
          <p className="text-[13px] font-medium text-gray-500 mb-4">Peak hours — useful for staffing decisions</p>
          <ResponsiveContainer width="100%" height={200}>
            <BarChart data={hourly} barSize={18}>
              <CartesianGrid strokeDasharray="3 3" stroke="#F0F0F3" vertical={false} />
              <XAxis dataKey="hour" tick={{ fontSize: 11, fontWeight: 500, fill: '#6E6E73' }} tickLine={false} axisLine={false} />
              <YAxis tick={{ fontSize: 11, fontWeight: 500, fill: '#6E6E73' }} tickLine={false} axisLine={false} />
              <Tooltip content={<RevenueTooltip />} />
              <Bar dataKey="orders" fill="#F97316" radius={[6, 6, 0, 0]} isAnimationActive={false} />
            </BarChart>
          </ResponsiveContainer>
        </div>

        {/* Monthly Comparison */}
        <div className="apple-card p-5">
          <h2 className="text-base font-bold tracking-tight text-[#1D1D1F] mb-4">6-Month Revenue</h2>
          <ResponsiveContainer width="100%" height={200}>
            <BarChart data={monthly} barSize={28}>
              <CartesianGrid strokeDasharray="3 3" stroke="#F0F0F3" vertical={false} />
              <XAxis dataKey="month" tick={{ fontSize: 12, fontWeight: 500, fill: '#6E6E73' }} tickLine={false} axisLine={false} />
              <YAxis tickFormatter={v => shortInr(v)} tick={{ fontSize: 11, fontWeight: 500, fill: '#6E6E73' }} tickLine={false} axisLine={false} />
              <Tooltip content={<RevenueTooltip />} />
              <Bar dataKey="revenue" fill="#7C1D1D" radius={[6, 6, 0, 0]} isAnimationActive={false} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>

      {/* Live Orders Feed */}
      <div className="apple-card overflow-hidden">
        <div className="px-5 py-3.5 border-b border-black/[0.06] flex justify-between items-center">
          <h2 className="text-base font-bold tracking-tight text-[#1D1D1F]">Live Order Feed</h2>
          <span className="flex items-center gap-1.5 text-[13px] text-emerald-600 font-semibold">
            <span className="w-2 h-2 bg-emerald-500 rounded-full animate-pulse" /> Live
          </span>
        </div>
        <div className="divide-y divide-black/[0.05]">
          {kpi.recentOrders.map((order: any, i: number) => (
            <div key={i} className="px-5 py-3.5 flex items-center justify-between hover:bg-black/[0.02] transition-colors">
              <div className="flex items-center gap-3">
                <div className="min-w-[2.25rem] px-2 h-8 bg-black/[0.05] rounded-lg flex items-center justify-center text-maroon font-bold text-[13px]">
                  {order.tableNumber || 'TK'}
                </div>
                <div>
                  <p className="text-sm font-bold text-[#1D1D1F] tabular-nums">{order.invoiceNumber}</p>
                  <p className="text-[13px] font-medium text-gray-500">{order.waiterName} · {timeAgo(order.createdAt)}</p>
                </div>
              </div>
              <div className="flex items-center gap-3">
                <span className="text-xs px-2.5 py-0.5 rounded-full font-bold"
                  style={{ backgroundColor: MODE_COLORS[order.paymentMode] + '1A', color: MODE_COLORS[order.paymentMode] }}>
                  {order.paymentMode}
                </span>
                <span className="font-bold text-[#1D1D1F] text-[15px] tabular-nums">{inrFormat(order.grandTotal)}</span>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function KPICard({ title, value, sub, subColor = 'text-gray-500', icon, iconBg = 'bg-gray-50' }: any) {
  return (
    <div className="apple-card p-5 transition-all hover:shadow-apple-card">
      <div className="flex justify-between items-start mb-3">
        <p className="text-xs font-bold text-gray-500 uppercase tracking-[0.05em]">{title}</p>
        <div className={`w-9 h-9 ${iconBg} rounded-xl flex items-center justify-center shrink-0`}>{icon}</div>
      </div>
      <p className="text-[28px] md:text-[30px] font-bold tracking-tight text-[#1D1D1F] tabular-nums leading-tight">{value}</p>
      <p className={`text-[13px] mt-1.5 font-semibold ${subColor}`}>{sub}</p>
    </div>
  );
}
