import mongoose from 'mongoose';
import { Branch } from '../src/models/Branch';
import { Coupon } from '../src/models/Coupon';
import { CouponRedemption } from '../src/models/CouponRedemption';
import { Customer, computePhoneHash, extractPhoneLast4 } from '../src/models/Customer';
import { Invoice } from '../src/models/Invoice';
import { LoyaltyReward } from '../src/models/LoyaltyReward';
import { LoyaltySettings } from '../src/models/LoyaltySettings';
import { LoyaltyTransaction } from '../src/models/LoyaltyTransaction';
import { MenuCategory } from '../src/models/MenuCategory';
import { MenuItem } from '../src/models/MenuItem';
import { Order } from '../src/models/Order';
import { Restaurant } from '../src/models/Restaurant';
import { RewardVoucher } from '../src/models/RewardVoucher';
import { User } from '../src/models/User';
import { UserRole, DEFAULT_ROLE_PERMISSIONS } from '@restaurant/types';

function assertSafeDemoDatabaseName(uri: string) {
  let dbName = '';
  try {
    const u = new URL(uri);
    dbName = u.pathname.replace(/^\//, '').split('?')[0];
  } catch {
    const m = /\/([^/?]+)(?:\?|$)/.exec(uri);
    dbName = m?.[1] || '';
  }
  if (!/demo|test/i.test(dbName)) {
    throw new Error(
      `Refusing to run seed-analytics-demo.ts: database name "${dbName}" must contain "demo" or "test".`
    );
  }
  return dbName;
}

export async function seedAnalyticsDemoDataset(opts?: {
  customersCount?: number;
  ordersCount?: number;
  daysSpan?: number;
}) {
  const numCustomers = opts?.customersCount ?? Number(process.env.DEMO_CUSTOMERS || 200_000);
  const numOrders = opts?.ordersCount ?? Number(process.env.DEMO_ORDERS || 2_000_000);
  const daysSpan = opts?.daysSpan ?? Number(process.env.DEMO_DAYS || 540); // ~18 months

  const startedAt = Date.now();
  const ownerId = new mongoose.Types.ObjectId();
  const rest = await Restaurant.create({ name: 'BhojanTech Scale Demo', ownerId });
  const rid = rest._id;

  await LoyaltySettings.create({
    restaurantId: rid,
    isEnabled: true,
    pointsPerRupee: 0.1,
    pointsPerRupeeRedemption: 10,
  });

  const branches = await Branch.insertMany([
    {
      restaurantId: rid,
      name: 'Koramangala Flagship',
      address: '80 Feet Rd',
      city: 'Bengaluru',
      pincode: '560034',
      phone: '9000000001',
      invoicePrefix: 'KRM',
      isActive: true,
    },
    {
      restaurantId: rid,
      name: 'Indiranagar Hub',
      address: '100 Feet Rd',
      city: 'Bengaluru',
      pincode: '560038',
      phone: '9000000002',
      invoicePrefix: 'IND',
      isActive: true,
    },
    {
      restaurantId: rid,
      name: 'Jayanagar Kitchen',
      address: '4th Block',
      city: 'Bengaluru',
      pincode: '560011',
      phone: '9000000003',
      invoicePrefix: 'JAY',
      isActive: true,
    },
  ] as any[]);

  const staffUsers = await User.insertMany(
    Array.from({ length: 6 }, (_, i) => ({
      firebaseUid: `demo-staff-${Date.now()}-${i}`,
      name: `Staff ${i + 1}`,
      role: i === 0 ? UserRole.OWNER : UserRole.MANAGER,
      restaurantId: rid,
      branchId: branches[i % branches.length]._id,
      permissions: DEFAULT_ROLE_PERMISSIONS[i === 0 ? UserRole.OWNER : UserRole.MANAGER],
    }))
  );

  const categories = await MenuCategory.insertMany([
    { restaurantId: rid, name: 'Starters', order: 1, isAvailable: true },
    { restaurantId: rid, name: 'Mains', order: 2, isAvailable: true },
    { restaurantId: rid, name: 'Desserts', order: 3, isAvailable: true },
    { restaurantId: rid, name: 'Beverages', order: 4, isAvailable: true },
  ]);

  const menuItems = await MenuItem.insertMany([
    { restaurantId: rid, categoryId: categories[0]._id, name: 'Paneer Tikka', isVeg: true, gstSlab: 5, variants: [{ name: 'Full', priceINR: 280 }] },
    { restaurantId: rid, categoryId: categories[1]._id, name: 'Dal Makhani', isVeg: true, gstSlab: 5, variants: [{ name: 'Full', priceINR: 340 }] },
    { restaurantId: rid, categoryId: categories[1]._id, name: 'Butter Chicken', isVeg: false, gstSlab: 5, variants: [{ name: 'Full', priceINR: 420 }] },
    { restaurantId: rid, categoryId: categories[2]._id, name: 'Gulab Jamun', isVeg: true, gstSlab: 5, variants: [{ name: '2pc', priceINR: 120 }] },
    { restaurantId: rid, categoryId: categories[3]._id, name: 'Masala Chai', isVeg: true, gstSlab: 5, variants: [{ name: 'Cup', priceINR: 60 }] },
  ]);

  const coupon = await Coupon.create({
    restaurantId: rid,
    name: 'Demo Welcome 50',
    isActive: true,
    codeMode: 'SHARED',
    code: 'DEMO50',
    type: 'FLAT',
    value: 50,
    createdBy: staffUsers[0]._id,
  });

  const reward = await LoyaltyReward.create({
    restaurantId: rid,
    name: 'Free Chai',
    isActive: true,
    costPoints: 100,
    template: { name: 'Free Chai', kind: 'FLAT', value: 60, applicability: { categoryIds: [], menuItemIds: [] }, conditions: {} },
  });

  const nowMs = Date.now();
  const spanMs = daysSpan * 86_400_000;
  const BATCH = 5000;

  // Encrypt once template phone or per customer cleanly using Customer doc helper
  const customerIds: mongoose.Types.ObjectId[] = new Array(numCustomers);
  const customerPhones: string[] = new Array(numCustomers);

  console.log(`[Seed] Inserting ${numCustomers.toLocaleString()} customers...`);
  for (let start = 0; start < numCustomers; start += BATCH) {
    const end = Math.min(numCustomers, start + BATCH);
    const docs: any[] = [];
    for (let i = start; i < end; i++) {
      const cid = new mongoose.Types.ObjectId();
      const phone = `9${String(100000000 + i).slice(0, 9)}`;
      customerIds[i] = cid;
      customerPhones[i] = phone;

      const firstMs = nowMs - Math.floor(((i * 7919) % daysSpan) * 86_400_000);
      const lastMs = Math.min(nowMs, firstMs + Math.floor(((i * 104729) % 180) * 86_400_000));
      const tmp = new Customer({
        _id: cid,
        restaurantId: rid,
        phone,
        phoneHash: computePhoneHash(phone),
        phoneLast4: extractPhoneLast4(phone),
        name: `Guest ${i + 1}`,
        firstVisitDate: new Date(firstMs),
        lastVisitDate: new Date(lastMs),
        totalVisits: 1 + (i % 15),
        totalSpend: 350 * (1 + (i % 15)),
        avgOrderValue: 350 + (i % 400),
        loyaltyPoints: (i % 20) * 25,
        tier: i % 20 === 0 ? 'PLATINUM' : i % 10 === 0 ? 'GOLD' : i % 4 === 0 ? 'SILVER' : 'BRONZE',
        segment: i % 5 === 0 ? 'VIP' : i % 3 === 0 ? 'REGULAR' : 'OCCASIONAL',
        referralCode: `DM${i.toString(36).toUpperCase().padStart(6, '0')}`,
        smsOptIn: false,
        whatsappOptIn: false,
        createdAt: new Date(firstMs),
        updatedAt: new Date(lastMs),
      });
      if (tmp.encryptFieldsSync) tmp.encryptFieldsSync();
      docs.push(tmp.toObject());
    }
    await Customer.collection.insertMany(docs, { ordered: false });
  }

  console.log(`[Seed] Inserting ${numOrders.toLocaleString()} orders + invoices over ${daysSpan} days...`);
  const orderBatchSize = 5000;
  for (let start = 0; start < numOrders; start += orderBatchSize) {
    const end = Math.min(numOrders, start + orderBatchSize);
    const orderDocs: any[] = [];
    const invoiceDocs: any[] = [];
    const loyTxDocs: any[] = [];

    for (let i = start; i < end; i++) {
      const oid = new mongoose.Types.ObjectId();
      const isAnon = i % 5 === 0;
      const custIdx = i % numCustomers;
      const phone = isAnon ? undefined : customerPhones[custIdx];
      const cid = isAnon ? undefined : customerIds[custIdx];
      const branch = branches[i % branches.length];
      const waiter = staffUsers[i % staffUsers.length];
      const mi = menuItems[i % menuItems.length];
      const qty = 1 + (i % 3);
      const unitPrice = mi.variants[0].priceINR;
      const subtotal = unitPrice * qty;
      const disc = i % 25 === 0 ? 50 : 0;
      const gst = +((subtotal - disc) * 0.05).toFixed(2);
      const grandTotal = +(subtotal - disc + gst).toFixed(2);
      const createdAt = new Date(nowMs - ((i * 2654435761) % spanMs));
      const orderType = i % 3 === 0 ? 'DELIVERY' : i % 2 === 0 ? 'TAKEAWAY' : 'DINE_IN';

      orderDocs.push({
        _id: oid,
        restaurantId: rid,
        branchId: branch._id,
        tableNumber: orderType === 'TAKEAWAY' ? 'TAKEAWAY' : `T${(i % 20) + 1}`,
        waiterId: waiter._id,
        waiterName: waiter.name,
        isOnlineOrder: orderType === 'DELIVERY',
        ...(phone ? { customerPhone: phone, customerName: `Guest ${custIdx + 1}` } : {}),
        paymentMode: i % 2 === 0 ? 'UPI' : 'CASH',
        paymentStatus: 'PAID',
        items: [
          {
            menuItemId: mi._id,
            name: mi.name,
            quantity: qty,
            priceAtOrderTime: unitPrice,
            gstSlab: 5,
            sentToKitchen: true,
          },
        ],
        status: 'PAID',
        totalAmountINR: grandTotal,
        createdAt,
        updatedAt: createdAt,
      });

      invoiceDocs.push({
        restaurantId: rid,
        branchId: branch._id,
        orderId: oid,
        invoiceNumber: `DM-${i + 1}`,
        tableNumber: orderType === 'TAKEAWAY' ? 'TAKEAWAY' : `T${(i % 20) + 1}`,
        waiterName: waiter.name,
        orderType,
        lineItems: [
          {
            menuItemId: mi._id.toString(),
            name: mi.name,
            quantity: qty,
            unitPrice,
            gstSlab: 5,
            lineTotal: subtotal,
            hsnCode: '9963',
          },
        ],
        subtotalINR: subtotal,
        gstBreakup: [{ slab: 5, taxableAmount: subtotal - disc, cgst: +(gst / 2).toFixed(2), sgst: +(gst / 2).toFixed(2), total: gst }],
        totalGSTINR: gst,
        ...(disc > 0 ? { discount: { type: 'FLAT', value: disc, flatAmount: disc } } : {}),
        roundOff: 0,
        grandTotalINR: grandTotal,
        payments: [{ mode: i % 2 === 0 ? 'UPI' : 'CASH', amountINR: grandTotal }],
        paymentMode: i % 2 === 0 ? 'UPI' : 'CASH',
        amountPaidINR: grandTotal,
        ...(phone ? { customerPhone: phone, customerName: `Guest ${custIdx + 1}` } : {}),
        dailySequence: (i % 1000) + 1,
        ...(disc > 0
          ? { couponSnapshot: { couponId: coupon._id.toString(), name: coupon.name, code: coupon.code, type: 'FLAT', discountINR: disc, allocations: [] } }
          : {}),
        loyaltySnapshot: phone
          ? { engineVersion: '2.0.0', tier: 'BRONZE', pointsEarned: Math.floor(grandTotal * 0.1), pointsRedeemed: 0, redemptionDiscountINR: 0, tierDiscountINR: 0, earnBaseINR: grandTotal, rulesApplied: [] }
          : undefined,
        createdAt,
        updatedAt: createdAt,
      });

      if (cid && i % 4 === 0) {
        loyTxDocs.push({
          customerId: cid,
          restaurantId: rid,
          orderId: oid,
          type: 'EARNED',
          points: Math.max(1, Math.floor(grandTotal * 0.1)),
          balanceBefore: 0,
          balanceAfter: Math.max(1, Math.floor(grandTotal * 0.1)),
          description: 'Demo bill earn',
          createdAt,
          updatedAt: createdAt,
        });
      }
    }

    await Order.collection.insertMany(orderDocs, { ordered: false });
    await Invoice.collection.insertMany(invoiceDocs, { ordered: false });
    if (loyTxDocs.length > 0) {
      await LoyaltyTransaction.collection.insertMany(loyTxDocs, { ordered: false });
    }
  }

  // Seed a few CouponRedemptions & RewardVouchers so Offers endpoint has data
  await CouponRedemption.create({
    restaurantId: rid,
    couponId: coupon._id,
    code: coupon.code,
    customerId: customerIds[0],
    orderId: new mongoose.Types.ObjectId(),
    channel: 'POS',
    discountINR: 50,
    status: 'APPLIED',
    idempotencyKey: `demo-cr-${Date.now()}`,
  });
  await RewardVoucher.create({
    restaurantId: rid,
    customerId: customerIds[0],
    rewardId: reward._id,
    source: 'POINTS',
    code: `DMV${Date.now().toString().slice(-5)}`,
    status: 'USED',
    templateSnapshot: { name: 'Free Chai', kind: 'FLAT', value: 60, applicability: { categoryIds: [], menuItemIds: [] }, conditions: {} },
    costPoints: 100,
    issuedAt: new Date(),
    expiresAt: new Date(nowMs + 30 * 86_400_000),
    usedAt: new Date(),
    reservedDiscountINR: 60,
  });

  const elapsedSec = ((Date.now() - startedAt) / 1000).toFixed(2);
  console.log(`[Seed] Completed in ${elapsedSec}s: restaurantId=${rid.toString()}, customers=${numCustomers}, orders=${numOrders}`);
  return { restaurantId: rid.toString(), elapsedSec: Number(elapsedSec) };
}

async function main() {
  const uri = process.env.MONGODB_URI;
  if (!uri) {
    throw new Error('MONGODB_URI is required');
  }
  assertSafeDemoDatabaseName(uri);
  await mongoose.connect(uri);
  await seedAnalyticsDemoDataset();
  await mongoose.disconnect();
}

if (require.main === module) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
