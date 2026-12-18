import mongoose from 'mongoose';
import { Customer, decryptCustomerList, decryptCustomerRecord } from '../../models/Customer';
import { CustomerMetrics, Daypart, ICustomerMetrics } from '../../models/CustomerMetrics';
import { Invoice } from '../../models/Invoice';
import { LoyaltyReward } from '../../models/LoyaltyReward';
import { MenuCategory } from '../../models/MenuCategory';
import { MenuItem } from '../../models/MenuItem';
import { Order } from '../../models/Order';
import { Restaurant } from '../../models/Restaurant';
import { computeChurn, computeMedian, estimateCLV12m, resolveDaypartIST, scoreRFM, scoreRFMFixed } from './rules';

interface OrderLikeForMetrics {
  createdAt: Date;
  totalINR: number;
  orderType: 'DINE_IN' | 'TAKEAWAY' | 'DELIVERY';
  items: { menuItemId?: string | mongoose.Types.ObjectId | null; name: string; quantity: number }[];
}

async function fetchCustomerPaidOrders(
  rid: mongoose.Types.ObjectId,
  phone: string
): Promise<OrderLikeForMetrics[]> {
  const invoices = await Invoice.find({ restaurantId: rid, customerPhone: phone })
    .sort({ createdAt: 1 })
    .select('createdAt grandTotalINR orderType lineItems')
    .maxTimeMS(10000)
    .lean();

  if (invoices.length > 0) {
    return invoices.map((inv: any) => ({
      createdAt: new Date(inv.createdAt),
      totalINR: Number(inv.grandTotalINR || 0),
      orderType: (inv.orderType || 'DINE_IN') as 'DINE_IN' | 'TAKEAWAY' | 'DELIVERY',
      items: (inv.lineItems || []).map((li: any) => ({
        menuItemId: li.menuItemId || null,
        name: String(li.name || 'Item'),
        quantity: Number(li.quantity || 1),
      })),
    }));
  }

  // Fallback if paid orders exist without invoices (e.g., synthetic fixtures)
  const orders = await Order.find({
    restaurantId: rid,
    customerPhone: phone,
    status: { $in: ['PAID', 'COMPLETED'] },
  })
    .sort({ createdAt: 1 })
    .select('createdAt totalAmountINR isOnlineOrder tableNumber items')
    .maxTimeMS(10000)
    .lean();

  return orders.map((o: any) => ({
    createdAt: new Date(o.createdAt),
    totalINR: Number(o.totalAmountINR || 0),
    orderType: o.isOnlineOrder ? 'DELIVERY' : o.tableNumber === 'TAKEAWAY' ? 'TAKEAWAY' : 'DINE_IN',
    items: (o.items || []).map((it: any) => ({
      menuItemId: it.menuItemId || null,
      name: String(it.name || 'Item'),
      quantity: Number(it.quantity || 1),
    })),
  }));
}

function modeOf<T extends string>(counts: Map<T, number>, fallback: T): T {
  let best = fallback;
  let bestCount = -1;
  for (const [k, v] of Array.from(counts.entries())) {
    if (v > bestCount) {
      best = k;
      bestCount = v;
    }
  }
  return best;
}

export async function computePointsToNextReward(
  rid: mongoose.Types.ObjectId,
  availablePoints: number,
  activeRewardsCache?: { costPoints: number }[]
): Promise<number | null> {
  const rewards =
    activeRewardsCache ??
    (await LoyaltyReward.find({ restaurantId: rid, isActive: true })
      .select('costPoints')
      .lean());
  if (!rewards || rewards.length === 0) return null;
  const sortedCosts = rewards
    .map((r) => Number(r.costPoints || 0))
    .filter((c) => c > 0)
    .sort((a, b) => a - b);
  if (sortedCosts.length === 0) return null;
  const next = sortedCosts.find((c) => c > availablePoints);
  if (next === undefined) return 0; // Already eligible for top/all rewards
  return Math.max(0, next - availablePoints);
}

async function buildBaseMetricsForCustomer(params: {
  rid: mongoose.Types.ObjectId;
  customer: any;
  orders: OrderLikeForMetrics[];
  now: Date;
  restaurantMedianIntervalDays: number;
  menuItemCategoryMap: Map<string, { categoryId: string; categoryName: string }>;
  activeRewards: { costPoints: number }[];
}) {
  const { rid, customer, orders, now, restaurantMedianIntervalDays, menuItemCategoryMap, activeRewards } = params;
  if (orders.length === 0) return null;

  const sorted = [...orders].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  const firstOrderAt = sorted[0].createdAt;
  const lastOrderAt = sorted[sorted.length - 1].createdAt;
  const orderCount = sorted.length;
  const totalSpendINR = +sorted.reduce((s, o) => s + o.totalINR, 0).toFixed(2);
  const aovINR = +(totalSpendINR / orderCount).toFixed(2);

  let medianIntervalDays: number | null = null;
  if (sorted.length >= 2) {
    const gaps: number[] = [];
    for (let i = 1; i < sorted.length; i++) {
      gaps.push(Math.max(1, (sorted[i].createdAt.getTime() - sorted[i - 1].createdAt.getTime()) / 86_400_000));
    }
    medianIntervalDays = +computeMedian(gaps.slice(-6)).toFixed(1);
  }

  const daypartCounts = new Map<Daypart, number>();
  const orderTypeCounts = new Map<'DINE_IN' | 'TAKEAWAY' | 'DELIVERY', number>();
  const itemCounts = new Map<string, { menuItemId?: mongoose.Types.ObjectId; name: string; count: number }>();
  const catCounts = new Map<string, { categoryId: mongoose.Types.ObjectId; name: string; count: number }>();

  for (const o of sorted) {
    const dp = resolveDaypartIST(o.createdAt);
    daypartCounts.set(dp, (daypartCounts.get(dp) || 0) + 1);
    orderTypeCounts.set(o.orderType, (orderTypeCounts.get(o.orderType) || 0) + 1);

    for (const it of o.items) {
      const qty = Math.max(1, it.quantity || 1);
      const idStr = it.menuItemId ? it.menuItemId.toString() : '';
      const itemKey = idStr || it.name.toLowerCase();
      const prevItem = itemCounts.get(itemKey);
      if (prevItem) {
        prevItem.count += qty;
      } else {
        itemCounts.set(itemKey, {
          ...(idStr && mongoose.Types.ObjectId.isValid(idStr)
            ? { menuItemId: new mongoose.Types.ObjectId(idStr) }
            : {}),
          name: it.name,
          count: qty,
        });
      }
      if (idStr) {
        const cat = menuItemCategoryMap.get(idStr);
        if (cat && mongoose.Types.ObjectId.isValid(cat.categoryId)) {
          const prevCat = catCounts.get(cat.categoryId);
          if (prevCat) {
            prevCat.count += qty;
          } else {
            catCounts.set(cat.categoryId, {
              categoryId: new mongoose.Types.ObjectId(cat.categoryId),
              name: cat.categoryName,
              count: qty,
            });
          }
        }
      }
    }
  }

  const favoriteItems = Array.from(itemCounts.values())
    .filter((i) => i.menuItemId)
    .sort((a, b) => b.count - a.count)
    .slice(0, 5)
    .map((i) => ({ menuItemId: i.menuItemId!, name: i.name, count: i.count }));

  const favoriteCategories = Array.from(catCounts.values())
    .sort((a, b) => b.count - a.count)
    .slice(0, 3);

  const preferredDaypart = modeOf(daypartCounts, 'DINNER');
  const preferredOrderType = modeOf(orderTypeCounts, 'DINE_IN');

  const churnRes = computeChurn({
    orderDates: sorted.map((o) => o.createdAt),
    now,
    restaurantMedianIntervalDays,
  });

  const clv12mINR = estimateCLV12m({
    aovINR,
    orderCount,
    firstOrderAt,
    now,
    churnScore: churnRes.score,
  });

  const availablePoints = Math.max(0, (customer.loyaltyPoints || 0) - (customer.heldPoints || 0));
  const pointsToNextReward = await computePointsToNextReward(rid, availablePoints, activeRewards);

  const recencyDays = Math.max(0, (now.getTime() - lastOrderAt.getTime()) / 86_400_000);

  return {
    restaurantId: rid,
    customerId: customer._id,
    firstOrderAt,
    lastOrderAt,
    orderCount,
    totalSpendINR,
    aovINR,
    medianIntervalDays,
    favoriteCategories,
    favoriteItems,
    preferredDaypart,
    preferredOrderType,
    churn: {
      score: churnRes.score,
      level: churnRes.level,
      expectedNextVisitAt: churnRes.expectedNextVisitAt,
    },
    clv12mINR,
    pointsToNextReward,
    recencyDays,
    updatedAt: now,
  };
}

async function buildMenuCategoryLookup(rid: mongoose.Types.ObjectId): Promise<Map<string, { categoryId: string; categoryName: string }>> {
  const [items, cats] = await Promise.all([
    MenuItem.find({ restaurantId: rid }).select('_id categoryId').lean(),
    MenuCategory.find({ restaurantId: rid }).select('_id name').lean(),
  ]);
  const catNames = new Map<string, string>(cats.map((c: any) => [c._id.toString(), String(c.name || 'Menu')]));
  const map = new Map<string, { categoryId: string; categoryName: string }>();
  for (const it of items as any[]) {
    if (it.categoryId) {
      const cid = it.categoryId.toString();
      map.set(it._id.toString(), {
        categoryId: cid,
        categoryName: catNames.get(cid) || 'Category',
      });
    }
  }
  return map;
}

async function getRestaurantMedianInterval(rid: mongoose.Types.ObjectId): Promise<number> {
  const sample = await CustomerMetrics.find({ restaurantId: rid, medianIntervalDays: { $gt: 0 } })
    .select('medianIntervalDays')
    .limit(500)
    .lean();
  const vals = sample.map((s: any) => Number(s.medianIntervalDays)).filter((n) => Number.isFinite(n) && n > 0);
  return vals.length > 0 ? computeMedian(vals) : 21;
}

/**
 * Incrementally updates CustomerMetrics for a single touched customer (e.g. post-commit award step).
 * Only customers with at least 1 paid order are persisted.
 */
export async function updateCustomerMetricsIncremental(params: {
  restaurantId: string | mongoose.Types.ObjectId;
  customerId: string | mongoose.Types.ObjectId;
  now?: Date;
}): Promise<ICustomerMetrics | null> {
  const now = params.now || new Date();
  const rid = new mongoose.Types.ObjectId(params.restaurantId.toString());
  const cid = new mongoose.Types.ObjectId(params.customerId.toString());

  const customer = decryptCustomerRecord(await Customer.findOne({ _id: cid, restaurantId: rid }));
  if (!customer || !customer.phone) return null;

  const [orders, menuMap, activeRewards, restMedian] = await Promise.all([
    fetchCustomerPaidOrders(rid, customer.phone),
    buildMenuCategoryLookup(rid),
    LoyaltyReward.find({ restaurantId: rid, isActive: true }).select('costPoints').lean(),
    getRestaurantMedianInterval(rid),
  ]);

  if (orders.length === 0) {
    await CustomerMetrics.deleteOne({ restaurantId: rid, customerId: cid });
    return null;
  }

  const base = await buildBaseMetricsForCustomer({
    rid,
    customer,
    orders,
    now,
    restaurantMedianIntervalDays: restMedian,
    menuItemCategoryMap: menuMap,
    activeRewards,
  });
  if (!base) return null;

  // Compute RFM using restaurant cohort if >= 50 customers exist, else fixed thresholds
  const existingMetrics = await CustomerMetrics.find({ restaurantId: rid, customerId: { $ne: cid } })
    .select('customerId lastOrderAt orderCount totalSpendINR')
    .limit(20000)
    .lean();

  const rfmInputs = [
    {
      id: cid.toString(),
      recencyDays: base.recencyDays,
      frequency: base.orderCount,
      monetaryINR: base.totalSpendINR,
    },
    ...existingMetrics.map((m: any) => ({
      id: m.customerId.toString(),
      recencyDays: Math.max(0, (now.getTime() - new Date(m.lastOrderAt).getTime()) / 86_400_000),
      frequency: Number(m.orderCount || 1),
      monetaryINR: Number(m.totalSpendINR || 0),
    })),
  ];

  const rfmScores = scoreRFM(rfmInputs);
  const myRfm = rfmScores.get(cid.toString()) || scoreRFMFixed(rfmInputs[0]);

  const { recencyDays: _omit, ...docPayload } = base;
  const updated = await CustomerMetrics.findOneAndUpdate(
    { restaurantId: rid, customerId: cid },
    { $set: { ...docPayload, rfm: myRfm } },
    { upsert: true, new: true }
  );

  return updated;
}

/**
 * Full batch recompute for one restaurant in cursor batches of 500.
 * Streams 500 customers at a time without retaining raw orders in memory (safe for 200k+ customers).
 */
export async function recomputeCustomerMetricsBatch(params: {
  restaurantId: string | mongoose.Types.ObjectId;
  now?: Date;
}): Promise<{ customersProcessed: number; metricsWritten: number }> {
  const now = params.now || new Date();
  const rid = new mongoose.Types.ObjectId(params.restaurantId.toString());

  const [menuMap, activeRewards, sampledMedian] = await Promise.all([
    buildMenuCategoryLookup(rid),
    LoyaltyReward.find({ restaurantId: rid, isActive: true }).select('costPoints').lean(),
    getRestaurantMedianInterval(rid),
  ]);

  const BATCH_SIZE = 500;
  const cursor = Customer.find({ restaurantId: rid }).cursor({ batchSize: BATCH_SIZE });

  const rfmInputs: { id: string; recencyDays: number; frequency: number; monetaryINR: number }[] = [];
  let customersProcessed = 0;
  let metricsWritten = 0;

  const processCustomerBatch = async (batch: any[]) => {
    decryptCustomerList(batch);
    const phones = batch.map((c) => c.phone).filter(Boolean);
    if (phones.length === 0) return;

    const invoices = await Invoice.find({
      restaurantId: rid,
      customerPhone: { $in: phones },
    })
      .sort({ createdAt: 1 })
      .select('customerPhone createdAt grandTotalINR orderType lineItems')
      .maxTimeMS(10000)
      .lean();

    const byPhone = new Map<string, OrderLikeForMetrics[]>();
    for (const inv of invoices as any[]) {
      const list = byPhone.get(inv.customerPhone) || [];
      list.push({
        createdAt: new Date(inv.createdAt),
        totalINR: Number(inv.grandTotalINR || 0),
        orderType: (inv.orderType || 'DINE_IN') as 'DINE_IN' | 'TAKEAWAY' | 'DELIVERY',
        items: (inv.lineItems || []).map((li: any) => ({
          menuItemId: li.menuItemId || null,
          name: String(li.name || 'Item'),
          quantity: Number(li.quantity || 1),
        })),
      });
      byPhone.set(inv.customerPhone, list);
    }

    const missingPhones = phones.filter((p) => !byPhone.has(p));
    if (missingPhones.length > 0) {
      const orders = await Order.find({
        restaurantId: rid,
        customerPhone: { $in: missingPhones },
        status: { $in: ['PAID', 'COMPLETED'] },
      })
        .sort({ createdAt: 1 })
        .select('customerPhone createdAt totalAmountINR isOnlineOrder tableNumber items')
        .maxTimeMS(10000)
        .lean();
      for (const o of orders as any[]) {
        if (!o.customerPhone) continue;
        const list = byPhone.get(o.customerPhone) || [];
        list.push({
          createdAt: new Date(o.createdAt),
          totalINR: Number(o.totalAmountINR || 0),
          orderType: o.isOnlineOrder ? 'DELIVERY' : o.tableNumber === 'TAKEAWAY' ? 'TAKEAWAY' : 'DINE_IN',
          items: (o.items || []).map((it: any) => ({
            menuItemId: it.menuItemId || null,
            name: String(it.name || 'Item'),
            quantity: Number(it.quantity || 1),
          })),
        });
        byPhone.set(o.customerPhone, list);
      }
    }

    const bulkOps: any[] = [];
    for (const c of batch) {
      customersProcessed += 1;
      const list = c.phone ? byPhone.get(c.phone) || [] : [];
      if (list.length === 0) continue;

      const base = await buildBaseMetricsForCustomer({
        rid,
        customer: c,
        orders: list,
        now,
        restaurantMedianIntervalDays: sampledMedian,
        menuItemCategoryMap: menuMap,
        activeRewards,
      });
      if (!base) continue;

      const rfmInput = {
        id: c._id.toString(),
        recencyDays: base.recencyDays,
        frequency: base.orderCount,
        monetaryINR: base.totalSpendINR,
      };
      rfmInputs.push(rfmInput);
      const preliminaryRfm = scoreRFMFixed(rfmInput);
      const { recencyDays: _omit, ...docPayload } = base;
      bulkOps.push({
        updateOne: {
          filter: { restaurantId: rid, customerId: c._id },
          update: { $set: { ...docPayload, rfm: preliminaryRfm } },
          upsert: true,
        },
      });
    }

    if (bulkOps.length > 0) {
      await CustomerMetrics.bulkWrite(bulkOps, { ordered: false });
      metricsWritten += bulkOps.length;
    }
  };

  let batch: any[] = [];
  for await (const c of cursor) {
    batch.push(c);
    if (batch.length >= BATCH_SIZE) {
      await processCustomerBatch(batch);
      batch = [];
    }
  }
  if (batch.length > 0) {
    await processCustomerBatch(batch);
  }

  if (rfmInputs.length === 0) {
    await CustomerMetrics.deleteMany({ restaurantId: rid });
    return { customersProcessed, metricsWritten: 0 };
  }

  // If >= 50 customers exist, update RFM scores using restaurant-wide quintiles
  if (rfmInputs.length >= 50) {
    const rfmMap = scoreRFM(rfmInputs);
    for (let i = 0; i < rfmInputs.length; i += BATCH_SIZE) {
      const slice = rfmInputs.slice(i, i + BATCH_SIZE);
      const ops = slice.map((item) => ({
        updateOne: {
          filter: { restaurantId: rid, customerId: new mongoose.Types.ObjectId(item.id) },
          update: { $set: { rfm: rfmMap.get(item.id)! } },
        },
      }));
      if (ops.length > 0) {
        await CustomerMetrics.bulkWrite(ops, { ordered: false });
      }
    }
  }

  return { customersProcessed, metricsWritten };
}

/**
 * Nightly 05:20 IST job: recomputes time-decayed CustomerMetrics across all restaurants.
 */
export async function recomputeAllCustomerMetrics(now: Date = new Date()): Promise<{
  restaurantsProcessed: number;
  metricsWritten: number;
}> {
  const cursor = Restaurant.find({}).select('_id').cursor({ batchSize: 100 });
  let restaurantsProcessed = 0;
  let metricsWritten = 0;

  for await (const rest of cursor) {
    try {
      const res = await recomputeCustomerMetricsBatch({ restaurantId: rest._id, now });
      restaurantsProcessed += 1;
      metricsWritten += res.metricsWritten;
    } catch (err) {
      console.error(`[Insights] CustomerMetrics batch recompute failed for ${rest._id}:`, err);
    }
  }
  return { restaurantsProcessed, metricsWritten };
}
