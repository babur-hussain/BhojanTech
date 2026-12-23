import mongoose from 'mongoose';
import { AuditLog } from '../models/AuditLog';
import { CouponRedemption } from '../models/CouponRedemption';
import { Customer, computePhoneHash, decryptCustomerRecord } from '../models/Customer';
import { CustomerConsent } from '../models/CustomerConsent';
import { CustomerMetrics } from '../models/CustomerMetrics';
import { GiftCard } from '../models/GiftCard';
import { Invoice } from '../models/Invoice';
import { JourneyEnrollment } from '../models/JourneyEnrollment';
import { LoyaltyHold } from '../models/LoyaltyHold';
import { LoyaltyLot } from '../models/LoyaltyLot';
import { LoyaltyTransaction } from '../models/LoyaltyTransaction';
import { MessageLog } from '../models/MessageLog';
import { MessageSuppression } from '../models/MessageSuppression';
import { Order } from '../models/Order';
import { RewardVoucher } from '../models/RewardVoucher';
import { StampCard } from '../models/StampCard';
import { StampEntry } from '../models/StampEntry';
import { Wallet } from '../models/Wallet';
import { WalletBonusLot } from '../models/WalletBonusLot';
import { WalletHold } from '../models/WalletHold';
import { WalletRefundRequest } from '../models/WalletRefundRequest';
import { WalletTransaction } from '../models/WalletTransaction';
import { redis } from '../config/redis';
import { AppError } from '../utils/AppError';
import { computeWalletBalances, paiseToInr } from './walletService';

export const RETAINED_INVOICE_PII_FIELDS = [
  'Invoice.customerPhone',
  'Invoice.customerName',
  'Order.customerPhone',
  'Order.customerName',
  'GiftCard.recipient.phone',
  'GiftCard.purchaserPhone',
] as const;

async function invalidateInsightsCacheForRestaurant(restaurantId: string): Promise<void> {
  if (redis.status !== 'ready') return;
  try {
    const keys = await redis.keys(`insights:*:${restaurantId}:*`);
    if (keys.length > 0) await redis.del(...keys);
  } catch {
    // Non-fatal
  }
}

export async function exportCustomerData(params: {
  restaurantId: string;
  customerId: string;
  actorUserId: string;
  now?: Date;
}) {
  const { restaurantId, customerId, actorUserId, now = new Date() } = params;
  if (!mongoose.Types.ObjectId.isValid(customerId)) {
    throw new AppError('Invalid customer id', 400, 'INVALID_CUSTOMER_ID');
  }

  const rawCustomer = await Customer.findOne({ _id: customerId, restaurantId });
  if (!rawCustomer) {
    throw new AppError('Customer not found', 404, 'CUSTOMER_NOT_FOUND');
  }
  const customer = decryptCustomerRecord(rawCustomer)!;
  const decryptedPhone =
    !customer.isAnonymized && typeof customer.phone === 'string' && !customer.phone.startsWith('ANON_')
      ? customer.phone
      : '';
  const origPhoneHash = decryptedPhone ? computePhoneHash(decryptedPhone) : customer.phoneHash;

  const rid = new mongoose.Types.ObjectId(restaurantId);
  const cid = customer._id as mongoose.Types.ObjectId;

  const [
    consentsLedger,
    suppressions,
    loyaltyTransactions,
    loyaltyLots,
    vouchers,
    stampCards,
    stampEntries,
    walletDoc,
    walletLedger,
    walletBonusLots,
    giftCards,
    messageLogs,
    insightsMetrics,
  ] = await Promise.all([
    CustomerConsent.find({ restaurantId: rid, customerId: cid }).sort({ at: -1 }).lean(),
    origPhoneHash
      ? MessageSuppression.find({ restaurantId: rid, phoneHash: origPhoneHash })
          .select('channel reason note at -_id')
          .lean()
      : Promise.resolve([]),
    LoyaltyTransaction.find({ restaurantId: rid, customerId: cid }).sort({ createdAt: -1 }).lean(),
    LoyaltyLot.find({ restaurantId: rid, customerId: cid }).sort({ earnedAt: -1 }).lean(),
    RewardVoucher.find({ restaurantId: rid, customerId: cid }).sort({ issuedAt: -1 }).lean(),
    StampCard.find({ restaurantId: rid, customerId: cid }).sort({ startedAt: -1 }).lean(),
    StampEntry.find({ restaurantId: rid, customerId: cid }).sort({ createdAt: -1 }).lean(),
    Wallet.findOne({ restaurantId: rid, customerId: cid }).lean(),
    WalletTransaction.find({ restaurantId: rid, customerId: cid }).sort({ at: -1 }).lean(),
    WalletBonusLot.find({ restaurantId: rid, customerId: cid }).sort({ earnedAt: -1 }).lean(),
    GiftCard.find({
      restaurantId: rid,
      $or: [
        { purchaserCustomerId: cid },
        { redeemedByCustomerId: cid },
        ...(decryptedPhone ? [{ purchaserPhone: decryptedPhone }, { 'recipient.phone': decryptedPhone }] : []),
      ],
    })
      .select('-codeHash')
      .sort({ createdAt: -1 })
      .lean(),
    MessageLog.find({ restaurantId: rid, customerId: cid })
      .select('_id journeyKey campaignId channel category templateKey status sentAt deliveredAt failedReason createdAt')
      .sort({ createdAt: -1 })
      .lean(),
    CustomerMetrics.findOne({ restaurantId: rid, customerId: cid }).lean(),
  ]);

  const txOrderIds = Array.from(
    new Set(
      [...loyaltyTransactions, ...walletLedger]
        .map((t: any) => (t.orderId ? String(t.orderId) : null))
        .filter((id): id is string => Boolean(id && mongoose.Types.ObjectId.isValid(id)))
    )
  ).map((id) => new mongoose.Types.ObjectId(id));

  const orderFilter: any = { restaurantId: rid };
  if (decryptedPhone && txOrderIds.length > 0) {
    orderFilter.$or = [{ customerPhone: decryptedPhone }, { _id: { $in: txOrderIds } }];
  } else if (decryptedPhone) {
    orderFilter.customerPhone = decryptedPhone;
  } else if (txOrderIds.length > 0) {
    orderFilter._id = { $in: txOrderIds };
  } else {
    orderFilter._id = null; // match none
  }

  const invoiceFilter: any = { restaurantId: rid };
  if (decryptedPhone && txOrderIds.length > 0) {
    invoiceFilter.$or = [{ customerPhone: decryptedPhone }, { orderId: { $in: txOrderIds } }];
  } else if (decryptedPhone) {
    invoiceFilter.customerPhone = decryptedPhone;
  } else if (txOrderIds.length > 0) {
    invoiceFilter.orderId = { $in: txOrderIds };
  } else {
    invoiceFilter._id = null;
  }

  const [orders, invoices] = await Promise.all([
    Order.find(orderFilter)
      .select(
        '_id branchId isOnlineOrder paymentMode paymentStatus status totalAmountINR walletPaidINR requestedCouponCode requestedVoucherCode createdAt updatedAt'
      )
      .sort({ createdAt: -1 })
      .lean(),
    Invoice.find(invoiceFilter)
      .select(
        '_id invoiceNumber branchId orderId orderType subtotalINR totalGSTINR discount roundOff grandTotalINR paymentMode walletPaidINR loyaltySnapshot couponSnapshot voucherSnapshot createdAt'
      )
      .sort({ createdAt: -1 })
      .lean(),
  ]);

  const walletBalances = walletDoc
    ? computeWalletBalances(walletDoc as any)
    : { paid: 0, gift: 0, bonus: 0, held: 0, total: 0, available: 0 };

  const exportPayload = {
    exportedAt: now.toISOString(),
    restaurantId,
    customerId: cid.toString(),
    profile: {
      id: cid.toString(),
      name: customer.name,
      phone: customer.phone,
      email: customer.email || null,
      dob: customer.dob || null,
      birthdayMonth: customer.birthdayMonth || null,
      preferredLanguage: customer.preferredLanguage || null,
      tier: customer.tier,
      segment: customer.segment,
      totalVisits: customer.totalVisits,
      totalSpend: customer.totalSpend,
      avgOrderValue: customer.avgOrderValue,
      loyaltyPoints: customer.loyaltyPoints,
      heldPoints: customer.heldPoints,
      referralCode: customer.referralCode,
      referredBy: customer.referredBy || null,
      firstVisitDate: customer.firstVisitDate,
      lastVisitDate: customer.lastVisitDate,
      isAnonymized: Boolean(customer.isAnonymized),
      anonymizedAt: customer.anonymizedAt || null,
    },
    consentsLedger,
    suppressions,
    points: {
      transactions: loyaltyTransactions,
      lots: loyaltyLots,
    },
    vouchers,
    stampCards,
    stampEntries,
    wallet: {
      status: walletDoc?.status || 'ACTIVE',
      balancesINR: {
        paidINR: paiseToInr(walletBalances.paid),
        giftINR: paiseToInr(walletBalances.gift),
        bonusINR: paiseToInr(walletBalances.bonus),
        heldINR: paiseToInr(walletBalances.held),
        totalINR: paiseToInr(walletBalances.total),
        availableINR: paiseToInr(walletBalances.available),
      },
      ledger: walletLedger,
      bonusLots: walletBonusLots,
    },
    giftCards: giftCards.map((g: any) => ({
      id: g._id,
      faceValueINR: paiseToInr(g.faceValuePaise),
      balanceINR: paiseToInr(g.balancePaise),
      status: g.status,
      purchaseChannel: g.purchaseChannel,
      recipientName: g.recipient?.name,
      recipientPhoneLast4: g.recipient?.phoneLast4,
      expiresAt: g.expiresAt,
      redeemedAt: g.redeemedAt || null,
      createdAt: g.createdAt,
    })),
    ordersAndInvoicesSummary: {
      orders,
      invoices,
    },
    messageLogEntries: messageLogs,
    insightsMetrics: insightsMetrics || null,
  };

  await AuditLog.create({
    restaurantId: rid,
    actorUserId: new mongoose.Types.ObjectId(actorUserId),
    action: 'CUSTOMER_DATA_EXPORT',
    targetType: 'CUSTOMER',
    targetId: cid,
    metadata: {
      counts: {
        consents: consentsLedger.length,
        loyaltyTx: loyaltyTransactions.length,
        loyaltyLots: loyaltyLots.length,
        vouchers: vouchers.length,
        stampCards: stampCards.length,
        walletTx: walletLedger.length,
        giftCards: giftCards.length,
        orders: orders.length,
        invoices: invoices.length,
        messageLogs: messageLogs.length,
      },
    },
    at: now,
  });

  return exportPayload;
}

export async function anonymizeCustomerData(params: {
  restaurantId: string;
  customerId: string;
  actorUserId: string;
  reason: string;
  now?: Date;
}) {
  const { restaurantId, customerId, actorUserId, reason, now = new Date() } = params;
  if (!mongoose.Types.ObjectId.isValid(customerId)) {
    throw new AppError('Invalid customer id', 400, 'INVALID_CUSTOMER_ID');
  }

  const rawCustomer = await Customer.findOne({ _id: customerId, restaurantId });
  if (!rawCustomer) {
    throw new AppError('Customer not found', 404, 'CUSTOMER_NOT_FOUND');
  }
  const customer = decryptCustomerRecord(rawCustomer)!;
  const rid = new mongoose.Types.ObjectId(restaurantId);
  const cid = customer._id as mongoose.Types.ObjectId;

  // Idempotent return when already anonymized
  if (customer.isAnonymized) {
    await CustomerMetrics.deleteMany({ restaurantId: rid, customerId: cid });
    return {
      anonymized: true,
      alreadyAnonymized: true,
      customerId: cid.toString(),
      retainedInvoicePiiFields: [...RETAINED_INVOICE_PII_FIELDS],
    };
  }

  // Check blockers before mutating anything
  const [
    walletDoc,
    approvedOrPaidRefundExists,
    pendingRefundCount,
    openLoyaltyHolds,
    openWalletHolds,
    reservedVouchers,
    reservedCoupons,
    unpaidOrders,
  ] = await Promise.all([
    Wallet.findOne({ restaurantId: rid, customerId: cid }).lean(),
    WalletRefundRequest.exists({
      restaurantId: rid,
      customerId: cid,
      status: { $in: ['APPROVED', 'PAID'] },
    }),
    WalletRefundRequest.countDocuments({
      restaurantId: rid,
      customerId: cid,
      status: 'PENDING_APPROVAL',
    }),
    LoyaltyHold.countDocuments({ restaurantId: rid, customerId: cid, status: 'HELD' }),
    WalletHold.countDocuments({ restaurantId: rid, customerId: cid, status: 'HELD' }),
    RewardVoucher.countDocuments({ restaurantId: rid, customerId: cid, status: 'RESERVED' }),
    CouponRedemption.countDocuments({ restaurantId: rid, customerId: cid, status: 'RESERVED' }),
    customer.phone
      ? Order.countDocuments({
          restaurantId: rid,
          customerPhone: customer.phone,
          $or: [
            { status: { $nin: ['PAID', 'COMPLETED', 'CANCELLED'] } },
            { status: { $ne: 'CANCELLED' }, paymentStatus: 'PENDING' },
          ],
        })
      : Promise.resolve(0),
  ]);

  const blockers: string[] = [];
  const totalWalletPaise = walletDoc
    ? (walletDoc.paidPaise || 0) + (walletDoc.giftPaise || 0) + (walletDoc.bonusPaise || 0)
    : 0;
  const nonBonusWalletPaise = walletDoc ? (walletDoc.paidPaise || 0) + (walletDoc.giftPaise || 0) : 0;

  if (pendingRefundCount > 0) {
    blockers.push('Pending wallet refund request awaiting approval');
  }
  if (totalWalletPaise > 0) {
    const allowedViaApprovedRefund = Boolean(approvedOrPaidRefundExists) && nonBonusWalletPaise === 0;
    if (!allowedViaApprovedRefund) {
      blockers.push(`Non-zero wallet balance (${paiseToInr(totalWalletPaise).toFixed(2)}) without completed refund`);
    }
  }
  if (openLoyaltyHolds > 0 || openWalletHolds > 0 || reservedVouchers > 0 || reservedCoupons > 0) {
    blockers.push('Open holds or active offer reservations exist');
  }
  if (unpaidOrders > 0) {
    blockers.push('Unpaid or open orders exist');
  }

  if (blockers.length > 0) {
    throw new AppError(
      `Cannot anonymize customer: ${blockers.join('; ')}`,
      409,
      'ANONYMIZE_BLOCKED'
    );
  }

  // Capture original phone hash BEFORE overwriting phone on Customer
  const originalPhoneHash =
    customer.phone && !customer.phone.startsWith('ANON_')
      ? computePhoneHash(customer.phone)
      : customer.phoneHash;

  const shortTail = cid.toString().slice(-8).toUpperCase();
  const anonPhone = `ANON_${cid.toString()}`;
  const anonReferral = `ANON_${shortTail}`;

  // Suppress original phoneHash permanently across WHATSAPP and SMS so messaging never reaches it
  if (originalPhoneHash) {
    for (const channel of ['WHATSAPP', 'SMS'] as const) {
      await MessageSuppression.findOneAndUpdate(
        { restaurantId: rid, phoneHash: originalPhoneHash, channel },
        {
          $set: {
            reason: 'OPT_OUT',
            note: 'DPDP customer anonymisation',
            at: now,
          },
        },
        { upsert: true, new: true }
      );
    }
  }

  // Record WITHDRAWN consent audit rows & flip consent state
  const withdrawnPurposes = ['MARKETING', 'LOYALTY_UPDATES', 'TRANSACTIONAL'] as const;
  const withdrawnChannels = ['WHATSAPP', 'SMS'] as const;
  const consentRows: any[] = [];
  for (const channel of withdrawnChannels) {
    for (const purpose of withdrawnPurposes) {
      consentRows.push({
        restaurantId: rid,
        customerId: cid,
        channel,
        purpose,
        status: 'WITHDRAWN',
        source: 'ADMIN',
        noticeVersion: 'dpdp-erasure-v1',
        capturedByUserId: new mongoose.Types.ObjectId(actorUserId),
        at: now,
        note: 'DPDP anonymisation',
      });
    }
  }
  await CustomerConsent.insertMany(consentRows);

  // Cancel any scheduled journeys & remove derived insights metrics
  await Promise.all([
    JourneyEnrollment.updateMany(
      { restaurantId: rid, customerId: cid, status: 'SCHEDULED' },
      { $set: { status: 'CANCELLED', reasonCode: 'ANONYMIZED' } }
    ),
    CustomerMetrics.deleteMany({ restaurantId: rid, customerId: cid }),
  ]);

  // Overwrite PII on Customer document via save() so mongoose-field-encryption encrypts the pseudonym cleanly
  customer.name = 'Anonymized Customer';
  customer.phone = anonPhone;
  customer.phoneHash = computePhoneHash(anonPhone);
  customer.phoneLast4 = '0000';
  customer.referralCode = anonReferral;
  customer.referredBy = undefined;
  customer.email = undefined;
  customer.dob = undefined;
  customer.birthdayMonth = undefined;
  customer.favoriteItems = [];
  customer.preferredLanguage = undefined;
  customer.notes = '';
  customer.otp = undefined;
  customer.otpExpiresAt = undefined;
  customer.smsOptIn = false;
  customer.whatsappOptIn = false;
  customer.consentState = {
    WHATSAPP: {
      MARKETING: 'WITHDRAWN',
      LOYALTY_UPDATES: 'WITHDRAWN',
      TRANSACTIONAL: 'WITHDRAWN',
      updatedAt: now,
    },
    SMS: {
      MARKETING: 'WITHDRAWN',
      LOYALTY_UPDATES: 'WITHDRAWN',
      TRANSACTIONAL: 'WITHDRAWN',
      updatedAt: now,
    },
  };
  customer.isAnonymized = true;
  customer.anonymizedAt = now;
  await customer.save();

  await AuditLog.create({
    restaurantId: rid,
    actorUserId: new mongoose.Types.ObjectId(actorUserId),
    action: 'CUSTOMER_ANONYMIZED',
    targetType: 'CUSTOMER',
    targetId: cid,
    metadata: {
      reason: reason.trim().slice(0, 300),
      retainedInvoicePiiFields: [...RETAINED_INVOICE_PII_FIELDS],
    },
    at: now,
  });

  await invalidateInsightsCacheForRestaurant(restaurantId);

  return {
    anonymized: true,
    alreadyAnonymized: false,
    customerId: cid.toString(),
    retainedInvoicePiiFields: [...RETAINED_INVOICE_PII_FIELDS],
  };
}
