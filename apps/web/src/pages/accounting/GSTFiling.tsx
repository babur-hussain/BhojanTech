import React, { useState, useEffect } from 'react';
import PageLoader from '../../components/PageLoader';
import { api } from '../../utils/api';
import { useBranchStore } from '../../store/branchStore';
import { Download, RefreshCw } from 'lucide-react';
import { toast } from '../../utils/feedback';
import { useCurrency } from '../../context/CurrencyContext';

export default function GSTFiling() {
    const { selectedBranchId } = useBranchStore();
    const { currencyCode, currencySymbol, formatMoney, taxConfig } = useCurrency();
    const [data, setData] = useState<any>(null);
    const [loading, setLoading] = useState(true);
    const [month, setMonth] = useState(new Date().getMonth() + 1);
    const [year, setYear] = useState(new Date().getFullYear());

    useEffect(() => {
        fetchGSTR1();
    }, [month, year, selectedBranchId]);

    const fetchGSTR1 = async () => {
        try {
            setLoading(true);
            const branchQs = selectedBranchId === 'all' ? '&branchId=all' : `&branchId=${selectedBranchId}`;
            const response = await api.get(`/accounting/gstr1?month=${month}&year=${year}${branchQs}`);
            setData(response.data);
        } catch (e) {
            console.error('Failed to fetch GSTR-1');
        } finally {
            setLoading(false);
        }
    };

    const isIndiaGst = (data?.outletMeta?.taxConfig?.mode || taxConfig.mode) === 'INDIA_GST';
    const activeTaxLabel = data?.outletMeta?.taxConfig?.taxLabel || taxConfig.taxLabel || 'Tax';
    const activeCur = data?.outletMeta?.currencyCode || currencyCode;

    return (
        <div className="p-6 max-w-7xl mx-auto">
            <div className="flex justify-between items-center mb-6">
                <div>
                    <h1 className="text-2xl font-bold text-gray-800">
                        {isIndiaGst ? 'GSTR-1 (Outward Supplies)' : `${activeTaxLabel} Return Summary`}
                    </h1>
                    <p className="text-sm text-gray-500">
                        {isIndiaGst ? 'Summary of all sales invoices for the month' : `Monthly outward sales & ${activeTaxLabel} summary (${activeCur})`}
                    </p>
                </div>
                <div className="flex space-x-3">
                    <select
                        value={month}
                        onChange={(e) => setMonth(parseInt(e.target.value))}
                        className="border rounded-md px-3 py-2"
                    >
                        {[...Array(12)].map((_, i) => (
                            <option key={i + 1} value={i + 1}>{new Date(2000, i).toLocaleString('default', { month: 'long' })}</option>
                        ))}
                    </select>
                    <select
                        value={year}
                        onChange={(e) => setYear(parseInt(e.target.value))}
                        className="border rounded-md px-3 py-2"
                    >
                        {[2024, 2025, 2026, 2027].map(y => (
                            <option key={y} value={y}>{y}</option>
                        ))}
                    </select>
                    <button
                        onClick={async () => {
                            try {
                                const m = `${year}-${String(month).padStart(2, '0')}`;
                                const res = await api.get(`/analytics/gst/export?month=${m}`, { responseType: 'blob' });
                                const url = window.URL.createObjectURL(new Blob([res.data]));
                                const link = document.createElement('a');
                                link.href = url;
                                link.setAttribute('download', `${isIndiaGst ? 'GSTR1' : activeTaxLabel.replace(/[^A-Za-z0-9_-]/g, '') || 'TaxReturn'}-${m}.xlsx`);
                                document.body.appendChild(link);
                                link.click();
                                link.remove();
                            } catch (e) {
                                toast.error(`Failed to download ${activeTaxLabel} Excel`);
                            }
                        }}
                        className="bg-green-600 text-white px-4 py-2 rounded-lg font-medium hover:bg-green-700 transition flex items-center shadow-sm"
                    >
                        <Download className="w-4 h-4 mr-2" />
                        {isIndiaGst ? 'Download Excel for GSTN' : `Export ${activeTaxLabel} Excel`}
                    </button>
                </div>
            </div>

            {loading ? (
                <div className="h-64 flex items-center justify-center">
                    <RefreshCw className="w-8 h-8 text-turmeric animate-spin" />
                </div>
            ) : (
                <div className="bg-white rounded-xl shadow-sm border border-gray-200 overflow-hidden">
                    <div className="p-4 bg-gray-50 border-b flex justify-between items-center">
                        <h3 className="font-semibold text-gray-700">
                            {isIndiaGst
                                ? `7. B2C (Others) - Outward Sales (${currencySymbol})`
                                : `${activeTaxLabel} Breakdown by Rate (${activeCur})`}
                        </h3>
                        <span className="text-sm text-gray-500">Total Records: {data?.docs?.totalCount || 0}</span>
                    </div>

                    {Array.isArray(data?.taxByRate) && !isIndiaGst ? (
                        <div className="overflow-x-auto">
                        <table className="w-full text-left text-sm">
                            <thead className="bg-gray-100 text-gray-600 uppercase">
                                <tr>
                                    <th className="px-6 py-3">Rate (%)</th>
                                    <th className="px-6 py-3">Taxable Value ({activeCur})</th>
                                    <th className="px-6 py-3">Components</th>
                                    <th className="px-6 py-3">Total {activeTaxLabel} ({activeCur})</th>
                                </tr>
                            </thead>
                            <tbody>
                                {data.taxByRate.length === 0 ? (
                                    <tr><td colSpan={4} className="px-6 py-8 text-center text-gray-400">No invoices for this period.</td></tr>
                                ) : data.taxByRate.map((row: any) => (
                                    <tr key={row.rate} className="border-b last:border-0 hover:bg-gray-50">
                                        <td className="px-6 py-4 font-medium">{row.rate}%</td>
                                        <td className="px-6 py-4">{formatMoney(row.taxableAmount || 0)}</td>
                                        <td className="px-6 py-4 text-xs text-gray-600">
                                            {(row.components || []).map((c: any) => `${c.name}: ${formatMoney(c.amount || 0)}`).join(' · ') || '—'}
                                        </td>
                                        <td className="px-6 py-4 font-semibold">{formatMoney(row.totalTax || 0)}</td>
                                    </tr>
                                ))}
                                <tr className="bg-yellow-50 font-bold border-t-2 border-yellow-200">
                                    <td className="px-6 py-4">TOTAL</td>
                                    <td className="px-6 py-4 text-maroon">{formatMoney(data?.totals?.totalTaxable || 0)}</td>
                                    <td className="px-6 py-4 text-xs text-maroon">
                                        {(data?.componentTotals || []).map((c: any) => `${c.name}: ${formatMoney(c.amount || 0)}`).join(' · ')}
                                    </td>
                                    <td className="px-6 py-4 text-maroon">
                                        {formatMoney(data?.totals?.totalTax ?? ((data?.totals?.totalCgst || 0) + (data?.totals?.totalSgst || 0)))}
                                    </td>
                                </tr>
                            </tbody>
                        </table>
                        </div>
                    ) : (
                        <div className="overflow-x-auto">
                        <table className="w-full text-left text-sm">
                            <thead className="bg-gray-100 text-gray-600 uppercase">
                                <tr>
                                    <th className="px-6 py-3">Rate (%)</th>
                                    <th className="px-6 py-3">Taxable Value ({activeCur})</th>
                                    <th className="px-6 py-3">CGST ({activeCur})</th>
                                    <th className="px-6 py-3">SGST ({activeCur})</th>
                                    <th className="px-6 py-3">Total Tax ({activeCur})</th>
                                </tr>
                            </thead>
                            <tbody>
                                {['5', '12', '18'].map(slab => {
                                    const slabData = data?.b2c?.[slab];
                                    if (!slabData || slabData.taxable === 0) return null;
                                    return (
                                        <tr key={slab} className="border-b last:border-0 hover:bg-gray-50">
                                            <td className="px-6 py-4 font-medium">{slab}%</td>
                                            <td className="px-6 py-4">{formatMoney(slabData.taxable)}</td>
                                            <td className="px-6 py-4">{formatMoney(slabData.cgst)}</td>
                                            <td className="px-6 py-4">{formatMoney(slabData.sgst)}</td>
                                            <td className="px-6 py-4 font-semibold">{formatMoney(slabData.cgst + slabData.sgst)}</td>
                                        </tr>
                                    );
                                })}
                                <tr className="bg-yellow-50 font-bold border-t-2 border-yellow-200">
                                    <td className="px-6 py-4">TOTAL</td>
                                    <td className="px-6 py-4 text-maroon">{formatMoney(data?.totals?.totalTaxable || 0)}</td>
                                    <td className="px-6 py-4 text-maroon">{formatMoney(data?.totals?.totalCgst || 0)}</td>
                                    <td className="px-6 py-4 text-maroon">{formatMoney(data?.totals?.totalSgst || 0)}</td>
                                    <td className="px-6 py-4 text-maroon">
                                        {formatMoney((data?.totals?.totalCgst || 0) + (data?.totals?.totalSgst || 0))}
                                    </td>
                                </tr>
                            </tbody>
                        </table>
                        </div>
                    )}

                    <div className="p-4 bg-gray-50 border-y flex justify-between items-center mt-6">
                        <h3 className="font-semibold text-gray-700">
                            {isIndiaGst ? '12. HSN-wise Summary of outward supplies' : 'Category / HSN Code Summary'}
                        </h3>
                    </div>

                    <div className="overflow-x-auto">
                    <table className="w-full text-left text-sm">
                        <thead className="bg-gray-100 text-gray-600 uppercase">
                            <tr>
                                <th className="px-6 py-3">{isIndiaGst ? 'HSN Code' : 'Code'}</th>
                                <th className="px-6 py-3">Description</th>
                                <th className="px-6 py-3">Total Qty Sold</th>
                                <th className="px-6 py-3">Total Taxable Value ({activeCur})</th>
                            </tr>
                        </thead>
                        <tbody>
                            {data?.hsn && Object.keys(data.hsn).length > 0 ? (
                                Object.keys(data.hsn).map(hsn => (
                                    <tr key={hsn} className="border-b hover:bg-gray-50">
                                        <td className="px-6 py-4 font-medium">{hsn}</td>
                                        <td className="px-6 py-4">Restaurant Services</td>
                                        <td className="px-6 py-4">{data.hsn[hsn].qty}</td>
                                        <td className="px-6 py-4">{formatMoney(data.hsn[hsn].taxable)}</td>
                                    </tr>
                                ))
                            ) : (
                                <tr>
                                    <td colSpan={4} className="px-6 py-10 text-center text-gray-500">
                                        No summary available for this period.
                                    </td>
                                </tr>
                            )}
                        </tbody>
                    </table>
                    </div>

                </div>
            )}
        </div>
    );
}
