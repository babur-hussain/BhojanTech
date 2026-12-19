import mongoose from 'mongoose';
import { Alert, AlertStatus, IAlert } from '../../models/Alert';
import { AuditLog } from '../../models/AuditLog';
import { Branch } from '../../models/Branch';
import { CouponRedemption } from '../../models/CouponRedemption';
import { Customer, decryptCustomerList } from '../../models/Customer';
import { Invoice } from '../../models/Invoice';
import { LoyaltySettings } from '../../models/LoyaltySettings';
import { LoyaltyTransaction } from '../../models/LoyaltyTransaction';
import { MessagingSettings } from '../../models/MessagingSettings';
import { Order } from '../../models/Order';
import { Restaurant } from '../../models/Restaurant';
import { RewardVoucher } from '../../models/RewardVoucher';
import { User } from '../../models/User';
import { WalletTransaction } from '../../models/WalletTransaction';
import { getISTDateISO, getISTDateParts, getISTDayRange, shiftISTDateISO } from '../../utils/istDate';
import { emitToRoom } from '../../utils/socket';
import { computeMedian } from './rules';
import type { InsightsScope } from './queries';
import { parseBoundedDateRange } from './queries';

export interface RobustScoreResult {
  score: number;
  median: number;
  mad: number;
}

/**
 * Computes robust z-score using median and MAD (1.4826 * MAD).
 * Handles zero-variance baselines deterministically without division by zero.
 */
export function robustZScore(
  value: number,
  baseline: number[],
  options?: { zeroVarianceScale?: number }
): RobustScoreResult {
  if (baseline.length === 0) {
    return { score: 0, median: 0, mad: 0 };
  }
  const median = computeMedian(baseline);
  const absDevs = baseline.map((v) => Math.abs(v - median));
  const mad = computeMedian(absDevs);

  let scale: number;
  if (mad > 0) {
    scale = 1.4826 * mad;
  } else {
    const meanAbsDev = absDevs.reduce((s, d) => s + d, 0) / absDevs.length;
    if (meanAbsDev > 0) {
      scale = 1.2533 * meanAbsDev;
    } else {
      scale = Math.max(Math.abs(median) * 0.25, options?.zeroVarianceScale ?? 0.5);
    }
  }

  const score = +((value - median) / scale).toFixed(2);
  return { score, median: +median.toFixed(4), mad: +mad.toFixed(4) };
}

export interface StaffWindowMetrics {
  userId: string;
  name: string;
  role?: string;
  invoicesCount: number;
  revenueINR: number;
  manualDiscountsCount: number;
  manualDiscountINR: number;
  manualDiscountRate: number;
  loyaltyAdjustmentsCount: number;
  walletAdjustmentsCount: number;
  manualVouchersCount: number;
  pointsRedemptionsCount: number;
  settledInvoiceEditsCount: number;
  paidOrderCancellationsCount: number;
  walletTopupReversalsCount: number;
  manualCouponsCount: number;
}

async function computeStaffMetricsForPeriod(
  rid: mongoose.Types.ObjectId,
  start: Date,
  end: Date,
  branchFilter: Record<string, any> = {}
): Promise<StaffWindowMetrics[]> {
  const [
    users,
    orders,
    invoices,
    loyAdjAgg,
    walAdjAgg,
    manVoucherAgg,
    auditEditAgg,
    walTopupRevAgg,
    posCouponOrders,
  ] = await Promise.all([
    User.find({ restaurantId: rid }).select('_id name role').lean(),
    Order.find({ restaurantId: rid, ...branchFilter, createdAt: { $gte: start, $lte: end } })
      .select('_id waiterId waiterName status paymentStatus')
      .maxTimeMS(10000)
      .lean(),
    Invoice.find({ restaurantId: rid, ...branchFilter, createdAt: { $gte: start, $lte: end } })
      .select('orderId waiterName grandTotalINR discount loyaltySnapshot')
      .maxTimeMS(10000)
      .lean(),
    LoyaltyTransaction.aggregate([
      { $match: { restaurantId: rid, type: 'ADJUSTMENT', createdAt: { $gte: start, $lte: end }, actorUserId: { $ne: null } } },
      { $group: { _id: '$actorUserId', count: { $sum: 1 } } },
    ]).option({ maxTimeMS: 10000 }),
    WalletTransaction.aggregate([
      { $match: { restaurantId: rid, type: 'ADJUSTMENT', at: { $gte: start, $lte: end }, actorUserId: { $ne: null } } },
      { $group: { _id: '$actorUserId', count: { $sum: 1 } } },
    ]).option({ maxTimeMS: 10000 }),
    RewardVoucher.aggregate([
      { $match: { restaurantId: rid, source: 'MANUAL', issuedAt: { $gte: start, $lte: end }, issuedBy: { $ne: null } } },
      { $group: { _id: '$issuedBy', count: { $sum: 1 } } },
    ]).option({ maxTimeMS: 10000 }),
    AuditLog.aggregate([
      {
        $match: {
          restaurantId: rid,
          action: { $in: ['INVOICE_EDIT', 'INVOICE_RECOMPUTED'] },
          at: { $gte: start, $lte: end },
        },
      },
      { $group: { _id: '$actorUserId', count: { $sum: 1 } } },
    ]).option({ maxTimeMS: 10000 }),
    WalletTransaction.aggregate([
      { $match: { restaurantId: rid, type: 'TOPUP_REVERSAL', at: { $gte: start, $lte: end }, actorUserId: { $ne: null } } },
      { $group: { _id: '$actorUserId', count: { $sum: 1 } } },
    ]).option({ maxTimeMS: 10000 }),
    CouponRedemption.find({
      restaurantId: rid,
      channel: 'POS',
      status: 'APPLIED',
      createdAt: { $gte: start, $lte: end },
    })
      .select('orderId')
      .maxTimeMS(10000)
      .lean(),
  ]);

  const userById = new Map<string, any>(users.map((u: any) => [u._id.toString(), u]));
  const userIdByName = new Map<string, string>();
  for (const u of users as any[]) {
    if (u.name) userIdByName.set(String(u.name).trim().toLowerCase(), u._id.toString());
  }

  const orderWaiterMap = new Map<string, string>();
  for (const o of orders as any[]) {
    if (o.waiterId) {
      orderWaiterMap.set(o._id.toString(), o.waiterId.toString());
    } else if (o.waiterName) {
      const uid = userIdByName.get(String(o.waiterName).trim().toLowerCase());
      if (uid) orderWaiterMap.set(o._id.toString(), uid);
    }
  }

  const map = new Map<string, StaffWindowMetrics>();
  const ensure = (uid: string, fallbackName?: string): StaffWindowMetrics => {
    const existing = map.get(uid);
    if (existing) return existing;
    const u = userById.get(uid);
    const created: StaffWindowMetrics = {
      userId: uid,
      name: u?.name || fallbackName || `Staff ${uid.slice(-4)}`,
      role: u?.role,
      invoicesCount: 0,
      revenueINR: 0,
      manualDiscountsCount: 0,
      manualDiscountINR: 0,
      manualDiscountRate: 0,
      loyaltyAdjustmentsCount: 0,
      walletAdjustmentsCount: 0,
      manualVouchersCount: 0,
      pointsRedemptionsCount: 0,
      settledInvoiceEditsCount: 0,
      paidOrderCancellationsCount: 0,
      walletTopupReversalsCount: 0,
      manualCouponsCount: 0,
    };
    map.set(uid, created);
    return created;
  };

  for (const inv of invoices as any[]) {
    const uid =
      (inv.orderId && orderWaiterMap.get(inv.orderId.toString())) ||
      (inv.waiterName ? userIdByName.get(String(inv.waiterName).trim().toLowerCase()) : undefined);
    if (!uid) continue;
    const m = ensure(uid, inv.waiterName);
    m.invoicesCount += 1;
    m.revenueINR = +(m.revenueINR + Number(inv.grandTotalINR || 0)).toFixed(2);
    const flatDisc = Number(inv.discount?.flatAmount || 0);
    if (flatDisc > 0) {
      m.manualDiscountsCount += 1;
      m.manualDiscountINR = +(m.manualDiscountINR + flatDisc).toFixed(2);
    }
    if (Number(inv.loyaltySnapshot?.pointsRedeemed || 0) > 0) {
      m.pointsRedemptionsCount += 1;
    }
  }

  for (const o of orders as any[]) {
    if (o.status === 'CANCELLED' && o.paymentStatus === 'PAID') {
      const uid =
        (o.waiterId && o.waiterId.toString()) ||
        (o.waiterName ? userIdByName.get(String(o.waiterName).trim().toLowerCase()) : undefined);
      if (uid) ensure(uid, o.waiterName).paidOrderCancellationsCount += 1;
    }
  }

  for (const row of loyAdjAgg as any[]) ensure(row._id.toString()).loyaltyAdjustmentsCount += row.count;
  for (const row of walAdjAgg as any[]) ensure(row._id.toString()).walletAdjustmentsCount += row.count;
  for (const row of manVoucherAgg as any[]) ensure(row._id.toString()).manualVouchersCount += row.count;
  for (const row of auditEditAgg as any[]) ensure(row._id.toString()).settledInvoiceEditsCount += row.count;
  for (const row of walTopupRevAgg as any[]) ensure(row._id.toString()).walletTopupReversalsCount += row.count;

  for (const cr of posCouponOrders as any[]) {
    const uid = cr.orderId ? orderWaiterMap.get(cr.orderId.toString()) : undefined;
    if (uid) ensure(uid).manualCouponsCount += 1;
  }

  const out = Array.from(map.values());
  for (const m of out) {
    m.manualDiscountRate = m.invoicesCount > 0 ? +(m.manualDiscountsCount / m.invoicesCount).toFixed(4) : 0;
  }
  return out;
}

async function upsertDedupedAlert(params: {
  restaurantId: mongoose.Types.ObjectId;
  kind: string;
  subject: { type: 'STAFF' | 'CUSTOMER' | 'BRANCH'; id: string; label?: string };
  windowDays: 7 | 30;
  endDate: string;
  metrics: IAlert['metrics'];
  peerBaseline: IAlert['peerBaseline'];
  score: number;
  summary: string;
}): Promise<{ alert: IAlert; createdNew: boolean }> {
  // If an OPEN alert already exists for this (restaurantId, kind, subject, window.days), update metrics in place
  const existingOpen = await Alert.findOne({
    restaurantId: params.restaurantId,
    kind: params.kind,
    'subject.type': params.subject.type,
    'subject.id': params.subject.id,
    'window.days': params.windowDays,
    status: 'OPEN',
  });
  if (existingOpen) {
    existingOpen.metrics = params.metrics;
    existingOpen.peerBaseline = params.peerBaseline;
    existingOpen.score = params.score;
    existingOpen.summary = params.summary;
    existingOpen.window = { days: params.windowDays, endDate: params.endDate };
    await existingOpen.save();
    return { alert: existingOpen, createdNew: false };
  }

  const existingSameDay = await Alert.findOne({
    restaurantId: params.restaurantId,
    kind: params.kind,
    'subject.type': params.subject.type,
    'subject.id': params.subject.id,
    'window.days': params.windowDays,
    'window.endDate': params.endDate,
  });
  if (existingSameDay) {
    return { alert: existingSameDay, createdNew: false };
  }

  const doc = await Alert.create({
    restaurantId: params.restaurantId,
    kind: params.kind,
    subject: params.subject,
    window: { days: params.windowDays, endDate: params.endDate },
    metrics: params.metrics,
    peerBaseline: params.peerBaseline,
    score: params.score,
    summary: params.summary,
    status: 'OPEN',
  });
  return { alert: doc, createdNew: true };
}

function hasSequentialPhoneSuffix(phones: string[], minSeqLen = 3): boolean {
  const nums = phones
    .map((p) => Number(String(p || '').replace(/\D/g, '').slice(-4)))
    .filter((n) => Number.isFinite(n))
    .sort((a, b) => a - b);
  if (nums.length < minSeqLen) return false;
  let run = 1;
  for (let i = 1; i < nums.length; i++) {
    if (nums[i] === nums[i - 1] + 1) {
      run += 1;
      if (run >= minSeqLen) return true;
    } else if (nums[i] !== nums[i - 1]) {
      run = 1;
    }
  }
  return false;
}

/**
 * Runs anomaly scan for one restaurant across rolling 7-day and 30-day windows.
 * Uses neutral language and never auto-blocks staff or customers.
 */
export async function scanAnomaliesForRestaurant(params: {
  restaurantId: string | mongoose.Types.ObjectId;
  now?: Date;
}): Promise<{ alertsCreated: number; alertsUpdated: number; scannedWindows: number[] }> {
  const now = params.now || new Date();
  const rid = new mongoose.Types.ObjectId(params.restaurantId.toString());
  const endDate = getISTDateISO(now);
  const { end: windowEnd } = getISTDayRange(endDate);

  const settings = await LoyaltySettings.findOne({ restaurantId: rid }).lean();
  const minSampleSize = Math.max(3, Number(settings?.anomalySettings?.minSampleSize ?? 5));
  const zThreshold = Math.max(1.5, Number(settings?.anomalySettings?.zScoreThreshold ?? 3.5));

  let alertsCreated = 0;
  let alertsUpdated = 0;
  const newAlerts: IAlert[] = [];

  const recordOutcome = (res: { alert: IAlert; createdNew: boolean }) => {
    if (res.createdNew) {
      alertsCreated += 1;
      newAlerts.push(res.alert);
    } else {
      alertsUpdated += 1;
    }
  };

  for (const days of [7, 30] as const) {
    const startDate = shiftISTDateISO(endDate, -(days - 1));
    const { start: windowStart } = getISTDayRange(startDate);

    // 1. Staff metrics + peer/self comparison
    const staffMetrics = await computeStaffMetricsForPeriod(rid, windowStart, windowEnd);

    // Build self-history buckets if < 3 peers exist
    let selfHistoryByUser: Map<string, StaffWindowMetrics[]> | null = null;
    if (staffMetrics.length > 0 && staffMetrics.length < 3) {
      selfHistoryByUser = new Map();
      for (let b = 1; b <= 4; b++) {
        const bEndDate = shiftISTDateISO(startDate, -(b - 1) * days - 1);
        const bStartDate = shiftISTDateISO(bEndDate, -(days - 1));
        const bMetrics = await computeStaffMetricsForPeriod(
          rid,
          getISTDayRange(bStartDate).start,
          getISTDayRange(bEndDate).end
        );
        for (const bm of bMetrics) {
          const arr = selfHistoryByUser.get(bm.userId) || [];
          arr.push(bm);
          selfHistoryByUser.set(bm.userId, arr);
        }
      }
    }

    const staffSignals: {
      kind: string;
      label: string;
      getCount: (m: StaffWindowMetrics) => number;
      getValue: (m: StaffWindowMetrics) => number;
      getDenom?: (m: StaffWindowMetrics) => number;
      getAmount?: (m: StaffWindowMetrics) => number | undefined;
      formatVal: (v: number) => string;
      zeroScale: number;
    }[] = [
      {
        kind: 'MANUAL_DISCOUNT_SPIKE',
        label: 'Manual discount rate',
        getCount: (m) => m.manualDiscountsCount,
        getValue: (m) => m.manualDiscountRate,
        getDenom: (m) => m.invoicesCount,
        getAmount: (m) => m.manualDiscountINR,
        formatVal: (v) => `${(v * 100).toFixed(1)}%`,
        zeroScale: 0.05,
      },
      {
        kind: 'LOYALTY_ADJUST_SPIKE',
        label: 'Manual loyalty adjustments',
        getCount: (m) => m.loyaltyAdjustmentsCount,
        getValue: (m) => m.loyaltyAdjustmentsCount,
        formatVal: (v) => `${v}`,
        zeroScale: 0.5,
      },
      {
        kind: 'WALLET_ADJUST_SPIKE',
        label: 'Manual wallet adjustments',
        getCount: (m) => m.walletAdjustmentsCount,
        getValue: (m) => m.walletAdjustmentsCount,
        formatVal: (v) => `${v}`,
        zeroScale: 0.5,
      },
      {
        kind: 'MANUAL_VOUCHER_SPIKE',
        label: 'Manually issued vouchers',
        getCount: (m) => m.manualVouchersCount,
        getValue: (m) => m.manualVouchersCount,
        formatVal: (v) => `${v}`,
        zeroScale: 0.5,
      },
      {
        kind: 'POINTS_REDEMPTION_SPIKE',
        label: 'Points redemptions handled',
        getCount: (m) => m.pointsRedemptionsCount,
        getValue: (m) => m.pointsRedemptionsCount,
        getDenom: (m) => m.invoicesCount,
        formatVal: (v) => `${v}`,
        zeroScale: 0.5,
      },
      {
        kind: 'SETTLED_INVOICE_EDIT_SPIKE',
        label: 'Edits to settled invoices',
        getCount: (m) => m.settledInvoiceEditsCount,
        getValue: (m) => m.settledInvoiceEditsCount,
        formatVal: (v) => `${v}`,
        zeroScale: 0.5,
      },
      {
        kind: 'PAID_ORDER_CANCEL_SPIKE',
        label: 'Cancellations after payment',
        getCount: (m) => m.paidOrderCancellationsCount,
        getValue: (m) => m.paidOrderCancellationsCount,
        formatVal: (v) => `${v}`,
        zeroScale: 0.5,
      },
      {
        kind: 'WALLET_TOPUP_REVERSAL_SPIKE',
        label: 'Wallet top-up reversals',
        getCount: (m) => m.walletTopupReversalsCount,
        getValue: (m) => m.walletTopupReversalsCount,
        formatVal: (v) => `${v}`,
        zeroScale: 0.5,
      },
      {
        kind: 'MANUAL_COUPON_SPIKE',
        label: 'Manual POS coupon entries',
        getCount: (m) => m.manualCouponsCount,
        getValue: (m) => m.manualCouponsCount,
        formatVal: (v) => `${v}`,
        zeroScale: 0.5,
      },
    ];

    for (const sm of staffMetrics) {
      for (const sig of staffSignals) {
        const cnt = sig.getCount(sm);
        if (cnt < minSampleSize) continue;
        const val = sig.getValue(sm);

        let baselineVals: number[];
        let comparisonMode: 'PEERS' | 'SELF_HISTORY';
        if (staffMetrics.length >= 3) {
          comparisonMode = 'PEERS';
          const others = staffMetrics.filter((p) => p.userId !== sm.userId).map(sig.getValue);
          baselineVals = others.length >= 3 ? others : staffMetrics.map(sig.getValue);
        } else {
          comparisonMode = 'SELF_HISTORY';
          const hist = selfHistoryByUser?.get(sm.userId) || [];
          if (hist.length < 3) continue;
          baselineVals = hist.map(sig.getValue);
        }

        const rz = robustZScore(val, baselineVals, { zeroVarianceScale: sig.zeroScale });
        if (val > rz.median && rz.score >= zThreshold) {
          const modeLabel = comparisonMode === 'PEERS' ? 'peers' : 'own prior history';
          const outcome = await upsertDedupedAlert({
            restaurantId: rid,
            kind: sig.kind,
            subject: { type: 'STAFF', id: sm.userId, label: sm.name },
            windowDays: days,
            endDate,
            metrics: {
              count: cnt,
              ...(sig.getAmount ? { amountINR: sig.getAmount(sm) } : {}),
              ...(sig.getDenom ? { rate: val, denominator: sig.getDenom(sm) } : {}),
            },
            peerBaseline: {
              median: rz.median,
              mad: rz.mad,
              peerCount: baselineVals.length,
              comparisonMode,
            },
            score: rz.score,
            summary: `${sig.label} (${sig.formatVal(val)}) is unusual compared with ${modeLabel} (median ${sig.formatVal(rz.median)}) over the last ${days} days.`,
          });
          recordOutcome(outcome);
        }
      }
    }

    // 2. Branch-level comparison (when >= 3 branches)
    const branchInvAgg = await Invoice.aggregate([
      { $match: { restaurantId: rid, branchId: { $ne: null }, createdAt: { $gte: windowStart, $lte: windowEnd } } },
      {
        $group: {
          _id: '$branchId',
          invoicesCount: { $sum: 1 },
          manualDiscountsCount: {
            $sum: { $cond: [{ $gt: [{ $ifNull: ['$discount.flatAmount', 0] }, 0] }, 1, 0] },
          },
          manualDiscountINR: { $sum: { $ifNull: ['$discount.flatAmount', 0] } },
        },
      },
    ]).option({ maxTimeMS: 10000 });

    if (branchInvAgg.length >= 3) {
      const branches = await Branch.find({ restaurantId: rid }).select('_id name').lean();
      const bNameMap = new Map<string, string>(branches.map((b: any) => [b._id.toString(), b.name]));
      const rates = branchInvAgg.map((b: any) =>
        b.invoicesCount > 0 ? b.manualDiscountsCount / b.invoicesCount : 0
      );
      for (let i = 0; i < branchInvAgg.length; i++) {
        const br = branchInvAgg[i] as any;
        if (br.manualDiscountsCount < minSampleSize) continue;
        const rate = rates[i];
        const otherRates = rates.filter((_, idx) => idx !== i);
        const rz = robustZScore(rate, otherRates.length >= 3 ? otherRates : rates, { zeroVarianceScale: 0.05 });
        if (rate > rz.median && rz.score >= zThreshold) {
          const bidStr = br._id.toString();
          const outcome = await upsertDedupedAlert({
            restaurantId: rid,
            kind: 'BRANCH_DISCOUNT_SPIKE',
            subject: { type: 'BRANCH', id: bidStr, label: bNameMap.get(bidStr) || 'Branch' },
            windowDays: days,
            endDate,
            metrics: {
              count: br.manualDiscountsCount,
              amountINR: +Number(br.manualDiscountINR || 0).toFixed(2),
              rate: +rate.toFixed(4),
              denominator: br.invoicesCount,
            },
            peerBaseline: {
              median: rz.median,
              mad: rz.mad,
              peerCount: otherRates.length,
              comparisonMode: 'PEERS',
            },
            score: rz.score,
            summary: `Branch manual discount rate (${(rate * 100).toFixed(1)}%) is unusual compared with other branches (median ${(rz.median * 100).toFixed(1)}%) over the last ${days} days.`,
          });
          recordOutcome(outcome);
        }
      }
    }

    // 3. Customer redemption burst & unusual hours (IST 00:00 - 05:59)
    const [redemptionTxs, couponReds, voucherUses] = await Promise.all([
      LoyaltyTransaction.find({ restaurantId: rid, type: 'REDEEMED', createdAt: { $gte: windowStart, $lte: windowEnd } })
        .select('customerId createdAt')
        .maxTimeMS(10000)
        .lean(),
      CouponRedemption.find({ restaurantId: rid, status: 'APPLIED', createdAt: { $gte: windowStart, $lte: windowEnd }, customerId: { $ne: null } })
        .select('customerId createdAt')
        .maxTimeMS(10000)
        .lean(),
      RewardVoucher.find({ restaurantId: rid, status: 'USED', usedAt: { $gte: windowStart, $lte: windowEnd } })
        .select('customerId usedAt')
        .maxTimeMS(10000)
        .lean(),
    ]);

    const custRedCounts = new Map<string, number>();
    const custNightCounts = new Map<string, number>();
    const trackRed = (cid: any, at: Date) => {
      if (!cid) return;
      const key = cid.toString();
      custRedCounts.set(key, (custRedCounts.get(key) || 0) + 1);
      const hr = getISTDateParts(new Date(at)).hours;
      if (hr >= 0 && hr < 6) {
        custNightCounts.set(key, (custNightCounts.get(key) || 0) + 1);
      }
    };
    for (const r of redemptionTxs as any[]) trackRed(r.customerId, r.createdAt);
    for (const c of couponReds as any[]) trackRed(c.customerId, c.createdAt);
    for (const v of voucherUses as any[]) trackRed(v.customerId, v.usedAt);

    if (custRedCounts.size >= 3) {
      const allCounts = Array.from(custRedCounts.values());
      for (const [cidStr, count] of Array.from(custRedCounts.entries())) {
        if (count < minSampleSize) continue;
        const rz = robustZScore(count, allCounts, { zeroVarianceScale: 0.5 });
        if (count > rz.median && rz.score >= zThreshold) {
          const outcome = await upsertDedupedAlert({
            restaurantId: rid,
            kind: 'CUSTOMER_REDEMPTION_BURST',
            subject: { type: 'CUSTOMER', id: cidStr, label: `Customer ${cidStr.slice(-4)}` },
            windowDays: days,
            endDate,
            metrics: { count },
            peerBaseline: {
              median: rz.median,
              mad: rz.mad,
              peerCount: allCounts.length,
              comparisonMode: 'PEERS',
            },
            score: rz.score,
            summary: `Customer redemptions (${count}) is unusual compared with peers (median ${rz.median}) over the last ${days} days.`,
          });
          recordOutcome(outcome);
        }
      }
    }

    for (const [cidStr, nightCount] of Array.from(custNightCounts.entries())) {
      if (nightCount < minSampleSize) continue;
      const outcome = await upsertDedupedAlert({
        restaurantId: rid,
        kind: 'UNUSUAL_HOUR_REDEMPTION',
        subject: { type: 'CUSTOMER', id: cidStr, label: `Customer ${cidStr.slice(-4)}` },
        windowDays: days,
        endDate,
        metrics: { count: nightCount },
        peerBaseline: { median: 0, mad: 0, peerCount: custRedCounts.size, comparisonMode: 'PEERS' },
        score: nightCount,
        summary: `Customer had ${nightCount} redemptions during late-night hours (00:00–05:59 IST), which is unusual compared with normal dining hours over the last ${days} days.`,
      });
      recordOutcome(outcome);
    }

    // 4. Referral bursts (many referees within 24h OR sequential referee phones)
    const recentReferees = decryptCustomerList(
      await Customer.find({
        restaurantId: rid,
        referredBy: { $nin: [null, ''] },
        createdAt: { $gte: windowStart, $lte: windowEnd },
      }).maxTimeMS(10000)
    );

    if (recentReferees.length >= 3) {
      const byRefCode = new Map<string, { createdAt: Date; phone: string }[]>();
      for (const ref of recentReferees) {
        const code = String(ref.referredBy || '').trim().toUpperCase();
        if (!code) continue;
        const arr = byRefCode.get(code) || [];
        arr.push({ createdAt: new Date((ref as any).createdAt || ref.firstVisitDate), phone: ref.phone || '' });
        byRefCode.set(code, arr);
      }

      for (const [code, list] of Array.from(byRefCode.entries())) {
        const sorted = [...list].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
        let max24h = 0;
        let left = 0;
        for (let right = 0; right < sorted.length; right++) {
          while (sorted[right].createdAt.getTime() - sorted[left].createdAt.getTime() > 86_400_000) {
            left += 1;
          }
          max24h = Math.max(max24h, right - left + 1);
        }
        const seqPhones = hasSequentialPhoneSuffix(sorted.map((s) => s.phone), 3);

        if (max24h >= minSampleSize || seqPhones) {
          const referrer = await Customer.findOne({ restaurantId: rid, referralCode: code }).select('_id name').lean();
          if (!referrer) continue;
          const outcome = await upsertDedupedAlert({
            restaurantId: rid,
            kind: 'REFERRAL_BURST',
            subject: {
              type: 'CUSTOMER',
              id: referrer._id.toString(),
              label: referrer.name || `Referrer ${code}`,
            },
            windowDays: days,
            endDate,
            metrics: {
              count: sorted.length,
              extra: { maxIn24h: max24h, sequentialPhones: seqPhones, referralCode: code },
            },
            peerBaseline: { median: 1, mad: 0, peerCount: byRefCode.size, comparisonMode: 'PEERS' },
            score: +(Math.max(max24h, seqPhones ? 5 : 0)).toFixed(2),
            summary: `Referral activity (${max24h} referees in 24h${seqPhones ? ', sequential phone numbers observed' : ''}) is unusual compared with peers over the last ${days} days.`,
          });
          recordOutcome(outcome);
        }
      }
    }
  }

  // Notify owner in-app (Socket.IO) & optionally via WhatsApp internal utility message
  if (newAlerts.length > 0) {
    emitToRoom(`restaurant_${rid.toString()}`, 'insights_alert', {
      count: newAlerts.length,
      alerts: newAlerts.slice(0, 5).map((a) => ({
        _id: a._id,
        kind: a.kind,
        subject: a.subject,
        summary: a.summary,
      })),
    });

    if (process.env.JOURNEYS_ENABLED === 'true' && settings?.anomalySettings?.ownerWhatsAppAlerts) {
      try {
        const msgSettings = await MessagingSettings.findOne({ restaurantId: rid }).lean();
        if (msgSettings?.messagingEnabled && !msgSettings.messagingPaused) {
          const owner = await User.findOne({ restaurantId: rid, role: 'OWNER', phoneNumber: { $nin: [null, ''] } })
            .select('phoneNumber')
            .lean();
          if (owner?.phoneNumber) {
            const { getWhatsAppSender } = await import('../messaging/sender');
            const sender = getWhatsAppSender();
            await sender.sendTextConfirmation?.({
              restaurantId: rid.toString(),
              phone: owner.phoneNumber,
              message: `[BhojanTech Insights] ${newAlerts.length} new activity observation(s) ready for review in your Insights -> Alerts tab.`,
              correlationId: `insights_alert_${rid.toString()}_${endDate}`,
            });
          }
        }
      } catch {
        // Non-fatal
      }
    }
  }

  return { alertsCreated, alertsUpdated, scannedWindows: [7, 30] };
}

export async function scanAnomaliesAllRestaurants(now: Date = new Date()): Promise<{
  restaurantsScanned: number;
  alertsCreated: number;
}> {
  const cursor = Restaurant.find({}).select('_id').cursor({ batchSize: 100 });
  let restaurantsScanned = 0;
  let alertsCreated = 0;
  for await (const rest of cursor) {
    try {
      const r = await scanAnomaliesForRestaurant({ restaurantId: rest._id, now });
      restaurantsScanned += 1;
      alertsCreated += r.alertsCreated;
    } catch (err) {
      console.error(`[Insights] Anomaly scan failed for ${rest._id}:`, err);
    }
  }
  return { restaurantsScanned, alertsCreated };
}

export async function listAlertsForRestaurant(params: {
  restaurantId: string;
  status?: AlertStatus;
  subjectType?: 'STAFF' | 'CUSTOMER' | 'BRANCH';
  cursor?: string;
  limit?: number;
  allowedSubjectIds?: string[];
}) {
  const limit = Math.min(100, Math.max(1, params.limit || 25));
  const filter: Record<string, any> = {
    restaurantId: new mongoose.Types.ObjectId(params.restaurantId),
  };
  if (params.status) filter.status = params.status;
  if (params.subjectType) filter['subject.type'] = params.subjectType;
  if (params.allowedSubjectIds !== undefined) {
    filter['subject.id'] = { $in: params.allowedSubjectIds };
  }
  if (params.cursor && mongoose.Types.ObjectId.isValid(params.cursor)) {
    filter._id = { $lt: new mongoose.Types.ObjectId(params.cursor) };
  }

  const docs = await Alert.find(filter)
    .sort({ _id: -1 })
    .limit(limit + 1)
    .maxTimeMS(10000)
    .lean();

  const hasMore = docs.length > limit;
  const items = hasMore ? docs.slice(0, limit) : docs;
  const nextCursor = hasMore ? items[items.length - 1]._id.toString() : null;
  return { items, nextCursor, hasMore };
}

export async function reviewAlert(params: {
  restaurantId: string;
  alertId: string;
  status: 'ACKNOWLEDGED' | 'DISMISSED' | 'CONFIRMED';
  actorUserId: string;
  note?: string;
}): Promise<IAlert | null> {
  return Alert.findOneAndUpdate(
    { _id: params.alertId, restaurantId: params.restaurantId },
    {
      $set: {
        status: params.status,
        reviewedBy: new mongoose.Types.ObjectId(params.actorUserId),
        reviewedAt: new Date(),
        ...(params.note !== undefined ? { note: params.note } : {}),
      },
    },
    { new: true }
  );
}

export async function getStaffActivity(
  scope: InsightsScope,
  query: { range?: unknown; from?: unknown; to?: unknown }
) {
  const { from, to } = parseBoundedDateRange(query);
  const { start } = getISTDayRange(from);
  const { end } = getISTDayRange(to);
  const bf = scope.branchId
    ? { branchId: scope.branchId }
    : scope.branchIdsAllowed
    ? { branchId: { $in: scope.branchIdsAllowed } }
    : {};

  const staff = await computeStaffMetricsForPeriod(scope.rid, start, end, bf);

  const peerMedian = {
    invoicesCount: +computeMedian(staff.map((s) => s.invoicesCount)).toFixed(1),
    manualDiscountRate: +computeMedian(staff.map((s) => s.manualDiscountRate)).toFixed(4),
    loyaltyAdjustmentsCount: +computeMedian(staff.map((s) => s.loyaltyAdjustmentsCount)).toFixed(1),
    walletAdjustmentsCount: +computeMedian(staff.map((s) => s.walletAdjustmentsCount)).toFixed(1),
    manualVouchersCount: +computeMedian(staff.map((s) => s.manualVouchersCount)).toFixed(1),
    pointsRedemptionsCount: +computeMedian(staff.map((s) => s.pointsRedemptionsCount)).toFixed(1),
    settledInvoiceEditsCount: +computeMedian(staff.map((s) => s.settledInvoiceEditsCount)).toFixed(1),
    paidOrderCancellationsCount: +computeMedian(staff.map((s) => s.paidOrderCancellationsCount)).toFixed(1),
    walletTopupReversalsCount: +computeMedian(staff.map((s) => s.walletTopupReversalsCount)).toFixed(1),
    manualCouponsCount: +computeMedian(staff.map((s) => s.manualCouponsCount)).toFixed(1),
  };

  return { range: { from, to }, staff, peerMedian };
}
