import { Request, Response } from 'express';
import mongoose from 'mongoose';
import { AuthRequest } from '../middleware/auth.middleware';
import { Invoice } from '../models/Invoice';
import { ExpenseModel } from '../models/Expense';
import { PurchaseLog } from '../models/PurchaseLog';
import { WastageLog } from '../models/WastageLog';
import { getBaseQuery } from '../utils/queryHelpers';
import { getISTMonthRange } from '../utils/istDate';
import { getZonedDateParts, getZonedMonthRange } from '../utils/timezoneDate';
import { resolveOutletContext } from '../utils/outletContext';

// Helper: build a proper end-of-month date that includes the entire last day
const endOfMonthDate = (y: number, m: number) => new Date(y, m + 1, 0, 23, 59, 59, 999);

function getEffectiveBranchId(req: AuthRequest): string | null {
    const qBranch = (req.query.branchId as string) || (req.query._b as string);
    if (req.user?.branchId) return req.user.branchId;
    if (qBranch && qBranch !== 'all' && mongoose.Types.ObjectId.isValid(qBranch)) return qBranch;
    return null;
}

function buildOutletMeta(outletCtx: Awaited<ReturnType<typeof resolveOutletContext>>) {
    return {
        countryCode: outletCtx.countryCode,
        currencyCode: outletCtx.currencyCode,
        currencySymbol: outletCtx.currencySymbol,
        locale: outletCtx.locale,
        decimals: outletCtx.decimals,
        timezone: outletCtx.timezone,
        taxConfig: outletCtx.taxConfig,
    };
}

function toAggMatch(query: any): Record<string, any> {
    const match: Record<string, any> = { ...query };
    if (typeof match.restaurantId === 'string') {
        match.restaurantId = new mongoose.Types.ObjectId(match.restaurantId);
    }
    if (typeof match.branchId === 'string') {
        match.branchId = new mongoose.Types.ObjectId(match.branchId);
    } else if (match.branchId?.$in && Array.isArray(match.branchId.$in)) {
        match.branchId = {
            $in: match.branchId.$in.map((id: any) =>
                typeof id === 'string' ? new mongoose.Types.ObjectId(id) : id
            ),
        };
    }
    return match;
}

export const getDashboardMetrics = async (req: AuthRequest, res: Response) => {
    try {
        const query = toAggMatch(getBaseQuery(req));
        if (!req.user?.restaurantId) {
            return res.status(400).json({ error: 'Restaurant context missing.' });
        }
        const outletCtx = await resolveOutletContext(req.user.restaurantId, getEffectiveBranchId(req));

        const now = new Date();
        const nowParts = getZonedDateParts(now, outletCtx.timezone);
        const curYm = `${nowParts.year}-${String(nowParts.month).padStart(2, '0')}`;
        const prevM = nowParts.month === 1 ? 12 : nowParts.month - 1;
        const prevY = nowParts.month === 1 ? nowParts.year - 1 : nowParts.year;
        const prevYm = `${prevY}-${String(prevM).padStart(2, '0')}`;

        const { start: startOfMonth, end: endOfMonth } = getZonedMonthRange(curYm, outletCtx.timezone);
        const { start: lastMonthStart, end: lastMonthEnd } = getZonedMonthRange(prevYm, outletCtx.timezone);

        // This month's revenue & tax
        const thisMonthQuery = { ...query, createdAt: { $gte: startOfMonth, $lte: endOfMonth } };
        const invoicesAgg = await Invoice.aggregate([
            { $match: thisMonthQuery },
            {
                $group: {
                    _id: null,
                    totalRevenue: { $sum: '$grandTotalINR' },
                    totalGst: { $sum: '$totalGSTINR' }
                }
            }
        ]);

        const totalRevenueThisMonth = invoicesAgg[0]?.totalRevenue || 0;
        const totalGstLiability = invoicesAgg[0]?.totalGst || 0;

        // Last month's revenue for comparison
        const lastMonthQuery = { ...query, createdAt: { $gte: lastMonthStart, $lte: lastMonthEnd } };
        const lastMonthAgg = await Invoice.aggregate([
            { $match: lastMonthQuery },
            { $group: { _id: null, totalRevenue: { $sum: '$grandTotalINR' } } }
        ]);
        const lastMonthRevenue = lastMonthAgg[0]?.totalRevenue || 0;
        const vsLastMonth = lastMonthRevenue > 0
            ? +((totalRevenueThisMonth - lastMonthRevenue) / lastMonthRevenue * 100).toFixed(1)
            : 0;

        // Pending Items (unreconciled expenses without receipts)
        const pendingItems = 0;

        // Next Deadline Calculation
        const nextMonth = new Date(nowParts.year, nowParts.month, 1);
        const gstr1Deadline = new Date(nextMonth.getFullYear(), nextMonth.getMonth(), 11);
        const gstr3bDeadline = new Date(nextMonth.getFullYear(), nextMonth.getMonth(), 20);

        const daysToGstr1 = Math.floor((gstr1Deadline.getTime() - now.getTime()) / (1000 * 3600 * 24));
        const daysToGstr3b = Math.floor((gstr3bDeadline.getTime() - now.getTime()) / (1000 * 3600 * 24));

        return res.json({
            outletMeta: buildOutletMeta(outletCtx),
            metrics: {
                totalRevenueThisMonth,
                totalGstLiability,
                pendingItems,
                vsLastMonth
            },
            deadlines: {
                gstr1: { date: gstr1Deadline, daysLeft: daysToGstr1 },
                gstr3b: { date: gstr3bDeadline, daysLeft: daysToGstr3b }
            }
        });
    } catch (error) {
        console.error('getDashboardMetrics Error:', error);
        return res.status(500).json({ error: 'Failed to fetch dashboard metrics.' });
    }
};

export const getGSTR1 = async (req: AuthRequest, res: Response) => {
    try {
        const { month, year } = req.query; // e.g. month=4, year=2026
        const query: any = getBaseQuery(req);
        if (!req.user?.restaurantId) {
            return res.status(400).json({ error: 'Restaurant context missing.' });
        }
        const outletCtx = await resolveOutletContext(req.user.restaurantId, getEffectiveBranchId(req));

        const nowParts = getZonedDateParts(new Date(), outletCtx.timezone);
        const m = month !== undefined ? parseInt(String(month), 10) : nowParts.month;
        const y = year !== undefined ? parseInt(String(year), 10) : nowParts.year;
        if (!Number.isInteger(m) || m < 1 || m > 12 || !Number.isInteger(y) || y < 2000 || y > 2100) {
            return res.status(400).json({ error: 'Valid month (1-12) and year (2000-2100) are required.' });
        }
        const { start, end } = getZonedMonthRange(`${y}-${String(m).padStart(2, '0')}`, outletCtx.timezone);
        const matchStage = { ...toAggMatch(query), createdAt: { $gte: start, $lte: end } };

        const [invoices, facetArr] = await Promise.all([
            Invoice.find(matchStage)
                .select('invoiceNumber gstBreakup taxBreakup createdAt')
                .sort({ createdAt: 1 })
                .lean(),
            Invoice.aggregate([
                { $match: matchStage },
                {
                    $facet: {
                        hsn: [
                            { $unwind: '$lineItems' },
                            {
                                $group: {
                                    _id: { $ifNull: ['$lineItems.hsnCode', '9963'] },
                                    qty: { $sum: '$lineItems.quantity' },
                                    taxable: { $sum: '$lineItems.lineTotal' },
                                },
                            },
                        ],
                    },
                },
            ]),
        ]);
        const facet = facetArr?.[0];

        let totalTaxable = 0;
        let totalCgst = 0;
        let totalSgst = 0;
        let totalTax = 0;

        const slabSummary: Record<string, { taxable: number; cgst: number; sgst: number }> = {
            '5': { taxable: 0, cgst: 0, sgst: 0 },
            '12': { taxable: 0, cgst: 0, sgst: 0 },
            '18': { taxable: 0, cgst: 0, sgst: 0 },
        };

        const rateMap = new Map<number, {
            rate: number;
            taxableAmount: number;
            totalTax: number;
            components: Record<string, { id: string; name: string; amount: number }>;
        }>();
        const componentTotals: Record<string, { id: string; name: string; amount: number }> = {};

        for (const inv of invoices as any[]) {
            if (Array.isArray(inv.taxBreakup) && inv.taxBreakup.length > 0) {
                for (const tb of inv.taxBreakup) {
                    const r = Number(tb.rate || 0);
                    if (!rateMap.has(r)) {
                        rateMap.set(r, { rate: r, taxableAmount: 0, totalTax: 0, components: {} });
                    }
                    const bucket = rateMap.get(r)!;
                    bucket.taxableAmount += Number(tb.taxableAmount || 0);
                    bucket.totalTax += Number(tb.totalTax || 0);
                    totalTaxable += Number(tb.taxableAmount || 0);
                    totalTax += Number(tb.totalTax || 0);

                    const comps = Array.isArray(tb.components) ? tb.components : [];
                    for (const c of comps) {
                        const cid = String(c.id || c.name || 'tax').toLowerCase();
                        const cname = String(c.name || cid);
                        const camt = Number(c.amount || 0);
                        if (!bucket.components[cid]) bucket.components[cid] = { id: cid, name: cname, amount: 0 };
                        bucket.components[cid].amount += camt;
                        if (!componentTotals[cid]) componentTotals[cid] = { id: cid, name: cname, amount: 0 };
                        componentTotals[cid].amount += camt;
                    }
                }
            }
            for (const g of inv.gstBreakup || []) {
                const key = String(g.slab);
                if (slabSummary[key]) {
                    slabSummary[key].taxable = +(slabSummary[key].taxable + (g.taxableAmount || 0)).toFixed(2);
                    slabSummary[key].cgst = +(slabSummary[key].cgst + (g.cgst || 0)).toFixed(2);
                    slabSummary[key].sgst = +(slabSummary[key].sgst + (g.sgst || 0)).toFixed(2);
                }
                totalCgst += g.cgst || 0;
                totalSgst += g.sgst || 0;

                if (!Array.isArray(inv.taxBreakup) || inv.taxBreakup.length === 0) {
                    const r = Number(g.slab || 0);
                    if (!rateMap.has(r)) {
                        rateMap.set(r, { rate: r, taxableAmount: 0, totalTax: 0, components: {} });
                    }
                    const bucket = rateMap.get(r)!;
                    const gstTax = (g.cgst || 0) + (g.sgst || 0);
                    bucket.taxableAmount += g.taxableAmount || 0;
                    bucket.totalTax += gstTax;
                    totalTaxable += g.taxableAmount || 0;
                    totalTax += gstTax;
                    for (const [cid, cname, camt] of [['cgst', 'CGST', g.cgst || 0], ['sgst', 'SGST', g.sgst || 0]] as const) {
                        if (!bucket.components[cid]) bucket.components[cid] = { id: cid, name: cname, amount: 0 };
                        bucket.components[cid].amount += camt;
                        if (!componentTotals[cid]) componentTotals[cid] = { id: cid, name: cname, amount: 0 };
                        componentTotals[cid].amount += camt;
                    }
                }
            }
        }

        const taxByRate = Array.from(rateMap.values())
            .sort((a, b) => a.rate - b.rate)
            .map((r) => ({
                rate: r.rate,
                taxableAmount: +r.taxableAmount.toFixed(outletCtx.decimals),
                totalTax: +r.totalTax.toFixed(outletCtx.decimals),
                components: Object.values(r.components).map((c) => ({
                    ...c,
                    amount: +c.amount.toFixed(outletCtx.decimals),
                })),
            }));

        const hsnSummary: Record<string, { qty: number; taxable: number }> = {};
        for (const h of facet?.hsn || []) {
            hsnSummary[h._id || '9963'] = { qty: h.qty, taxable: +h.taxable.toFixed(outletCtx.decimals) };
        }

        const docSummary = {
            fromCount: invoices[0]?.invoiceNumber || '-',
            toCount: invoices[invoices.length - 1]?.invoiceNumber || '-',
            totalCount: invoices.length,
            cancelledCount: 0,
        };

        return res.json({
            outletMeta: buildOutletMeta(outletCtx),
            b2c: slabSummary,
            taxByRate,
            componentTotals: Object.values(componentTotals).map((c) => ({
                ...c,
                amount: +c.amount.toFixed(outletCtx.decimals),
            })),
            hsn: hsnSummary,
            docs: docSummary,
            totals: {
                totalTaxable: +totalTaxable.toFixed(outletCtx.decimals),
                totalCgst: +totalCgst.toFixed(outletCtx.decimals),
                totalSgst: +totalSgst.toFixed(outletCtx.decimals),
                totalTax: +totalTax.toFixed(outletCtx.decimals),
            },
        });
    } catch (error) {
        console.error('GSTR1 Error:', error);
        return res.status(500).json({ error: 'Failed to generate GSTR-1.' });
    }
};

export const getGSTR3B = async (req: AuthRequest, res: Response) => {
    try {
        const { month, year } = req.query;
        const baseMatch = toAggMatch(getBaseQuery(req));
        if (!req.user?.restaurantId) {
            return res.status(400).json({ error: 'Restaurant context missing.' });
        }
        const outletCtx = await resolveOutletContext(req.user.restaurantId, getEffectiveBranchId(req));

        const nowParts = getZonedDateParts(new Date(), outletCtx.timezone);
        const m = month !== undefined ? parseInt(String(month), 10) : nowParts.month;
        const y = year !== undefined ? parseInt(String(year), 10) : nowParts.year;
        if (!Number.isInteger(m) || m < 1 || m > 12 || !Number.isInteger(y) || y < 2000 || y > 2100) {
            return res.status(400).json({ error: 'Valid month (1-12) and year (2000-2100) are required.' });
        }
        const { start, end } = getZonedMonthRange(`${y}-${String(m).padStart(2, '0')}`, outletCtx.timezone);
        const dateRange = { $gte: start, $lte: end };

        const query: any = { ...baseMatch, createdAt: dateRange };
        const expenseQuery: any = { ...baseMatch, isGstEligible: true, date: dateRange };

        // 1. Output Tax from Invoices
        const invoicesAgg = await Invoice.aggregate([
            { $match: query },
            {
                $group: {
                    _id: null,
                    totalOutputTax: { $sum: '$totalGSTINR' }
                }
            }
        ]);
        const outputTax = invoicesAgg[0]?.totalOutputTax || 0;

        // 2. Input Tax Credit (ITC) from Expenses logged w/ tax eligible
        const expensesAgg = await ExpenseModel.aggregate([
            { $match: expenseQuery },
            {
                $group: {
                    _id: null,
                    totalExpense: { $sum: '$amount' },
                    totalCgst: { $sum: { $ifNull: ['$cgstAmount', 0] } },
                    totalSgst: { $sum: { $ifNull: ['$sgstAmount', 0] } },
                }
            }
        ]);

        const storedITC = (expensesAgg[0]?.totalCgst || 0) + (expensesAgg[0]?.totalSgst || 0);
        const fallbackRate = outletCtx.taxConfig.defaultRate > 0 ? outletCtx.taxConfig.defaultRate : 18;
        const totalITC = storedITC > 0
            ? storedITC
            : (expensesAgg[0]?.totalExpense || 0) * (fallbackRate / (100 + fallbackRate));

        return res.json({
            outletMeta: buildOutletMeta(outletCtx),
            table3_1: {
                outwardTaxable: outputTax,
            },
            table4_ITC: {
                eligibleITC: +totalITC.toFixed(outletCtx.decimals),
                isApproximated: storedITC === 0,
            },
            netLiability: +(outputTax - totalITC).toFixed(outletCtx.decimals)
        });

    } catch (error) {
        console.error('GSTR3B Error:', error);
        return res.status(500).json({ error: 'Failed to generate GSTR-3B.' });
    }
};

export const getProfitAndLoss = async (req: AuthRequest, res: Response) => {
    try {
        const { month, year } = req.query;

        const query: any = getBaseQuery(req);
        if (!req.user?.restaurantId) {
            return res.status(400).json({ error: 'Restaurant context missing.' });
        }
        const outletCtx = await resolveOutletContext(req.user.restaurantId, getEffectiveBranchId(req));

        const nowParts = getZonedDateParts(new Date(), outletCtx.timezone);
        const m = month !== undefined ? parseInt(String(month), 10) : nowParts.month;
        const y = year !== undefined ? parseInt(String(year), 10) : nowParts.year;
        if (!Number.isInteger(m) || m < 1 || m > 12 || !Number.isInteger(y) || y < 2000 || y > 2100) {
            return res.status(400).json({ error: 'Valid month (1-12) and year (2000-2100) are required.' });
        }
        const { start, end } = getZonedMonthRange(`${y}-${String(m).padStart(2, '0')}`, outletCtx.timezone);
        const dateRange = { $gte: start, $lte: end };
        const baseMatch = toAggMatch(query);

        // Revenue (Dine-In vs Delivery/Online) via MongoDB aggregation
        const [revAgg, purchaseAgg, wastageAgg, expenseAgg] = await Promise.all([
            Invoice.aggregate([
                { $match: { ...baseMatch, createdAt: dateRange } },
                {
                    $group: {
                        _id: {
                            $cond: [{ $in: ['$orderType', ['DINE_IN', 'TAKEAWAY']] }, 'dineIn', 'online'],
                        },
                        total: { $sum: '$subtotalINR' },
                    },
                },
            ]),
            PurchaseLog.aggregate([
                { $match: { ...baseMatch, createdAt: dateRange } },
                { $group: { _id: null, totalPurchases: { $sum: '$totalCost' } } },
            ]),
            WastageLog.aggregate([
                { $match: { ...baseMatch, createdAt: dateRange } },
                { $group: { _id: null, totalWastage: { $sum: '$estimatedCost' } } },
            ]),
            ExpenseModel.aggregate([
                { $match: { ...baseMatch, date: dateRange } },
                { $group: { _id: { $toUpper: '$category' }, total: { $sum: '$amount' } } },
            ]),
        ]);

        let dineInRev = 0;
        let onlineRev = 0;
        for (const r of revAgg) {
            if (r._id === 'dineIn') dineInRev = r.total;
            else onlineRev = r.total;
        }
        const totalRevenue = dineInRev + onlineRev;

        const totalPurchases = purchaseAgg[0]?.totalPurchases || 0;
        const totalWastage = wastageAgg[0]?.totalWastage || 0;
        const cogs = totalPurchases > 0 ? (totalPurchases + totalWastage) : (totalRevenue * 0.3);
        const cogsIsEstimated = totalPurchases === 0;

        const grossProfit = totalRevenue - cogs;
        const grossMargin = totalRevenue > 0 ? (grossProfit / totalRevenue) * 100 : 0;

        const opex = {
            salaries: 0,
            commissions: 0,
            rent: 0,
            utilities: 0,
            marketing: 0,
            miscellaneous: 0
        };

        let totalOpex = 0;
        for (const ex of expenseAgg) {
            totalOpex += ex.total;
            switch (ex._id) {
                case 'STAFF SALARIES': opex.salaries += ex.total; break;
                case 'ZOMATO/SWIGGY COMMISSION': opex.commissions += ex.total; break;
                case 'RENT': opex.rent += ex.total; break;
                case 'UTILITIES': opex.utilities += ex.total; break;
                case 'MARKETING': opex.marketing += ex.total; break;
                default: opex.miscellaneous += ex.total; break;
            }
        }

        // Add typical commissions for online orders if not manually input:
        if (opex.commissions === 0 && onlineRev > 0) {
            opex.commissions = onlineRev * 0.22; // 22% comm estimate
            totalOpex += opex.commissions;
        }

        const ebitda = grossProfit - totalOpex;

        return res.json({
            outletMeta: buildOutletMeta(outletCtx),
            revenue: { dineIn: dineInRev, online: onlineRev, total: totalRevenue },
            cogs: { rawMaterials: cogs, grossProfit, grossMargin, isEstimated: cogsIsEstimated },
            opex: { ...opex, total: totalOpex },
            ebitda
        });

    } catch (error) {
        console.error('P&L Error:', error);
        return res.status(500).json({ error: 'Failed to generate Profit & Loss Statement.' });
    }
};

export const getInvoiceRegister = async (req: AuthRequest, res: Response) => {
    try {
        const { branchId, startDate, endDate, page = '1', limit = '50' } = req.query;
        const query: any = getBaseQuery(req);

        if (startDate && endDate) {
            const sDate = new Date(startDate as string);
            const eDate = new Date(endDate as string);
            if (isNaN(sDate.getTime()) || isNaN(eDate.getTime())) {
                return res.status(400).json({ error: 'Invalid startDate or endDate.' });
            }
            query.createdAt = { $gte: sDate, $lte: eDate };
        } else {
            // Default to current month
            const now = new Date();
            query.createdAt = {
                $gte: new Date(now.getFullYear(), now.getMonth(), 1),
                $lte: endOfMonthDate(now.getFullYear(), now.getMonth())
            };
        }

        // Pagination
        const pageNum = Math.max(1, parseInt(page as string) || 1);
        const limitNum = Math.min(200, Math.max(1, parseInt(limit as string) || 50));
        const skip = (pageNum - 1) * limitNum;

        const [invoices, total] = await Promise.all([
            Invoice.find(query).sort({ createdAt: -1 }).skip(skip).limit(limitNum).lean(),
            Invoice.countDocuments(query),
        ]);

        return res.json({
            invoices,
            pagination: {
                page: pageNum,
                limit: limitNum,
                total,
                totalPages: Math.ceil(total / limitNum),
            },
        });
    } catch (error) {
        console.error('Invoice Register Error:', error);
        return res.status(500).json({ error: 'Failed to fetch Invoice Register.' });
    }
};
