import React, { useState, useEffect } from 'react';
import PageLoader from '../../components/PageLoader';
import { api } from '../../utils/api';
import { useBranchStore } from '../../store/branchStore';
import { RefreshCw, Download, PiggyBank } from 'lucide-react';
import { useCurrency } from '../../context/CurrencyContext';

export default function ProfitLoss() {
    const { selectedBranchId } = useBranchStore();
    const { formatMoney, taxConfig } = useCurrency();
    const [data, setData] = useState<any>(null);
    const [loading, setLoading] = useState(true);
    const [month, setMonth] = useState(new Date().getMonth() + 1);
    const [year, setYear] = useState(new Date().getFullYear());

    useEffect(() => {
        fetchPnL();
    }, [month, year, selectedBranchId]);

    const fetchPnL = async () => {
        try {
            setLoading(true);
            const branchQs = selectedBranchId === 'all' ? '&branchId=all' : `&branchId=${selectedBranchId}`;
            const response = await api.get(`/accounting/pnl?month=${month}&year=${year}${branchQs}`);
            setData(response.data);
        } catch (e) {
            console.error('Failed to fetch PnL');
        } finally {
            setLoading(false);
        }
    };

    return (
        <div className="p-3 sm:p-6 max-w-4xl mx-auto">
            <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 mb-6">
                <div>
                    <h1 className="text-xl sm:text-2xl font-bold text-gray-800 flex items-center">
                        <PiggyBank className="w-6 h-6 mr-2 text-turmeric shrink-0" />
                        Profit & Loss Statement
                    </h1>
                    <p className="text-xs sm:text-sm text-gray-500">Income, COGS, and Operational Expenses</p>
                </div>
                <div className="flex flex-wrap gap-2 sm:gap-3 w-full sm:w-auto">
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
                        onClick={() => {
                            if (!data) return;
                            const monthName = new Date(year, month - 1).toLocaleString('default', { month: 'long' });
                            const rows = [
                                [`Profit & Loss Statement - ${monthName} ${year}`],
                                [''],
                                ['REVENUE'],
                                ['Dine-In & Takeaway', data.revenue?.dineIn?.toFixed(2) || '0.00'],
                                ['Online Delivery', data.revenue?.online?.toFixed(2) || '0.00'],
                                ['Total Revenue', data.revenue?.total?.toFixed(2) || '0.00'],
                                [''],
                                ['COST OF GOODS SOLD'],
                                ['Raw Materials', data.cogs?.rawMaterials?.toFixed(2) || '0.00'],
                                ['Gross Profit', data.cogs?.grossProfit?.toFixed(2) || '0.00'],
                                [`Gross Margin`, `${data.cogs?.grossMargin?.toFixed(1) || 0}%`],
                                [''],
                                ['OPERATING EXPENSES'],
                                ['Staff Salaries', data.opex?.salaries?.toFixed(2) || '0.00'],
                                ['Commissions', data.opex?.commissions?.toFixed(2) || '0.00'],
                                ['Rent', data.opex?.rent?.toFixed(2) || '0.00'],
                                ['Utilities', data.opex?.utilities?.toFixed(2) || '0.00'],
                                ['Marketing', data.opex?.marketing?.toFixed(2) || '0.00'],
                                ['Miscellaneous', data.opex?.miscellaneous?.toFixed(2) || '0.00'],
                                ['Total OPEX', data.opex?.total?.toFixed(2) || '0.00'],
                                [''],
                                ['EBITDA', data.ebitda?.toFixed(2) || '0.00'],
                            ];
                            const csv = rows.map(r => r.join(',')).join('\n');
                            const blob = new Blob([csv], { type: 'text/csv' });
                            const url = URL.createObjectURL(blob);
                            const a = document.createElement('a');
                            a.href = url;
                            a.download = `PnL-${monthName}-${year}.csv`;
                            a.click();
                            URL.revokeObjectURL(url);
                        }}
                        className="bg-gray-100 text-gray-700 p-2 rounded-lg hover:bg-gray-200"
                    >
                        <Download className="w-5 h-5" />
                    </button>
                </div>
            </div>

            {loading ? (
                <div className="h-64 flex items-center justify-center">
                    <RefreshCw className="w-8 h-8 text-turmeric animate-spin" />
                </div>
            ) : (
                <div className="bg-white rounded-xl shadow border border-gray-200 p-8">
                    {/* Revenue */}
                    <div className="mb-6">
                        <h3 className="text-lg font-bold text-gray-800 border-b pb-2 mb-3">1. Revenue Summary (Net of {taxConfig.taxLabel || 'Tax'})</h3>
                        <div className="space-y-2 text-sm">
                            <div className="flex justify-between">
                                <span className="text-gray-600">Dine-In & Takeaway</span>
                                <span className="font-medium">{formatMoney(data?.revenue?.dineIn || 0)}</span>
                            </div>
                            <div className="flex justify-between">
                                <span className="text-gray-600">Online Delivery Platforms</span>
                                <span className="font-medium">{formatMoney(data?.revenue?.online || 0)}</span>
                            </div>
                            <div className="flex justify-between pt-2 border-t font-semibold text-base py-1 bg-green-50 px-2 rounded mt-2">
                                <span className="text-green-800">Total Operational Revenue</span>
                                <span className="text-green-800">{formatMoney(data?.revenue?.total || 0)}</span>
                            </div>
                        </div>
                    </div>

                    {/* COGS & Gross Profit */}
                    <div className="mb-6">
                        <h3 className="text-lg font-bold text-gray-800 border-b pb-2 mb-3">2. Cost of Goods Sold (COGS)</h3>
                        <div className="space-y-2 text-sm">
                            <div className="flex justify-between">
                                <span className="text-gray-600">Raw Materials Consumed</span>
                                <span className="font-medium">{formatMoney(data?.cogs?.rawMaterials || 0)}</span>
                            </div>
                            <div className="flex justify-between pt-2 border-t font-semibold text-base py-1 bg-yellow-50 px-2 rounded mt-2">
                                <span className="text-yellow-800">Gross Profit</span>
                                <span className="text-yellow-800">{formatMoney(data?.cogs?.grossProfit || 0)}</span>
                            </div>
                            <div className="flex justify-between px-2 text-xs text-gray-500">
                                <span>Gross Margin</span>
                                <span>{data?.cogs?.grossMargin?.toFixed(1) || '0'}%</span>
                            </div>
                        </div>
                    </div>

                    {/* Operating Expenses */}
                    <div className="mb-6">
                        <h3 className="text-lg font-bold text-gray-800 border-b pb-2 mb-3">3. Operating Expenses (OPEX)</h3>
                        <div className="space-y-2 text-sm">
                            <div className="flex justify-between">
                                <span className="text-gray-600">Staff Salaries & Wages</span>
                                <span className="font-medium">{formatMoney(data?.opex?.salaries || 0)}</span>
                            </div>
                            <div className="flex justify-between">
                                <span className="text-gray-600">Delivery Partner Commissions</span>
                                <span className="font-medium">{formatMoney(data?.opex?.commissions || 0)}</span>
                            </div>
                            <div className="flex justify-between">
                                <span className="text-gray-600">Rent</span>
                                <span className="font-medium">{formatMoney(data?.opex?.rent || 0)}</span>
                            </div>
                            <div className="flex justify-between">
                                <span className="text-gray-600">Utilities (Electricity/Water)</span>
                                <span className="font-medium">{formatMoney(data?.opex?.utilities || 0)}</span>
                            </div>
                            <div className="flex justify-between">
                                <span className="text-gray-600">Marketing &amp; Messaging</span>
                                <span className="font-medium">{formatMoney(data?.opex?.marketing || 0)}</span>
                            </div>
                            <div className="flex justify-between">
                                <span className="text-gray-600">Miscellaneous</span>
                                <span className="font-medium">{formatMoney(data?.opex?.miscellaneous || 0)}</span>
                            </div>
                            <div className="flex justify-between pt-2 border-t font-semibold text-base py-1 bg-red-50 px-2 rounded mt-2">
                                <span className="text-red-800">Total Operating Expenses</span>
                                <span className="text-red-800">{formatMoney(data?.opex?.total || 0)}</span>
                            </div>
                        </div>
                    </div>

                    {/* EBITDA */}
                    <div className="pt-6 border-t-4 border-maroon">
                        <div className="flex justify-between font-bold text-xl py-2 px-3 bg-maroon text-white rounded">
                            <span>EBITDA (Net Operating Income)</span>
                            <span>{formatMoney(data?.ebitda || 0)}</span>
                        </div>
                        <p className="text-xs text-gray-400 mt-2 text-right">Earnings Before Interest, Taxes, Depreciation, and Amortization.</p>
                    </div>
                </div>
            )}
        </div>
    );
}
