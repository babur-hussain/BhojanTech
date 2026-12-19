import mongoose from 'mongoose';
import { Coupon } from '../../models/Coupon';
import { CouponCustomerUsage } from '../../models/CouponCustomerUsage';
import { CouponRedemption } from '../../models/CouponRedemption';
import { Customer } from '../../models/Customer';
import { Invoice } from '../../models/Invoice';
import { LoyaltyHold } from '../../models/LoyaltyHold';
import { LoyaltyLot } from '../../models/LoyaltyLot';
import { LoyaltyTransaction } from '../../models/LoyaltyTransaction';
import { Restaurant } from '../../models/Restaurant';
import { RewardVoucher } from '../../models/RewardVoucher';
import { Wallet } from '../../models/Wallet';
import { WalletBonusLot } from '../../models/WalletBonusLot';
import { WalletHold } from '../../models/WalletHold';
import { WalletTopup } from '../../models/WalletTopup';
import { WalletTransaction } from '../../models/WalletTransaction';

export interface InvariantMismatch {
  restaurantId: string;
  category:
    | 'LOYALTY_NEGATIVE'
    | 'LOYALTY_LOT_MISMATCH'
    | 'LOYALTY_LEDGER_MISMATCH'
    | 'LOYALTY_HOLD_MISMATCH'
    | 'WALLET_NEGATIVE'
    | 'WALLET_LEDGER_MISMATCH'
    | 'WALLET_BONUS_LOT_MISMATCH'
    | 'WALLET_HOLD_MISMATCH'
    | 'TOPUP_TX_MISMATCH'
    | 'COUPON_USAGE_MISMATCH'
    | 'COUPON_CUSTOMER_USAGE_MISMATCH'
    | 'VOUCHER_STATE_MISMATCH'
    | 'INVOICE_DISCOUNT_OVERFLOW'
    | 'INVOICE_TAX_MISMATCH';
  entityType: string;
  entityId: string;
  detail: string;
  delta?: number;
}

export interface InvariantReport {
  ok: boolean;
  checkedAt: string;
  durationMs: number;
  timedOut: boolean;
  restaurantsScanned: number;
  mismatches: InvariantMismatch[];
  countsByCategory: Record<string, number>;
}

const DB_MAX_TIME_MS = 5000;

function pastDeadline(deadlineAt: number): boolean {
  return Date.now() >= deadlineAt;
}

export async function checkRestaurantInvariants(
  restaurantId: string,
  opts?: { maxRuntimeMs?: number }
): Promise<{ mismatches: InvariantMismatch[]; timedOut: boolean }> {
  const rid = new mongoose.Types.ObjectId(restaurantId);
  const maxRuntimeMs = Math.max(500, Math.min(30_000, opts?.maxRuntimeMs ?? 8000));
  const deadlineAt = Date.now() + maxRuntimeMs;
  const mismatches: InvariantMismatch[] = [];

  // 1. Loyalty Points == ACTIVE Lots == Ledger SUM; HeldPoints == HELD Holds (aggregated in bulk)
  const [customers, activeLotsByCust, ledgerByCust, heldByCust] = await Promise.all([
    Customer.find({ restaurantId: rid })
      .select('_id loyaltyPoints heldPoints')
      .maxTimeMS(DB_MAX_TIME_MS)
      .lean(),
    LoyaltyLot.aggregate([
      { $match: { restaurantId: rid, status: 'ACTIVE' } },
      { $group: { _id: '$customerId', sum: { $sum: '$pointsRemaining' } } },
    ]).option({ maxTimeMS: DB_MAX_TIME_MS }),
    LoyaltyTransaction.aggregate([
      { $match: { restaurantId: rid } },
      { $group: { _id: '$customerId', sum: { $sum: '$points' } } },
    ]).option({ maxTimeMS: DB_MAX_TIME_MS }),
    LoyaltyHold.aggregate([
      { $match: { restaurantId: rid, status: 'HELD' } },
      { $group: { _id: '$customerId', sum: { $sum: '$points' } } },
    ]).option({ maxTimeMS: DB_MAX_TIME_MS }),
  ]);

  const lotMap = new Map<string, number>(activeLotsByCust.map((r: any) => [String(r._id), r.sum || 0]));
  const ledgerMap = new Map<string, number>(ledgerByCust.map((r: any) => [String(r._id), r.sum || 0]));
  const holdMap = new Map<string, number>(heldByCust.map((r: any) => [String(r._id), r.sum || 0]));

  for (const c of customers) {
    const cid = String(c._id);
    const pts = Number(c.loyaltyPoints || 0);
    const held = Number(c.heldPoints || 0);
    if (pts < 0 || held < 0) {
      mismatches.push({
        restaurantId,
        category: 'LOYALTY_NEGATIVE',
        entityType: 'Customer',
        entityId: cid,
        detail: `Negative points/held balance (loyaltyPoints=${pts}, heldPoints=${held})`,
      });
    }
    const lotSum = lotMap.get(cid) ?? 0;
    if (pts !== lotSum) {
      mismatches.push({
        restaurantId,
        category: 'LOYALTY_LOT_MISMATCH',
        entityType: 'Customer',
        entityId: cid,
        detail: `loyaltyPoints=${pts} !== ACTIVE lots sum=${lotSum}`,
        delta: pts - lotSum,
      });
    }
    const txSum = ledgerMap.get(cid) ?? 0;
    if (pts !== txSum) {
      mismatches.push({
        restaurantId,
        category: 'LOYALTY_LEDGER_MISMATCH',
        entityType: 'Customer',
        entityId: cid,
        detail: `loyaltyPoints=${pts} !== ledger sum=${txSum}`,
        delta: pts - txSum,
      });
    }
    const holdSum = holdMap.get(cid) ?? 0;
    if (held !== holdSum) {
      mismatches.push({
        restaurantId,
        category: 'LOYALTY_HOLD_MISMATCH',
        entityType: 'Customer',
        entityId: cid,
        detail: `heldPoints=${held} !== HELD LoyaltyHold sum=${holdSum}`,
        delta: held - holdSum,
      });
    }
  }
  if (pastDeadline(deadlineAt)) return { mismatches, timedOut: true };

  // 2. Wallet buckets == ledger sums, bonus == ACTIVE bonus lots, held == HELD WalletHolds
  const [wallets, walletTxSums, bonusLotSums, walletHoldSums] = await Promise.all([
    Wallet.find({ restaurantId: rid }).maxTimeMS(DB_MAX_TIME_MS).lean(),
    WalletTransaction.aggregate([
      { $match: { restaurantId: rid } },
      {
        $group: {
          _id: '$walletId',
          paid: { $sum: '$deltas.paid' },
          gift: { $sum: '$deltas.gift' },
          bonus: { $sum: '$deltas.bonus' },
        },
      },
    ]).option({ maxTimeMS: DB_MAX_TIME_MS }),
    WalletBonusLot.aggregate([
      { $match: { restaurantId: rid, status: 'ACTIVE' } },
      { $group: { _id: '$walletId', sum: { $sum: '$remainingPaise' } } },
    ]).option({ maxTimeMS: DB_MAX_TIME_MS }),
    WalletHold.aggregate([
      { $match: { restaurantId: rid, status: 'HELD' } },
      { $group: { _id: '$customerId', sum: { $sum: '$amountPaise' } } },
    ]).option({ maxTimeMS: DB_MAX_TIME_MS }),
  ]);

  const wTxMap = new Map<string, any>(walletTxSums.map((r: any) => [String(r._id), r]));
  const wBonusMap = new Map<string, number>(bonusLotSums.map((r: any) => [String(r._id), r.sum || 0]));
  const wHoldMap = new Map<string, number>(walletHoldSums.map((r: any) => [String(r._id), r.sum || 0]));

  for (const w of wallets) {
    const wid = String(w._id);
    if (w.paidPaise < 0 || w.giftPaise < 0 || w.bonusPaise < 0 || (w.heldPaise || 0) < 0) {
      mismatches.push({
        restaurantId,
        category: 'WALLET_NEGATIVE',
        entityType: 'Wallet',
        entityId: wid,
        detail: `Negative wallet bucket (paid=${w.paidPaise}, gift=${w.giftPaise}, bonus=${w.bonusPaise}, held=${w.heldPaise})`,
      });
    }
    const sums = wTxMap.get(wid) || { paid: 0, gift: 0, bonus: 0 };
    if (w.paidPaise !== sums.paid || w.giftPaise !== sums.gift || w.bonusPaise !== sums.bonus) {
      mismatches.push({
        restaurantId,
        category: 'WALLET_LEDGER_MISMATCH',
        entityType: 'Wallet',
        entityId: wid,
        detail: `Bucket vs ledger mismatch wallet=(${w.paidPaise},${w.giftPaise},${w.bonusPaise}) ledger=(${sums.paid},${sums.gift},${sums.bonus})`,
        delta: w.paidPaise + w.giftPaise + w.bonusPaise - (sums.paid + sums.gift + sums.bonus),
      });
    }
    const lotBonus = wBonusMap.get(wid) ?? 0;
    if (w.bonusPaise !== lotBonus) {
      mismatches.push({
        restaurantId,
        category: 'WALLET_BONUS_LOT_MISMATCH',
        entityType: 'Wallet',
        entityId: wid,
        detail: `bonusPaise=${w.bonusPaise} !== ACTIVE bonus lots sum=${lotBonus}`,
        delta: w.bonusPaise - lotBonus,
      });
    }
    const hSum = wHoldMap.get(String(w.customerId)) ?? 0;
    if ((w.heldPaise || 0) !== hSum) {
      mismatches.push({
        restaurantId,
        category: 'WALLET_HOLD_MISMATCH',
        entityType: 'Wallet',
        entityId: wid,
        detail: `heldPaise=${w.heldPaise || 0} !== HELD WalletHold sum=${hSum}`,
        delta: (w.heldPaise || 0) - hSum,
      });
    }
  }
  if (pastDeadline(deadlineAt)) return { mismatches, timedOut: true };

  // 3. Every SUCCEEDED WalletTopup has exactly 1 TOPUP WalletTransaction
  const [succeededTopups, topupTxCounts] = await Promise.all([
    WalletTopup.find({ restaurantId: rid, status: 'SUCCEEDED' })
      .select('_id')
      .maxTimeMS(DB_MAX_TIME_MS)
      .lean(),
    WalletTransaction.aggregate([
      { $match: { restaurantId: rid, type: 'TOPUP', topupId: { $ne: null } } },
      { $group: { _id: '$topupId', cnt: { $sum: 1 } } },
    ]).option({ maxTimeMS: DB_MAX_TIME_MS }),
  ]);
  const tuTxMap = new Map<string, number>(topupTxCounts.map((r: any) => [String(r._id), r.cnt]));
  for (const tu of succeededTopups) {
    const cnt = tuTxMap.get(String(tu._id)) ?? 0;
    if (cnt !== 1) {
      mismatches.push({
        restaurantId,
        category: 'TOPUP_TX_MISMATCH',
        entityType: 'WalletTopup',
        entityId: String(tu._id),
        detail: `SUCCEEDED topup expected 1 TOPUP tx, found ${cnt}`,
        delta: cnt - 1,
      });
    }
  }

  // 4. Coupon usageCount & per-customer counts match active redemptions
  const [coupons, activeRedByCoupon, custUsages, activeRedByCouponCust] = await Promise.all([
    Coupon.find({ restaurantId: rid }).select('_id usageCount').maxTimeMS(DB_MAX_TIME_MS).lean(),
    CouponRedemption.aggregate([
      { $match: { restaurantId: rid, status: { $in: ['RESERVED', 'APPLIED'] } } },
      { $group: { _id: '$couponId', cnt: { $sum: 1 } } },
    ]).option({ maxTimeMS: DB_MAX_TIME_MS }),
    CouponCustomerUsage.find({ restaurantId: rid }).maxTimeMS(DB_MAX_TIME_MS).lean(),
    CouponRedemption.aggregate([
      { $match: { restaurantId: rid, status: { $in: ['RESERVED', 'APPLIED'] }, customerId: { $ne: null } } },
      { $group: { _id: { couponId: '$couponId', customerId: '$customerId' }, cnt: { $sum: 1 } } },
    ]).option({ maxTimeMS: DB_MAX_TIME_MS }),
  ]);
  const redMap = new Map<string, number>(activeRedByCoupon.map((r: any) => [String(r._id), r.cnt]));
  for (const c of coupons) {
    const active = redMap.get(String(c._id)) ?? 0;
    if ((c.usageCount || 0) !== active) {
      mismatches.push({
        restaurantId,
        category: 'COUPON_USAGE_MISMATCH',
        entityType: 'Coupon',
        entityId: String(c._id),
        detail: `Coupon.usageCount=${c.usageCount || 0} !== active redemptions=${active}`,
        delta: (c.usageCount || 0) - active,
      });
    }
  }
  const custRedMap = new Map<string, number>(
    activeRedByCouponCust.map((r: any) => [`${r._id.couponId}:${r._id.customerId}`, r.cnt])
  );
  for (const u of custUsages) {
    const actual = custRedMap.get(`${u.couponId}:${u.customerId}`) ?? 0;
    if ((u.count || 0) !== actual) {
      mismatches.push({
        restaurantId,
        category: 'COUPON_CUSTOMER_USAGE_MISMATCH',
        entityType: 'CouponCustomerUsage',
        entityId: `${u.couponId}:${u.customerId}`,
        detail: `per-customer count=${u.count || 0} !== active redemptions=${actual}`,
        delta: (u.count || 0) - actual,
      });
    }
  }
  if (pastDeadline(deadlineAt)) return { mismatches, timedOut: true };

  // 5. Voucher states consistent with invoices
  const vouchers = await RewardVoucher.find({ restaurantId: rid, status: { $in: ['USED', 'ISSUED'] } })
    .select('_id status usedOrderId')
    .maxTimeMS(DB_MAX_TIME_MS)
    .lean();
  const usedOrderIds = vouchers.filter((v: any) => v.status === 'USED' && v.usedOrderId).map((v: any) => v.usedOrderId);
  const invoicedOrders =
    usedOrderIds.length > 0
      ? await Invoice.find({ restaurantId: rid, orderId: { $in: usedOrderIds } })
          .select('orderId')
          .maxTimeMS(DB_MAX_TIME_MS)
          .lean()
      : [];
  const invoicedOrderSet = new Set(invoicedOrders.map((i: any) => String(i.orderId)));
  for (const v of vouchers) {
    if (v.status === 'USED') {
      if (!v.usedOrderId || !invoicedOrderSet.has(String(v.usedOrderId))) {
        mismatches.push({
          restaurantId,
          category: 'VOUCHER_STATE_MISMATCH',
          entityType: 'RewardVoucher',
          entityId: String(v._id),
          detail: `USED voucher missing usedOrderId or referenced invoice`,
        });
      }
    } else if (v.status === 'ISSUED' && v.usedOrderId) {
      mismatches.push({
        restaurantId,
        category: 'VOUCHER_STATE_MISMATCH',
        entityType: 'RewardVoucher',
        entityId: String(v._id),
        detail: `ISSUED voucher unexpectedly has usedOrderId=${v.usedOrderId}`,
      });
    }
  }

  // 6. Invoice discount & GST reconciliation (bounded cursor scan)
  const invCursor = Invoice.find({ restaurantId: rid })
    .select('_id subtotalINR subtotal discount discountINR totalGSTINR totalGST roundOff grandTotalINR')
    .maxTimeMS(DB_MAX_TIME_MS)
    .cursor({ batchSize: 500 });

  for await (const inv of invCursor) {
    if (pastDeadline(deadlineAt)) {
      await invCursor.close().catch(() => {});
      return { mismatches, timedOut: true };
    }
    const raw: any = inv;
    const subtotal = Number(raw.subtotalINR ?? raw.subtotal ?? 0);
    const discount =
      typeof raw.discount === 'number'
        ? raw.discount
        : Number(raw.discount?.flatAmount ?? raw.discountINR ?? 0);
    const totalGST = Number(raw.totalGSTINR ?? raw.totalGST ?? 0);
    const roundOff = Number(raw.roundOff ?? 0);
    const grandTotal = Number(raw.grandTotalINR ?? 0);

    if (discount > subtotal + 0.01) {
      mismatches.push({
        restaurantId,
        category: 'INVOICE_DISCOUNT_OVERFLOW',
        entityType: 'Invoice',
        entityId: String(inv._id),
        detail: `Invoice discount=${discount} exceeds subtotal=${subtotal}`,
        delta: +(discount - subtotal).toFixed(2),
      });
    }
    const expectedExclusive = +(subtotal - discount + totalGST + roundOff).toFixed(2);
    const expectedInclusive = +(Math.max(0, subtotal - discount) + roundOff).toFixed(2);
    const matchesExclusive = Math.abs(grandTotal - expectedExclusive) <= 0.02;
    const matchesInclusive = Math.abs(grandTotal - expectedInclusive) <= 0.02;
    if (!matchesExclusive && !matchesInclusive) {
      mismatches.push({
        restaurantId,
        category: 'INVOICE_TAX_MISMATCH',
        entityType: 'Invoice',
        entityId: String(inv._id),
        detail: `grandTotalINR=${grandTotal} !== inclusive(${expectedInclusive}) or exclusive(${expectedExclusive})`,
        delta: +(grandTotal - expectedInclusive).toFixed(2),
      });
    }
  }

  return { mismatches, timedOut: false };
}

export async function diagnoseInvariants(params?: {
  restaurantId?: string;
  maxRuntimeMs?: number;
}): Promise<InvariantReport> {
  const start = Date.now();
  const maxRuntimeMs = Math.max(500, Math.min(60_000, params?.maxRuntimeMs ?? 10_000));
  const allMismatches: InvariantMismatch[] = [];
  let restaurantsScanned = 0;
  let timedOut = false;

  if (params?.restaurantId) {
    restaurantsScanned = 1;
    const res = await checkRestaurantInvariants(params.restaurantId, { maxRuntimeMs });
    allMismatches.push(...res.mismatches);
    timedOut = res.timedOut;
  } else {
    const restCursor = Restaurant.find({}).select('_id').cursor({ batchSize: 100 });
    for await (const r of restCursor) {
      const remaining = maxRuntimeMs - (Date.now() - start);
      if (remaining <= 200) {
        timedOut = true;
        await restCursor.close().catch(() => {});
        break;
      }
      restaurantsScanned += 1;
      const res = await checkRestaurantInvariants(String(r._id), { maxRuntimeMs: remaining });
      allMismatches.push(...res.mismatches);
      if (res.timedOut) {
        timedOut = true;
        await restCursor.close().catch(() => {});
        break;
      }
    }
  }

  const countsByCategory: Record<string, number> = {};
  for (const m of allMismatches) {
    countsByCategory[m.category] = (countsByCategory[m.category] || 0) + 1;
  }

  return {
    ok: allMismatches.length === 0 && !timedOut,
    checkedAt: new Date(start).toISOString(),
    durationMs: Date.now() - start,
    timedOut,
    restaurantsScanned,
    mismatches: allMismatches,
    countsByCategory,
  };
}

function csvEscape(v: any): string {
  const s = String(v ?? '');
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function formatInvariantsCsv(report: InvariantReport): string {
  const header = ['restaurantId', 'category', 'entityType', 'entityId', 'delta', 'detail'].join(',');
  const rows = report.mismatches.map((m) =>
    [m.restaurantId, m.category, m.entityType, m.entityId, m.delta ?? '', m.detail].map(csvEscape).join(',')
  );
  return [header, ...rows].join('\n');
}
