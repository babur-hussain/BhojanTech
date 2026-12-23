import { Response } from 'express';
import mongoose from 'mongoose';
import ExcelJS from 'exceljs';
import { AuthRequest } from '../middleware/auth.middleware';
import { Invoice } from '../models/Invoice';
import { Order } from '../models/Order';
import { Table } from '../models/Table';
import { Attendance } from '../models/Attendance';
import { WastageLog } from '../models/WastageLog';
import { PurchaseLog } from '../models/PurchaseLog';
import { redis } from '../config/redis';
import { getBaseQuery } from '../utils/queryHelpers';
import {
  formatZonedDate,
  getZonedDateISO,
  getZonedDateParts,
  getZonedDayRange,
  getZonedMonthISO,
  getZonedMonthRange,
  shiftZonedMonthISO,
} from '../utils/timezoneDate';
import { resolveOutletContext } from '../utils/outletContext';
import { sanitizeSpreadsheetCell } from '../utils/security';

// ─── Helpers ──────────────────────────────────────────────────────────────────

/**
 * Invalidates all cached analytics entries for a restaurant (liveDashboard,
 * revenueTrend, hourlyVolume, revenueByCategory, monthlyComparison, etc.).
 * Non-fatal if Redis is unavailable.
 */
export const clearAnalyticsCache = async (restaurantId?: string | mongoose.Types.ObjectId | null) => {
  if (!restaurantId) return;
  if (redis.status !== 'ready') return;
  const ridStr = restaurantId.toString();
  // Fire-and-forget non-blocking SCAN + UNLINK so hot write paths (orders, billing) never stall
  void (async () => {
    try {
      const stream = redis.scanStream({ match: `analytics:*:${ridStr}:*`, count: 500 });
      const keys: string[] = [];
      for await (const batch of stream) {
        if (Array.isArray(batch) && batch.length > 0) {
          keys.push(...batch);
        }
      }
      if (keys.length > 0) {
        await redis.unlink(...keys);
      }
    } catch (err) {
      console.warn('[Analytics] Cache invalidation skipped:', (err as Error)?.message || err);
    }
  })();
};

function dayRange(dateStr: string, timeZone = 'Asia/Kolkata') {
  return getZonedDayRange(dateStr, timeZone);
}

function monthRange(ym: string, timeZone = 'Asia/Kolkata') { // YYYY-MM
  return getZonedMonthRange(ym, timeZone);
}

function scopedBranchIdFromQuery(bId: string): string | null {
  return bId === 'all' || bId.includes(',') ? null : bId;
}

function getBranchCacheKey(req: AuthRequest, baseQuery: any): string {
  const b = baseQuery.branchId;
  if (!b) return 'all';
  if (typeof b === 'string' || b instanceof mongoose.Types.ObjectId) return b.toString();
  if (b.$in && Array.isArray(b.$in)) return b.$in.map((x: any) => x.toString()).sort().join(',');
  return 'scoped';
}

function toAggregateMatch(baseQuery: any): Record<string, any> {
  const match: Record<string, any> = { ...baseQuery };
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

// ─── Live Activity (Deep Real-Time Monitor) ───────────────────────────────────

export const liveActivity = async (req: AuthRequest, res: Response) => {
  try {
    const rid = new mongoose.Types.ObjectId(req.user!.restaurantId);
    const now = new Date();
    const query = getBaseQuery(req);
    const bId = getBranchCacheKey(req, query);
    const outletCtx = await resolveOutletContext(rid.toString(), scopedBranchIdFromQuery(bId));
    const tz = outletCtx.timezone;
    const { start: todayStart, end: todayEnd } = dayRange(getZonedDateISO(now, tz), tz);

    const [tables, openOrders, todayInvoices, recentInvoices] = await Promise.all([
      Table.find(query).populate('currentOrderId').lean(),
      Order.find({ ...query, status: { $in: ['OPEN', 'BILLED'] } })
        .select('_id tableNumber status totalAmountINR waiterName createdAt currentOrderId items')
        .sort({ createdAt: -1 })
        .lean(),
      Invoice.find({ ...query, createdAt: { $gte: todayStart, $lte: todayEnd } })
        .select('grandTotalINR paymentMode createdAt')
        .lean(),
      Invoice.find(query)
        .select('invoiceNumber tableNumber waiterName grandTotalINR paymentMode createdAt')
        .sort({ createdAt: -1 })
        .limit(15)
        .lean(),
    ]);

    // Table enrichment
    const enrichedTables = tables.map(t => {
      const order = openOrders.find(o => o._id.toString() === (t.currentOrderId as any)?._id?.toString() || o._id.toString() === t.currentOrderId?.toString());
      const seatedMins = t.seatedAt ? Math.floor((now.getTime() - new Date(t.seatedAt).getTime()) / 60000) : null;
      return {
        ...t,
        seatedMins,
        currentOrder: order || null,
      };
    });

    // Hourly revenue for today (last 12 active hours)
    const hourMap: Record<number, { orders: number; revenue: number }> = {};
    todayInvoices.forEach(inv => {
      const h = getZonedDateParts(new Date(inv.createdAt as Date), tz).hours;
      if (!hourMap[h]) hourMap[h] = { orders: 0, revenue: 0 };
      hourMap[h].orders++;
      hourMap[h].revenue += inv.grandTotalINR;
    });
    const currentHour = getZonedDateParts(now, tz).hours;
    const hourlyData = Array.from({ length: currentHour + 1 }, (_, h) => ({
      hour: h,
      label: `${h % 12 || 12}${h >= 12 ? 'PM' : 'AM'}`,
      orders: hourMap[h]?.orders || 0,
      revenue: hourMap[h]?.revenue || 0,
    })).filter(h => h.hour >= 6);

    // Payment mode split today
    const modeMap: Record<string, { count: number; amount: number }> = {};
    todayInvoices.forEach(inv => {
      const m = inv.paymentMode || 'CASH';
      if (!modeMap[m]) modeMap[m] = { count: 0, amount: 0 };
      modeMap[m].count++;
      modeMap[m].amount += inv.grandTotalINR;
    });

    // Active order aging buckets
    const agingBuckets = { fresh: 0, moderate: 0, long: 0, critical: 0 };
    openOrders.forEach(o => {
      const mins = Math.floor((now.getTime() - new Date((o as any).createdAt as Date).getTime()) / 60000);
      if (mins < 20) agingBuckets.fresh++;
      else if (mins < 35) agingBuckets.moderate++;
      else if (mins < 50) agingBuckets.long++;
      else agingBuckets.critical++;
    });

    // Avg dine time (from billed orders today)
    const billedToday = openOrders.filter(o => o.status === 'BILLED');

    const payload = {
      sessionStart: todayStart,
      now,
      tables: enrichedTables,
      openOrdersCount: openOrders.filter(o => o.status === 'OPEN').length,
      billedOrdersCount: openOrders.filter(o => o.status === 'BILLED').length,
      totalActiveOrders: openOrders.length,
      occupiedTables: tables.filter(t => t.status === 'OCCUPIED').length,
      availableTables: tables.filter(t => t.status === 'AVAILABLE').length,
      reservedTables: tables.filter(t => t.status === 'RESERVED').length,
      totalTables: tables.length,
      todayRevenue: todayInvoices.reduce((s, i) => s + i.grandTotalINR, 0),
      todayOrders: todayInvoices.length,
      todayAvgBill: todayInvoices.length > 0 ? +(todayInvoices.reduce((s, i) => s + i.grandTotalINR, 0) / todayInvoices.length).toFixed(2) : 0,
      liveTabValue: openOrders.reduce((s, o) => s + o.totalAmountINR, 0),
      hourlyData,
      paymentModeSplit: Object.entries(modeMap).map(([mode, v]) => ({ mode, ...v })),
      agingBuckets,
      recentInvoices: recentInvoices.map(i => ({
        invoiceNumber: i.invoiceNumber,
        tableNumber: i.tableNumber,
        waiterName: i.waiterName,
        grandTotal: i.grandTotalINR,
        paymentMode: i.paymentMode,
        createdAt: i.createdAt,
      })),
    };

    return res.json(payload);
  } catch (e) {
    console.error(e);
    return res.status(500).json({ error: 'Server error' });
  }
};

// ─── Live Dashboard KPIs ──────────────────────────────────────────────────────

export const liveDashboard = async (req: AuthRequest, res: Response) => {
  try {
    const rid = new mongoose.Types.ObjectId(req.user!.restaurantId);
    const query = getBaseQuery(req);
    const bId = getBranchCacheKey(req, query);
    const cacheKey = `analytics:liveDashboard:${rid.toString()}:${bId}`;
    try {
      const cached = await redis.get(cacheKey);
      if (cached) return res.json(JSON.parse(cached));
    } catch { /* Redis unavailable — fall through to DB */ }

    const outletCtx = await resolveOutletContext(rid.toString(), scopedBranchIdFromQuery(bId));
    const tz = outletCtx.timezone;
    const todayStr = getZonedDateISO(new Date(), tz);
    const { start: todayStart, end: todayEnd } = dayRange(todayStr, tz);

    const ydayStr = getZonedDateISO(new Date(Date.now() - 24 * 60 * 60 * 1000), tz);
    const lwStr = getZonedDateISO(new Date(Date.now() - 7 * 24 * 60 * 60 * 1000), tz);
    const { start: ydayStart, end: ydayEnd } = dayRange(ydayStr, tz);
    const { start: lwStart, end: lwEnd } = dayRange(lwStr, tz);

    const matchBase = toAggregateMatch(query);

    const [invoiceFacets, tables, activeOrders, recentOrders] = await Promise.all([
      Invoice.aggregate([
        { $match: { ...matchBase, createdAt: { $gte: lwStart, $lte: todayEnd } } },
        {
          $facet: {
            today: [
              { $match: { createdAt: { $gte: todayStart, $lte: todayEnd } } },
              { $group: { _id: null, revenue: { $sum: '$grandTotalINR' }, count: { $sum: 1 } } },
            ],
            yday: [
              { $match: { createdAt: { $gte: ydayStart, $lte: ydayEnd } } },
              { $group: { _id: null, revenue: { $sum: '$grandTotalINR' } } },
            ],
            lw: [
              { $match: { createdAt: { $gte: lwStart, $lte: lwEnd } } },
              { $group: { _id: null, revenue: { $sum: '$grandTotalINR' } } },
            ],
          },
        },
      ]),
      Table.find(query).select('status').lean(),
      Order.countDocuments({ ...query, status: 'OPEN' }),
      Invoice.find(query)
        .sort('-createdAt')
        .limit(10)
        .select('invoiceNumber tableNumber waiterName grandTotalINR paymentMode createdAt branchId')
        .populate('branchId', 'name')
        .lean(),
    ]);

    const facetRow = invoiceFacets[0] || {};
    const todayRevenue = +(facetRow.today?.[0]?.revenue || 0).toFixed(2);
    const todayOrders = facetRow.today?.[0]?.count || 0;
    const ydayRevenue = facetRow.yday?.[0]?.revenue || 0;
    const lwRevenue = facetRow.lw?.[0]?.revenue || 0;

    const occupiedTables = tables.filter(t => t.status === 'OCCUPIED').length;
    const occupancyRate = tables.length > 0 ? Math.round((occupiedTables / tables.length) * 100) : 0;

    const payload = {
      todayRevenue,
      todayOrders,
      avgOrderValue: todayOrders > 0 ? +(todayRevenue / todayOrders).toFixed(2) : 0,
      vsYesterday: ydayRevenue > 0 ? +((todayRevenue - ydayRevenue) / ydayRevenue * 100).toFixed(1) : 0,
      vsLastWeek: lwRevenue > 0 ? +((todayRevenue - lwRevenue) / lwRevenue * 100).toFixed(1) : 0,
      occupancyRate,
      occupiedTables,
      totalTables: tables.length,
      activeOrders,
      recentOrders: recentOrders.map(i => ({
        invoiceNumber: i.invoiceNumber,
        tableNumber: i.tableNumber,
        waiterName: i.waiterName,
        grandTotal: i.grandTotalINR,
        paymentMode: i.paymentMode,
        createdAt: i.createdAt,
        branchName: (i.branchId as any)?.name || 'Main Branch',
      })),
    };

    try { await redis.set(cacheKey, JSON.stringify(payload), 'EX', 300); } catch { /* ignore */ }
    return res.json(payload);
  } catch (e) { console.error(e); return res.status(500).json({ error: 'Server error' }); }
};

// ─── 7-day Revenue Trend ──────────────────────────────────────────────────────

export const revenueTrend = async (req: AuthRequest, res: Response) => {
  try {
    const rid = new mongoose.Types.ObjectId(req.user!.restaurantId);
    const query = getBaseQuery(req);
    const bId = getBranchCacheKey(req, query);
    const cacheKey = `analytics:revenueTrend:${rid.toString()}:${bId}`;
    try {
      const cached = await redis.get(cacheKey);
      if (cached) return res.json(JSON.parse(cached));
    } catch { /* Redis unavailable — fall through to DB */ }

    const outletCtx = await resolveOutletContext(rid.toString(), scopedBranchIdFromQuery(bId));
    const tz = outletCtx.timezone;
    const days = Array.from({ length: 7 }, (_, i) =>
      getZonedDateISO(new Date(Date.now() - (6 - i) * 24 * 60 * 60 * 1000), tz)
    );
    const { start } = dayRange(days[0], tz);
    const { end } = dayRange(days[days.length - 1], tz);

    const agg = await Invoice.aggregate([
      { $match: { ...toAggregateMatch(query), createdAt: { $gte: start, $lte: end } } },
      {
        $group: {
          _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt', timezone: tz } },
          revenue: { $sum: '$grandTotalINR' },
          orders: { $sum: 1 },
        },
      },
    ]);
    const aggMap = new Map(agg.map((a: any) => [a._id, a]));
    const data = days.map((date) => {
      const row = aggMap.get(date);
      return { date, revenue: +(row?.revenue || 0).toFixed(2), orders: row?.orders || 0 };
    });

    try { await redis.set(cacheKey, JSON.stringify(data), 'EX', 300); } catch { /* ignore */ }
    return res.json(data);
  } catch { return res.status(500).json({ error: 'Server error' }); }
};

// ─── Hourly Order Volume ──────────────────────────────────────────────────────

export const hourlyVolume = async (req: AuthRequest, res: Response) => {
  try {
    const rid = new mongoose.Types.ObjectId(req.user!.restaurantId);
    const query = getBaseQuery(req);
    const bId = getBranchCacheKey(req, query);
    const cacheKey = `analytics:hourlyVolume:${rid.toString()}:${bId}`;
    try {
      const cached = await redis.get(cacheKey);
      if (cached) return res.json(JSON.parse(cached));
    } catch { /* Redis unavailable — fall through to DB */ }

    const outletCtx = await resolveOutletContext(rid.toString(), scopedBranchIdFromQuery(bId));
    const tz = outletCtx.timezone;
    const todayStr = getZonedDateISO(new Date(), tz);
    const { start, end } = dayRange(todayStr, tz);

    const agg = await Invoice.aggregate([
      { $match: { ...toAggregateMatch(query), createdAt: { $gte: start, $lte: end } } },
      {
        $group: {
          _id: { $hour: { date: '$createdAt', timezone: tz } },
          orders: { $sum: 1 },
          revenue: { $sum: '$grandTotalINR' },
        },
      },
    ]);
    const hourMap = Array.from({ length: 24 }, (_, h) => ({ hour: h, orders: 0, revenue: 0 }));
    for (const row of agg) {
      if (row._id >= 0 && row._id < 24) {
        hourMap[row._id].orders = row.orders;
        hourMap[row._id].revenue = +row.revenue.toFixed(2);
      }
    }

    const payload = hourMap.filter(h => h.hour >= 7 && h.hour <= 23);
    try { await redis.set(cacheKey, JSON.stringify(payload), 'EX', 300); } catch { /* ignore */ }
    return res.json(payload);
  } catch { return res.status(500).json({ error: 'Server error' }); }
};

// ─── Revenue by Category ──────────────────────────────────────────────────────

export const revenueByCategory = async (req: AuthRequest, res: Response) => {
  try {
    const rid = new mongoose.Types.ObjectId(req.user!.restaurantId);
    const query = getBaseQuery(req);
    const bId = getBranchCacheKey(req, query);
    const outletCtx = await resolveOutletContext(rid.toString(), scopedBranchIdFromQuery(bId));
    const tz = outletCtx.timezone;
    const dateStr = (req.query.date as string) || getZonedDateISO(new Date(), tz);
    const cacheKey = `analytics:revenueByCategory:${rid.toString()}:${bId}:${dateStr}`;
    try {
      const cached = await redis.get(cacheKey);
      if (cached) return res.json(JSON.parse(cached));
    } catch { /* Redis unavailable — fall through to DB */ }

    const { start, end } = dayRange(dateStr, tz);
    const matchQuery = { ...toAggregateMatch(query), createdAt: { $gte: start, $lte: end } };

    const result = await Invoice.aggregate([
      { $match: matchQuery },
      { $unwind: '$lineItems' },
      {
        $lookup: {
          from: 'menuitems',
          let: { itemName: '$lineItems.name', restId: '$restaurantId' },
          pipeline: [
            { $match: { $expr: { $and: [{ $eq: ['$restaurantId', '$$restId'] }, { $eq: ['$name', '$$itemName'] }] } } },
            { $limit: 1 },
            { $lookup: { from: 'menucategories', localField: 'categoryId', foreignField: '_id', as: 'cat' } },
            { $project: { categoryName: { $arrayElemAt: ['$cat.name', 0] } } },
          ],
          as: 'menuMeta',
        },
      },
      {
        $group: {
          _id: { $ifNull: [{ $arrayElemAt: ['$menuMeta.categoryName', 0] }, 'Retail / Other'] },
          total: { $sum: '$lineItems.lineTotal' },
        },
      },
      { $sort: { total: -1 } },
    ]);
    try { await redis.set(cacheKey, JSON.stringify(result), 'EX', 300); } catch { /* ignore */ }
    return res.json(result);
  } catch { return res.status(500).json({ error: 'Server error' }); }
};

// ─── GST Report (GSTR-1 ready) ────────────────────────────────────────────────

export const gstReport = async (req: AuthRequest, res: Response) => {
  try {
    const rid = new mongoose.Types.ObjectId(req.user!.restaurantId);
    const query = getBaseQuery(req);
    const bId = getBranchCacheKey(req, query);
    const outletCtx = await resolveOutletContext(rid.toString(), bId === 'all' || bId.includes(',') ? null : bId);
    const month = (req.query.month as string) || getZonedMonthISO(new Date(), outletCtx.timezone);
    const { start, end } = getZonedMonthRange(month, outletCtx.timezone);

    const invoices = await Invoice.find({ ...query, createdAt: { $gte: start, $lte: end } })
      .select('createdAt invoiceNumber tableNumber grandTotalINR totalGSTINR gstBreakup taxBreakup currencyCode taxLabel')
      .lean();

    // Aggregate by slab (legacy & modern)
    const slabMap: Record<number, { taxable: number; cgst: number; sgst: number; totalTax: number; count: number }> = {};
    invoices.forEach((inv: any) => {
      if (Array.isArray(inv.taxBreakup) && inv.taxBreakup.length > 0) {
        inv.taxBreakup.forEach((tb: any) => {
          const r = Number(tb.rate || 0);
          if (!slabMap[r]) slabMap[r] = { taxable: 0, cgst: 0, sgst: 0, totalTax: 0, count: 0 };
          const comps = Array.isArray(tb.components) ? tb.components : [];
          const cgst = comps.find((c: any) => String(c.id || '').toLowerCase() === 'cgst')?.amount ?? (tb.totalTax || 0) / 2;
          const sgst = comps.find((c: any) => String(c.id || '').toLowerCase() === 'sgst')?.amount ?? (tb.totalTax || 0) / 2;
          slabMap[r].taxable += tb.taxableAmount || 0;
          slabMap[r].cgst += cgst;
          slabMap[r].sgst += sgst;
          slabMap[r].totalTax += tb.totalTax || 0;
          slabMap[r].count += 1;
        });
      } else {
        (inv.gstBreakup || []).forEach((g: any) => {
          if (!slabMap[g.slab]) slabMap[g.slab] = { taxable: 0, cgst: 0, sgst: 0, totalTax: 0, count: 0 };
          slabMap[g.slab].taxable += g.taxableAmount;
          slabMap[g.slab].cgst += g.cgst;
          slabMap[g.slab].sgst += g.sgst;
          slabMap[g.slab].totalTax += (g.cgst || 0) + (g.sgst || 0);
          slabMap[g.slab].count += 1;
        });
      }
    });

    const totalGST = invoices.reduce((s, i) => s + i.totalGSTINR, 0);

    return res.json({
      month,
      outletMeta: {
        currencyCode: outletCtx.currencyCode,
        currencySymbol: outletCtx.currencySymbol,
        decimals: outletCtx.decimals,
        taxConfig: outletCtx.taxConfig,
      },
      totalInvoices: invoices.length,
      totalRevenue: +invoices.reduce((s, i) => s + i.grandTotalINR, 0).toFixed(outletCtx.decimals),
      totalGST: +totalGST.toFixed(outletCtx.decimals),
      totalCGST: +invoices.reduce((s, i) => s + (i.gstBreakup || []).reduce((ss, g) => ss + g.cgst, 0), 0).toFixed(outletCtx.decimals),
      totalSGST: +invoices.reduce((s, i) => s + (i.gstBreakup || []).reduce((ss, g) => ss + g.sgst, 0), 0).toFixed(outletCtx.decimals),
      slabBreakup: Object.entries(slabMap).map(([slab, v]) => ({ slab: +slab, ...v })),
      invoices: invoices.map(i => ({
        date: formatZonedDate(i.createdAt as Date, outletCtx.locale, outletCtx.timezone),
        invoiceNumber: i.invoiceNumber,
        tableNumber: i.tableNumber,
        grandTotal: i.grandTotalINR,
        taxableAmount: (i.gstBreakup || []).reduce((s, g) => s + g.taxableAmount, 0),
        cgst: (i.gstBreakup || []).reduce((s, g) => s + g.cgst, 0),
        sgst: (i.gstBreakup || []).reduce((s, g) => s + g.sgst, 0),
        totalGST: i.totalGSTINR,
        hsnCode: '9963',
      })),
    });
  } catch { return res.status(500).json({ error: 'Server error' }); }
};

// ─── Excel Tax / GST Export ──────────────────────────────────────────────────

export const exportGSTExcel = async (req: AuthRequest, res: Response) => {
  try {
    const rid = new mongoose.Types.ObjectId(req.user!.restaurantId);
    const query = getBaseQuery(req);
    const bId = getBranchCacheKey(req, query);
    const outletCtx = await resolveOutletContext(rid.toString(), bId === 'all' || bId.includes(',') ? null : bId);
    const month = (req.query.month as string) || getZonedMonthISO(new Date(), outletCtx.timezone);
    const { start, end } = getZonedMonthRange(month, outletCtx.timezone);

    const invoices = await Invoice.find({ ...query, createdAt: { $gte: start, $lte: end } })
      .select('createdAt invoiceNumber tableNumber grandTotalINR totalGSTINR gstBreakup taxBreakup lineItems.quantity')
      .lean();

    const wb = new ExcelJS.Workbook();
    wb.creator = 'Restaurant Management System';

    const cur = outletCtx.currencyCode;
    const taxLabel = outletCtx.taxConfig.taxLabel || 'Tax';
    const isIndiaGst = outletCtx.taxConfig.mode === 'INDIA_GST';
    const dec = outletCtx.decimals;

    // Sheet 1: Tax Summary
    const ws = wb.addWorksheet(isIndiaGst ? 'B2C GST Summary' : `${taxLabel} Summary`);
    ws.columns = isIndiaGst
      ? [
          { header: 'Invoice No.', key: 'inv', width: 22 },
          { header: 'Date', key: 'date', width: 14 },
          { header: 'Table', key: 'table', width: 8 },
          { header: 'HSN Code', key: 'hsn', width: 12 },
          { header: 'GST Rate %', key: 'rate', width: 12 },
          { header: `Taxable Value (${cur})`, key: 'taxable', width: 20 },
          { header: `CGST (${cur})`, key: 'cgst', width: 14 },
          { header: `SGST (${cur})`, key: 'sgst', width: 14 },
          { header: `Total GST (${cur})`, key: 'gst', width: 14 },
          { header: `Invoice Value (${cur})`, key: 'total', width: 18 },
        ]
      : [
          { header: 'Invoice No.', key: 'inv', width: 22 },
          { header: 'Date', key: 'date', width: 14 },
          { header: 'Table', key: 'table', width: 8 },
          { header: 'Tax Rate %', key: 'rate', width: 12 },
          { header: `Taxable Value (${cur})`, key: 'taxable', width: 20 },
          { header: `${taxLabel} Breakdown`, key: 'breakdown', width: 28 },
          { header: `Total ${taxLabel} (${cur})`, key: 'gst', width: 16 },
          { header: `Invoice Value (${cur})`, key: 'total', width: 18 },
        ];

    const hdrRow = ws.getRow(1);
    hdrRow.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    hdrRow.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF800000' } };

    let sumTaxable = 0;
    let sumCgst = 0;
    let sumSgst = 0;

    invoices.forEach((inv: any) => {
      const dateStr = new Date(inv.createdAt as Date).toLocaleDateString(outletCtx.locale, { timeZone: outletCtx.timezone });
      if (Array.isArray(inv.taxBreakup) && inv.taxBreakup.length > 0) {
        inv.taxBreakup.forEach((tb: any) => {
          const taxable = +(tb.taxableAmount || 0).toFixed(dec);
          const totalTax = +(tb.totalTax || 0).toFixed(dec);
          const comps = Array.isArray(tb.components) ? tb.components : [];
          const cgst = +(comps.find((c: any) => String(c.id || '').toLowerCase() === 'cgst')?.amount ?? totalTax / 2).toFixed(dec);
          const sgst = +(comps.find((c: any) => String(c.id || '').toLowerCase() === 'sgst')?.amount ?? totalTax / 2).toFixed(dec);
          sumTaxable += taxable;
          sumCgst += cgst;
          sumSgst += sgst;
          ws.addRow({
            inv: sanitizeSpreadsheetCell(inv.invoiceNumber),
            date: dateStr,
            table: sanitizeSpreadsheetCell(inv.tableNumber),
            hsn: '9963',
            rate: `${tb.rate}%`,
            taxable,
            cgst,
            sgst,
            breakdown: comps.map((c: any) => `${c.name}: ${Number(c.amount || 0).toFixed(dec)}`).join(' | ') || `${taxLabel}: ${totalTax.toFixed(dec)}`,
            gst: totalTax,
            total: +inv.grandTotalINR.toFixed(dec),
          });
        });
      } else {
        (inv.gstBreakup || []).forEach((g: any) => {
          sumTaxable += g.taxableAmount || 0;
          sumCgst += g.cgst || 0;
          sumSgst += g.sgst || 0;
          ws.addRow({
            inv: sanitizeSpreadsheetCell(inv.invoiceNumber),
            date: dateStr,
            table: sanitizeSpreadsheetCell(inv.tableNumber),
            hsn: '9963',
            rate: `${g.slab}%`,
            taxable: +g.taxableAmount.toFixed(dec),
            cgst: +g.cgst.toFixed(dec),
            sgst: +g.sgst.toFixed(dec),
            breakdown: `CGST: ${g.cgst.toFixed(dec)} | SGST: ${g.sgst.toFixed(dec)}`,
            gst: +(g.cgst + g.sgst).toFixed(dec),
            total: +inv.grandTotalINR.toFixed(dec),
          });
        });
      }
    });

    // Totals row
    const totRow = ws.addRow({
      inv: 'TOTAL',
      taxable: +sumTaxable.toFixed(dec),
      cgst: +sumCgst.toFixed(dec),
      sgst: +sumSgst.toFixed(dec),
      gst: +invoices.reduce((s, i) => s + i.totalGSTINR, 0).toFixed(dec),
      total: +invoices.reduce((s, i) => s + i.grandTotalINR, 0).toFixed(dec),
    });
    totRow.font = { bold: true };
    totRow.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFF0E0' } };

    // Sheet 2: Item / HSN Summary
    const ws2 = wb.addWorksheet(isIndiaGst ? 'HSN Summary' : 'Summary');
    ws2.columns = [
      { header: isIndiaGst ? 'HSN/SAC' : 'Category Code', key: 'hsn', width: 14 },
      { header: 'Description', key: 'desc', width: 30 },
      { header: 'UQC', key: 'uqc', width: 8 },
      { header: 'Total Qty', key: 'qty', width: 12 },
      { header: `Taxable Value (${cur})`, key: 'taxable', width: 20 },
      { header: isIndiaGst ? `CGST (${cur})` : `Total ${taxLabel} (${cur})`, key: 'cgst', width: 16 },
      ...(isIndiaGst ? [{ header: `SGST (${cur})`, key: 'sgst', width: 14 }] : []),
    ];
    ws2.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
    ws2.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF800000' } };
    ws2.addRow({
      hsn: '9963', desc: 'Restaurant Services', uqc: 'OTH',
      qty: invoices.reduce((s, i) => s + (i.lineItems || []).reduce((ss, l) => ss + l.quantity, 0), 0),
      taxable: +sumTaxable.toFixed(dec),
      cgst: isIndiaGst ? +sumCgst.toFixed(dec) : +invoices.reduce((s, i) => s + i.totalGSTINR, 0).toFixed(dec),
      sgst: +sumSgst.toFixed(dec),
    });

    const filePrefix = (isIndiaGst ? 'GSTR1' : taxLabel.replace(/[^A-Za-z0-9_-]/g, '') || 'TaxReturn');
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${filePrefix}-${month}.xlsx"`);
    await wb.xlsx.write(res);
    return res.end();
  } catch (e) { console.error(e); return res.status(500).json({ error: 'Server error' }); }
};

// ─── Sales Report ─────────────────────────────────────────────────────────────

export const salesReport = async (req: AuthRequest, res: Response) => {
  try {
    const rid = new mongoose.Types.ObjectId(req.user!.restaurantId);
    const query = getBaseQuery(req);
    const bId = getBranchCacheKey(req, query);
    const { from, to } = req.query as { from: string; to: string };
    const cacheKey = `analytics:salesReport:${rid.toString()}:${bId}:${from || 'all'}:${to || 'all'}`;
    try {
      const cached = await redis.get(cacheKey);
      if (cached) return res.json(JSON.parse(cached));
    } catch { /* ignore */ }

    const outletCtx = await resolveOutletContext(rid.toString(), scopedBranchIdFromQuery(bId));
    const tz = outletCtx.timezone;
    const defaultFrom = getZonedDateISO(new Date(Date.now() - 30 * 24 * 60 * 60 * 1000), tz);
    const start = from ? dayRange(from, tz).start : dayRange(defaultFrom, tz).start;
    const end = to ? dayRange(to, tz).end : dayRange(getZonedDateISO(new Date(), tz), tz).end;

    const matchStage = { ...toAggregateMatch(query), createdAt: { $gte: start, $lte: end } };

    const [facetResult] = await Invoice.aggregate([
      { $match: matchStage },
      {
        $facet: {
          totals: [
            { $group: { _id: null, totalRevenue: { $sum: '$grandTotalINR' }, totalOrders: { $sum: 1 } } },
          ],
          modes: [
            { $group: { _id: '$paymentMode', amount: { $sum: '$grandTotalINR' } } },
          ],
          items: [
            { $unwind: '$lineItems' },
            {
              $group: {
                _id: {
                  $concat: [
                    '$lineItems.name',
                    { $cond: [{ $ifNull: ['$lineItems.variantName', false] }, { $concat: [' (', '$lineItems.variantName', ')'] }, ''] },
                  ],
                },
                qty: { $sum: '$lineItems.quantity' },
                revenue: { $sum: '$lineItems.lineTotal' },
              },
            },
            { $project: { _id: 0, name: '$_id', qty: 1, revenue: { $round: ['$revenue', 2] } } },
            { $sort: { revenue: -1 } },
          ],
        },
      },
    ]).read('secondaryPreferred');

    const totalRevenue = +(facetResult?.totals?.[0]?.totalRevenue || 0).toFixed(2);
    const totalOrders = facetResult?.totals?.[0]?.totalOrders || 0;
    const modeMap: Record<string, number> = { CASH: 0, CARD: 0, UPI: 0, SPLIT: 0 };
    for (const m of facetResult?.modes || []) {
      modeMap[m._id] = +(m.amount || 0).toFixed(2);
    }
    const sortedItems = facetResult?.items || [];

    const payload = {
      totalRevenue,
      totalOrders,
      avgBillValue: totalOrders > 0 ? +(totalRevenue / totalOrders).toFixed(2) : 0,
      paymentModeSplit: modeMap,
      top10Items: sortedItems.slice(0, 10),
      bottom10Items: sortedItems.slice(-10).reverse(),
    };
    try { await redis.set(cacheKey, JSON.stringify(payload), 'EX', 300); } catch { /* ignore */ }
    return res.json(payload);
  } catch { return res.status(500).json({ error: 'Server error' }); }
};

// ─── Monthly Comparison ───────────────────────────────────────────────────────

export const monthlyComparison = async (req: AuthRequest, res: Response) => {
  try {
    const rid = new mongoose.Types.ObjectId(req.user!.restaurantId);
    const query = getBaseQuery(req);
    const bId = getBranchCacheKey(req, query);
    const cacheKey = `analytics:monthlyComparison:${rid.toString()}:${bId}`;
    try {
      const cached = await redis.get(cacheKey);
      if (cached) return res.json(JSON.parse(cached));
    } catch { /* Redis unavailable — fall through to DB */ }

    const outletCtx = await resolveOutletContext(rid.toString(), scopedBranchIdFromQuery(bId));
    const tz = outletCtx.timezone;
    const curMonth = getZonedMonthISO(new Date(), tz);
    const months = Array.from({ length: 6 }, (_, i) => shiftZonedMonthISO(curMonth, -(5 - i)));
    const { start } = monthRange(months[0], tz);
    const { end } = monthRange(months[months.length - 1], tz);

    const agg = await Invoice.aggregate([
      { $match: { ...toAggregateMatch(query), createdAt: { $gte: start, $lte: end } } },
      {
        $group: {
          _id: { $dateToString: { format: '%Y-%m', date: '$createdAt', timezone: tz } },
          revenue: { $sum: '$grandTotalINR' },
          orders: { $sum: 1 },
        },
      },
    ]);
    const aggMap = new Map(agg.map((a: any) => [a._id, a]));
    const data = months.map((m) => {
      const row = aggMap.get(m);
      return { month: m, revenue: +(row?.revenue || 0).toFixed(2), orders: row?.orders || 0 };
    });

    try { await redis.set(cacheKey, JSON.stringify(data), 'EX', 300); } catch { /* ignore */ }
    return res.json(data);
  } catch { return res.status(500).json({ error: 'Server error' }); }
};
