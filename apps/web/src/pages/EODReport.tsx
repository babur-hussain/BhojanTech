import React, { useState, useEffect } from 'react';
import { EODSummary } from '@restaurant/types';
import { TrendingUp, Banknote, CreditCard, Smartphone, Receipt, Tag, Download, AlertTriangle, RefreshCw } from 'lucide-react';
import { api } from '../utils/api';
import { useBranchStore } from '../store/branchStore';
import PageLoader from '../components/PageLoader';
import { useCurrency } from '../context/CurrencyContext';

export default function EODReport() {
  const { selectedBranchId } = useBranchStore();
  const { formatMoney, taxConfig } = useCurrency();
  const [date, setDate]     = useState(new Date().toISOString().slice(0, 10));
  const [eod, setEOD]       = useState<EODSummary | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const fetch_ = async () => {
    setLoading(true);
    setError('');
    try {
      const qs = selectedBranchId === 'all' ? `date=${date}&branchId=all` : `date=${date}&branchId=${selectedBranchId}`;
      const res = await api.get(`/billing/eod?${qs}`);
      setEOD(res.data);
    } catch (e: any) {
      console.error(e);
      setError(e?.response?.data?.error || 'Failed to load EOD report.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { fetch_(); }, [date, selectedBranchId]);

  if (loading && !eod) {
    return <PageLoader message="Loading EOD report…" />;
  }

  if (error && !eod) {
    return (
      <div className="max-w-md mx-auto mt-16 bg-white rounded-2xl border border-red-200 p-8 text-center space-y-4">
        <AlertTriangle size={40} className="text-red-500 mx-auto" />
        <p className="text-red-700 font-semibold">{error}</p>
        <button
          type="button"
          onClick={fetch_}
          className="inline-flex items-center gap-2 px-4 py-2 bg-maroon text-white rounded-lg text-sm font-semibold hover:bg-opacity-90"
        >
          <RefreshCw size={15} /> Retry
        </button>
      </div>
    );
  }

  if (!eod) {
    return <PageLoader message="Loading EOD data…" />;
  }

  const pct = (v: number) => eod.totalRevenue ? ((v / eod.totalRevenue) * 100).toFixed(1) : '0';

  return (
    <div className="max-w-5xl mx-auto space-y-6">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <div>
          <h1 className="text-2xl font-bold text-maroon">End-of-Day Report</h1>
          <p className="text-gray-500 text-sm">Daily sales, GST, and payment breakdown</p>
        </div>
        <div className="flex items-center gap-3">
          <input
            type="date"
            value={date}
            max={new Date().toISOString().slice(0, 10)}
            onChange={e => setDate(e.target.value)}
            className="border rounded-lg px-3 py-2 text-sm focus:ring-saffron focus:border-saffron"
          />
          <button
            onClick={fetch_}
            disabled={loading}
            className="px-4 py-2 bg-maroon text-white rounded-lg text-sm font-semibold hover:bg-opacity-90 disabled:opacity-50"
          >
            {loading ? 'Loading…' : 'Load'}
          </button>
          <button
            onClick={() => {
              if (!eod) return;
              const rows = [
                ['EOD Report', date],
                [''],
                ['Total Revenue', eod.totalRevenue],
                ['Total Orders', eod.totalOrders],
                ['Cash Collected', eod.cashCollected],
                ['Card Collected', eod.cardCollected],
                ['UPI Collected', eod.upiCollected],
                ['Wallet Spend Collected', eod.walletCollected ?? 0],
                ['Wallet top-ups (cash)', eod.walletTopupsCashINR ?? 0],
                ['Wallet top-ups (UPI/Card)', (eod.walletTopupsUpiINR ?? 0) + (eod.walletTopupsCardINR ?? 0)],
                [`Total ${taxConfig.taxLabel || 'Tax'}`, eod.totalGSTCollected?.toFixed(2) || 0],
                ...(taxConfig.mode === 'INDIA_GST'
                  ? [
                      ['CGST', eod.cgstCollected?.toFixed(2) || 0],
                      ['SGST', eod.sgstCollected?.toFixed(2) || 0],
                    ]
                  : []),
                ['Discounts', eod.totalDiscounts?.toFixed(2) || 0],
                [''],
                ['Invoice No', 'Payment Mode', 'Grand Total'],
                ...(eod.invoices || []).map((inv: any) => [inv.invoiceNumber, inv.mode, inv.grandTotal]),
              ];
              const csv = rows.map(r => r.join(',')).join('\n');
              const blob = new Blob([csv], { type: 'text/csv' });
              const url = URL.createObjectURL(blob);
              const a = document.createElement('a');
              a.href = url;
              a.download = `EOD-Report-${date}.csv`;
              a.click();
              URL.revokeObjectURL(url);
            }}
            className="flex items-center gap-1 px-4 py-2 border border-gray-300 rounded-lg text-sm font-semibold text-gray-700 hover:bg-gray-50"
          >
            <Download size={16} /> Export
          </button>
        </div>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <KPICard
          icon={<TrendingUp size={22} className="text-saffron" />}
          label="Total Revenue"
          value={formatMoney(eod.totalRevenue)}
          sub={`${eod.totalOrders} orders`}
          bg="bg-orange-50 border-saffron"
        />
        <KPICard
          icon={<Banknote size={22} className="text-green-600" />}
          label="Cash"
          value={formatMoney(eod.cashCollected)}
          sub={`${pct(eod.cashCollected)}%`}
          bg="bg-green-50 border-green-400"
        />
        <KPICard
          icon={<CreditCard size={22} className="text-blue-600" />}
          label="Card"
          value={formatMoney(eod.cardCollected)}
          sub={`${pct(eod.cardCollected)}%`}
          bg="bg-blue-50 border-blue-400"
        />
        <KPICard
          icon={<Smartphone size={22} className="text-purple-600" />}
          label="UPI"
          value={formatMoney(eod.upiCollected)}
          sub={`${pct(eod.upiCollected)}%`}
          bg="bg-purple-50 border-purple-400"
        />
      </div>

      {/* Revenue Bar */}
      <div className="bg-white rounded-xl shadow-sm border border-gray-100 p-6">
        <h2 className="font-bold text-gray-700 mb-4">Payment Breakdown</h2>
        <div className="h-8 rounded-full overflow-hidden flex">
          <div className="bg-green-500 transition-all" style={{ width: `${pct(eod.cashCollected)}%` }} title={`Cash ${pct(eod.cashCollected)}%`} />
          <div className="bg-blue-500 transition-all"  style={{ width: `${pct(eod.cardCollected)}%` }} title={`Card ${pct(eod.cardCollected)}%`} />
          <div className="bg-purple-500 transition-all" style={{ width: `${pct(eod.upiCollected)}%` }} title={`UPI ${pct(eod.upiCollected)}%`} />
        </div>
        <div className="flex gap-6 mt-3 text-sm">
          <div className="flex items-center gap-1.5"><div className="w-3 h-3 rounded-full bg-green-500" /><span>Cash {pct(eod.cashCollected)}%</span></div>
          <div className="flex items-center gap-1.5"><div className="w-3 h-3 rounded-full bg-blue-500" /><span>Card {pct(eod.cardCollected)}%</span></div>
          <div className="flex items-center gap-1.5"><div className="w-3 h-3 rounded-full bg-purple-500" /><span>UPI {pct(eod.upiCollected)}%</span></div>
        </div>
      </div>

      <div className="grid lg:grid-cols-2 gap-4">
        {/* Tax Summary */}
        <div className="bg-white rounded-xl shadow-sm border border-gray-100 overflow-hidden">
          <div className="bg-gray-50 px-4 py-3 border-b font-bold text-gray-700">
            {taxConfig.taxLabel || 'Tax'} Collected (for Accounting)
          </div>
          <div className="p-4 space-y-3">
            <div className="flex justify-between items-center py-2 border-b">
              <span className="text-gray-600">Total {taxConfig.taxLabel || 'Tax'}</span>
              <span className="font-bold text-xl text-maroon">{formatMoney(eod.totalGSTCollected)}</span>
            </div>
            {taxConfig.mode === 'INDIA_GST' && (
              <>
                <div className="flex justify-between text-sm">
                  <span className="text-blue-600 font-medium">CGST</span>
                  <span className="font-semibold">{formatMoney(eod.cgstCollected)}</span>
                </div>
                <div className="flex justify-between text-sm">
                  <span className="text-purple-600 font-medium">SGST</span>
                  <span className="font-semibold">{formatMoney(eod.sgstCollected)}</span>
                </div>
              </>
            )}
            <div className="flex justify-between text-sm pt-2 border-t">
              <span className="flex items-center gap-1 text-gray-500"><Tag size={14} /> Discounts given</span>
              <span className="font-semibold text-orange-600">{formatMoney(eod.totalDiscounts)}</span>
            </div>
            {(Boolean(eod.walletTopupsCashINR) || Boolean(eod.walletTopupsTotalINR) || Boolean(eod.walletCollected)) && (
              <div className="pt-2 border-t space-y-1.5 text-sm">
                <div className="flex justify-between">
                  <span className="text-emerald-700 font-semibold">Wallet top-ups (cash)</span>
                  <span className="font-bold text-emerald-700">{formatMoney(eod.walletTopupsCashINR ?? 0)}</span>
                </div>
                <div className="flex justify-between text-xs text-gray-500">
                  <span>Wallet top-ups (UPI / Card)</span>
                  <span>{formatMoney((eod.walletTopupsUpiINR ?? 0) + (eod.walletTopupsCardINR ?? 0))}</span>
                </div>
                <div className="flex justify-between text-xs text-gray-500">
                  <span>Wallet balance spent on orders</span>
                  <span>{formatMoney(eod.walletCollected ?? 0)}</span>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Invoice List */}
        <div className="bg-white rounded-xl shadow-sm border border-gray-100 overflow-hidden">
          <div className="bg-gray-50 px-4 py-3 border-b font-bold text-gray-700 flex justify-between items-center">
            <span>Today's Invoices</span>
            <span className="bg-maroon text-white text-xs px-2 py-0.5 rounded-full">{eod.totalOrders}</span>
          </div>
          <div className="overflow-y-auto max-h-64 divide-y divide-gray-50">
            {eod.invoices.map((inv, i) => (
              <div key={i} className="px-4 py-2.5 flex justify-between items-center hover:bg-gray-50 text-sm">
                <div className="flex items-center gap-2">
                  <Receipt size={14} className="text-gray-400" />
                  <span className="font-mono text-xs text-gray-500">{inv.invoiceNumber}</span>
                </div>
                <div className="flex items-center gap-3">
                  <span className={`text-xs px-2 py-0.5 rounded font-medium
                    ${inv.mode === 'CASH' ? 'bg-green-100 text-green-700' : ''}
                    ${inv.mode === 'CARD' ? 'bg-blue-100 text-blue-700' : ''}
                    ${inv.mode === 'UPI'  ? 'bg-purple-100 text-purple-700' : ''}
                    ${inv.mode === 'SPLIT'? 'bg-orange-100 text-orange-700' : ''}
                  `}>{inv.mode}</span>
                  <span className="font-semibold">{formatMoney(inv.grandTotal)}</span>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

function KPICard({ icon, label, value, sub, bg }: { icon: React.ReactNode; label: string; value: string; sub: string; bg: string }) {
  return (
    <div className={`rounded-xl border-2 p-4 ${bg}`}>
      <div className="flex items-center gap-2 mb-2">{icon}<span className="text-sm font-medium text-gray-600">{label}</span></div>
      <div className="text-2xl font-black text-gray-800">{value}</div>
      <div className="text-xs text-gray-500 mt-0.5">{sub}</div>
    </div>
  );
}
