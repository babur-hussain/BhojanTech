import { Response } from 'express';
import mongoose from 'mongoose';
import crypto from 'crypto';
import { razorpay } from '../config/razorpay';
import { AuthRequest } from '../middleware/auth.middleware';
import { Order } from '../models/Order';
import { Table } from '../models/Table';
import { Invoice } from '../models/Invoice';
import { InvoiceSequence } from '../models/InvoiceSequence';
import { Branch } from '../models/Branch';
import { Restaurant } from '../models/Restaurant';
import { MenuItem } from '../models/MenuItem';
import { MenuCategory } from '../models/MenuCategory';
import { KOT } from '../models/KOT';
import { buildLineItems, computeGSTBreakup, generateInvoiceNumber } from '../utils/gst';
import { amountInWords } from '../utils/numberToWords';
import { io } from '../index';
import { getBaseQuery, getCreateBranchId } from '../utils/queryHelpers';
import { getISTDateISO, getISTDayRange } from '../utils/istDate';
import { clearAnalyticsCache } from './analytics.controller';
import { Customer } from '../models/Customer';
import {
  compensateRedemptionDebit,
  validateRedemptionRequest,
  getOrInitSettings,
  resolveTier,
  applyTierDiscount,
} from '../services/loyaltyService';
import {
  commit as commitLoyalty,
  consumeLotsFIFO,
  evaluate as evaluateLoyalty,
  recomputeForInvoice,
} from '../services/loyaltyEngine';
import { startLoyaltyEventWorker } from '../services/loyaltyEngine/events';
import { Feedback } from '../models/Feedback';
import { RetailItem } from '../models/RetailItem';
import { sendInvoiceWA } from '../services/whatsappService';
import { createLedgerEntry } from './customerLedger.controller';
import { buildSignedInvoicePdfUrl, verifyHmacSignature } from '../utils/security';
import { resolveCatalogItems, validateManualDiscount } from '../utils/pricing';
import { AppError } from '../utils/AppError';
import { runInTransaction } from '../utils/transaction';
import { withIdempotency } from '../utils/idempotency';

/**
 * Records matching DEBIT (Invoice) and CREDIT (Payment) entries in the customer ledger.
 * Shared across `processPayment` and `createDirectBill`; non-fatal on ledger failure.
 */
async function recordInvoiceLedgerEntries(params: {
  restaurantId: string;
  branchId?: string;
  staffId: string;
  staffName: string;
  customerPhone?: string;
  invoice: any;
}) {
  const { restaurantId, branchId, staffId, staffName, customerPhone, invoice } = params;
  if (!customerPhone || !invoice) return;
  try {
    const ledgerCustomer = await Customer.findByPhone(restaurantId, customerPhone);
    if (!ledgerCustomer) return;
    const custId = ledgerCustomer._id.toString();

    await createLedgerEntry({
      restaurantId,
      branchId,
      customerId: custId,
      type: 'INVOICE',
      direction: 'DEBIT',
      amountINR: invoice.grandTotalINR,
      referenceType: 'Invoice',
      referenceId: invoice._id.toString(),
      invoiceNumber: invoice.invoiceNumber,
      notes: `Invoice ${invoice.invoiceNumber}`,
      createdBy: staffId,
      createdByName: staffName,
    });

    await createLedgerEntry({
      restaurantId,
      branchId,
      customerId: custId,
      type: 'PAYMENT',
      direction: 'CREDIT',
      amountINR: invoice.amountPaidINR,
      referenceType: 'Invoice',
      referenceId: invoice._id.toString(),
      invoiceNumber: invoice.invoiceNumber,
      paymentMode: invoice.paymentMode,
      notes: `Payment for ${invoice.invoiceNumber} via ${invoice.paymentMode}`,
      createdBy: staffId,
      createdByName: staffName,
    });
  } catch (ledgerErr) {
    console.error('[Ledger] Error auto-creating ledger entries:', ledgerErr);
  }
}

export const getInvoice = async (req: AuthRequest, res: Response) => {
  try {
    const { id } = req.params;
    const invoice = await Invoice.findOne({ _id: id, restaurantId: req.user!.restaurantId });
    if (!invoice) return res.status(404).json({ error: 'Invoice not found' });
    const order = await Order.findOne({ _id: invoice.orderId, restaurantId: req.user!.restaurantId });
    return res.json({ invoice, order });
  } catch (error) {
    return res.status(500).json({ error: 'Server error' });
  }
};
// Razorpay instance imported from shared config (config/razorpay.ts)

// ─── Preview Bill (before payment) ─────────────────────────────────────────

export const previewBill = async (req: AuthRequest, res: Response) => {
  try {
    const { orderId } = req.params;
    const order = await Order.findOne({ _id: orderId, restaurantId: req.user!.restaurantId });
    if (!order) return res.status(404).json({ error: 'Order not found' });

    // Enrich items with gstSlab
    // Priority: stored order item gstSlab > MenuItem lookup > default 5%
    const menuItemIds = order.items
      .map(i => i.menuItemId)
      .filter(id => id && id.toString() !== '000000000000000000000000');
    const menuItems = menuItemIds.length > 0
      ? await MenuItem.find({ _id: { $in: menuItemIds } })
      : [];

    const enrichedItems = order.items.map(i => {
      const mi = menuItems.find(m => m._id.toString() === i.menuItemId?.toString());
      return {
        ...(i as any).toObject(),
        gstSlab: (i as any).gstSlab ?? mi?.gstSlab ?? 0,  // stored gstSlab wins
        hindiName: mi?.hindiName,
      };
    });

    const lineItems = buildLineItems(enrichedItems as any);
    const subtotal = +lineItems.reduce((s, l) => s + l.lineTotal, 0).toFixed(2); // GST-inclusive total
    const gstBreakup = computeGSTBreakup(lineItems);
    const totalGST = +gstBreakup.reduce((s, g) => s + g.cgst + g.sgst, 0).toFixed(2);
    // Item prices in BhojanTech are GST-inclusive (computeGSTBreakup extracts tax reverse-inclusively)
    const grandTotalRaw = subtotal;
    const rounded = Math.round(grandTotalRaw);
    const roundOff = +(rounded - grandTotalRaw).toFixed(2);

    const previewPhone = (typeof req.query.phone === 'string' && req.query.phone.trim()) || order.customerPhone;
    const engineLines = order.items.map((i: any) => {
      const mi = menuItems.find((m) => m._id.toString() === i.menuItemId?.toString());
      return {
        menuItemId: i.menuItemId?.toString(),
        categoryId: mi?.categoryId?.toString(),
        name: i.name,
        quantity: i.quantity,
        lineTotalINR: +(i.priceAtOrderTime * i.quantity).toFixed(2),
      };
    });

    const evalRes = await evaluateLoyalty({
      restaurantId: req.user!.restaurantId as string,
      branchId: order.branchId?.toString(),
      customer: previewPhone ? { phone: previewPhone } : undefined,
      channel: order.isOnlineOrder ? 'ONLINE' : 'POS',
      orderType: order.tableNumber === 'TAKEAWAY' ? 'TAKEAWAY' : 'DINE_IN',
      lines: engineLines,
      subtotalINR: subtotal,
      discountsINR: 0,
      taxINR: totalGST,
      grandTotalINR: rounded,
      at: new Date(),
    });

    return res.json({
      order,
      lineItems,
      subtotalINR: subtotal,
      gstBreakup,
      totalGSTINR: totalGST,
      grandTotalINR: rounded,
      roundOff,
      earnPreview: evalRes.earnPreview,
      maxRedeemablePoints: evalRes.maxRedeemablePoints,
      expiringSoon: evalRes.expiringSoon,
      loyaltyRulesApplied: evalRes.earnPreview.breakdown,
    });
  } catch (err) {
    return res.status(500).json({ error: 'Server error' });
  }
};

// ─── Create Razorpay Order ──────────────────────────────────────────────────

export const createRazorpayOrder = async (req: AuthRequest, res: Response) => {
  try {
    if (!razorpay) {
      return res.status(500).json({ error: 'Razorpay is not configured. Set RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET.' });
    }
    const { orderId, amountINR } = req.body;
    let verifiedAmountINR = Number(amountINR);

    if (orderId && mongoose.Types.ObjectId.isValid(orderId)) {
      const order = await Order.findOne({ _id: orderId, restaurantId: req.user!.restaurantId }).lean();
      if (!order) return res.status(404).json({ error: 'Order not found' });
      verifiedAmountINR = Number(order.totalAmountINR);
    }
    if (!Number.isFinite(verifiedAmountINR) || verifiedAmountINR <= 0) {
      return res.status(400).json({ error: 'Positive payment amount is required' });
    }

    const rpOrder = await razorpay.orders.create({
      amount: Math.round(verifiedAmountINR * 100), // paise
      currency: 'INR',
      receipt: `rcpt_${Date.now()}`,
      notes: orderId ? { order_id: String(orderId) } : undefined,
    });
    return res.json({ razorpayOrderId: rpOrder.id, amount: rpOrder.amount });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: 'Failed to create Razorpay order' });
  }
};

// ─── Customer lookup for billing screen ──────────────────────────────────────

export const billingCustomerLookup = async (req: AuthRequest, res: Response) => {
  try {
    const { phone } = req.params;
    const restaurantId = req.user!.restaurantId as string;
    const settings = await getOrInitSettings(restaurantId);

    const customer = await Customer.findByPhone(restaurantId, phone);
    if (!customer) return res.status(404).json({ found: false });

    // Resolve tier config for discount preview (disabled when isEnabled is false)
    const isLoyaltyEnabled = settings.isEnabled !== false;
    const tierConfig = isLoyaltyEnabled ? resolveTier(customer.totalSpend, settings.tiers) : undefined;
    const lastOrder = await Order.findOne({
      restaurantId,
      customerPhone: phone,
      status: { $in: ['PAID', 'COMPLETED'] },
      paymentStatus: 'PAID',
    })
      .sort({ createdAt: -1 })
      .select('items createdAt');

    const subtotalHint = Number(req.query.subtotalINR || 0);
    const evalRes = await evaluateLoyalty({
      restaurantId,
      customer: { id: customer._id.toString(), phone: customer.phone },
      channel: 'POS',
      orderType: 'DINE_IN',
      lines: [],
      subtotalINR: Number.isFinite(subtotalHint) && subtotalHint > 0 ? subtotalHint : 0,
      discountsINR: 0,
      taxINR: 0,
      grandTotalINR: Number.isFinite(subtotalHint) && subtotalHint > 0 ? subtotalHint : 0,
      at: new Date(),
    });

    return res.json({
      found: true,
      customer: {
        _id: customer._id,
        name: customer.name,
        phone: customer.phone,
        dob: customer.dob,
        tier: customer.tier,
        segment: customer.segment,
        loyaltyPoints: customer.loyaltyPoints,
        heldPoints: customer.heldPoints || 0,
        availablePoints: evalRes.availableBalance ?? Math.max(0, (customer.loyaltyPoints || 0) - (customer.heldPoints || 0)),
        tierValidUntil: customer.tierValidUntil || null,
        totalVisits: customer.totalVisits,
        totalSpend: customer.totalSpend,
        notes: customer.notes,
      },
      isLoyaltyEnabled,
      tierMode: evalRes.tierMode || settings.tierMode || 'LIFETIME',
      tierValidUntil: evalRes.tierValidUntil || customer.tierValidUntil || null,
      ...(evalRes.spendNeededToRetain !== undefined ? { spendNeededToRetain: evalRes.spendNeededToRetain } : {}),
      tierDiscountPercent: evalRes.tier?.discountPercent ?? tierConfig?.discountPercent ?? 0,
      tierPerks: evalRes.tier?.perks ?? tierConfig?.perks ?? [],
      pointsPerRupeeRedemption: settings.pointsPerRupeeRedemption,
      minimumRedemptionPoints: settings.minimumRedemptionPoints,
      maxRedemptionPercent: settings.maxRedemptionPercent ?? 100,
      redemptionValuePerPoint: +(1 / settings.pointsPerRupeeRedemption).toFixed(4),
      maxRedeemablePoints: evalRes.maxRedeemablePoints,
      earnPreview: evalRes.earnPreview,
      expiringSoon: evalRes.expiringSoon,
      loyaltyRulesApplied: evalRes.earnPreview.breakdown,
      lastOrdered: lastOrder?.items.map((i) => i.name).join(', ') || '',
    });
  } catch (err) {
    return res.status(500).json({ error: 'Server error' });
  }
};

// ─── Generate Bill (No payment yet, just lock order) ─────────────────────────
export const generateBill = async (req: AuthRequest, res: Response) => {
  try {
    const { orderId } = req.params;
    const { customerPhone, customerName, customerDob } = req.body;
    const restaurantId = req.user!.restaurantId;

    const order = await Order.findOne({ _id: orderId, restaurantId });
    if (!order) return res.status(404).json({ error: 'Order not found' });
    if (order.status !== 'OPEN') return res.status(400).json({ error: 'Order is not open' });

    if (!customerPhone || !customerName) {
      return res.status(400).json({ error: 'Customer mobile number and name are required' });
    }

    if (customerPhone) {
      order.customerPhone = customerPhone;
      
      // Upsert basic customer info without affecting loyalty points
      let customer = await Customer.findByPhone(restaurantId, customerPhone);
      if (!customer) {
        let referralCode = crypto.randomBytes(4).toString('hex').toUpperCase();
        while (await Customer.findOne({ referralCode })) {
            referralCode = crypto.randomBytes(4).toString('hex').toUpperCase();
        }
        customer = await Customer.create({
          restaurantId,
          phone: customerPhone,
          name: customerName || 'Guest',
          firstVisitDate: new Date(),
          lastVisitDate: new Date(),
          referralCode,
          tier: 'BRONZE',
        });
      } else if (customerName) {
        customer.name = customerName;
      }
      
      if (customerDob) {
         customer.dob = new Date(customerDob);
         customer.birthdayMonth = customer.dob.getMonth() + 1;
      } else if (customerDob === null) {
         customer.dob = undefined;
         customer.birthdayMonth = undefined;
      }
      
      await customer.save();
    }

    order.status = 'BILLED';
    await order.save();
    await clearAnalyticsCache(restaurantId);

    // Notify Waiter/Customer via Socket.io
    io.to(`restaurant_${restaurantId}_branch_${req.user!.branchId}`).emit('order_update', { type: 'BILL_GENERATED', order });
    io.to(`restaurant_${restaurantId}_branch_${req.user!.branchId}`).emit('bill_requested', { tableNumber: order.tableNumber, orderId: order._id });
    
    io.to(`order_${order._id}`).emit('order_update', { type: 'BILL_GENERATED', order });

    return res.json({ message: 'Bill generated successfully', order });
  } catch (err) {
    return res.status(500).json({ error: 'Server error' });
  }
};

// ─── Process Payment & Generate Invoice ─────────────────────────────────────

export const processPayment = async (req: AuthRequest, res: Response) => {
  try {
    const {
      orderId,
      orderType = 'DINE_IN',
      discount,
      payments,           // PaymentSplit[]
      paymentMode,
      amountPaidINR,
      customerPhone,
      customerName,
      customerDob,
      sendWhatsApp = true,
      sendToKitchen = false,
      referralCode,
      redeemPoints: pointsToRedeem,
      applyTierDiscount: shouldApplyTierDiscount = false, // only apply tier discount when explicitly requested
      razorpayOrderId,
      razorpayPaymentId,
      retailItems = [],    // [{ _id, quantity }]
      additionalMenuItems = [], // [{ menuItemId, name, variantName, quantity, priceAtOrderTime, gstSlab }]
    } = req.body;

    const restaurantId = req.user!.restaurantId;

    const [order, restaurant] = await Promise.all([
      Order.findOne({ _id: orderId, restaurantId }),
      Restaurant.findOne({ _id: restaurantId }),
    ]);

    if (!order) return res.status(404).json({ error: 'Order not found' });
    // Allow CANCELLED but nothing else outside the normal flow
    if (order.status === 'CANCELLED') return res.status(400).json({ error: 'Order is cancelled' });

    if (!customerPhone || !customerName) {
      return res.status(400).json({ error: 'Customer mobile number and name are required' });
    }

    // If already settled (PAID or COMPLETED with PAID paymentStatus), return the most-recent invoice idempotently
    if (order.status === 'PAID' || (order.status === 'COMPLETED' && order.paymentStatus === 'PAID')) {
      const existingInvoice = await Invoice.findOne({ orderId: order._id }).sort({ createdAt: -1 });
      if (existingInvoice) {
        return res.status(200).json({ invoice: existingInvoice });
      }
      // Edge case: paid flag set without invoice — fall through only if status is PAID
    }
    if (order.status === 'COMPLETED') {
      return res.status(400).json({ error: 'Order is already closed' });
    }

    // Enrich items
    // Priority: stored order item gstSlab > MenuItem lookup > default 5%
    const menuItemIds2 = order.items
      .map(i => i.menuItemId)
      .filter(id => id && id.toString() !== '000000000000000000000000');
    const menuItemDocs = menuItemIds2.length > 0
      ? await MenuItem.find({ _id: { $in: menuItemIds2 } })
      : [];

    const enrichedItems = order.items.map(i => {
      const mi = menuItemDocs.find(m => m._id.toString() === i.menuItemId?.toString());
      return { ...(i as any).toObject(), gstSlab: (i as any).gstSlab ?? mi?.gstSlab ?? 0, hindiName: mi?.hindiName };
    });

    const lineItems = buildLineItems(enrichedItems as any);

    // ─ Retail items ──────────────────────────────────────────────────────────
    let retailLineItems: any[] = [];
    if (retailItems && retailItems.length > 0) {
      const retailIds = retailItems.map((r: any) => r._id);
      const retailDocs = await RetailItem.find({ _id: { $in: retailIds }, restaurantId });
      retailLineItems = retailItems.map((r: any) => {
        const doc = retailDocs.find((d: any) => d._id.toString() === r._id);
        if (!doc) return null;
        const qty = Math.floor(Number(r.quantity));
        if (!Number.isFinite(qty) || qty < 1) {
          throw new AppError(`Invalid quantity for retail item ${doc.name}`, 400, 'INVALID_QUANTITY');
        }
        const lineTotal = +(doc.priceINR * qty).toFixed(2);
        return {
          name: doc.name,
          variantName: undefined,
          quantity: qty,
          unitPrice: doc.priceINR,
          gstSlab: doc.gstSlab,
          lineTotal,
          hsnCode: '',
        };
      }).filter(Boolean);
    }

    // ─ Additional Menu items (added at billing) ──────────────────────────────
    let additionalMenuLineItems: any[] = [];
    if (additionalMenuItems && additionalMenuItems.length > 0) {
      const resolvedAdditional = await resolveCatalogItems(
        restaurantId!,
        order.branchId?.toString() || req.user!.branchId,
        additionalMenuItems,
        { allowCustomItems: true, defaultSentToKitchen: false }
      );

      additionalMenuLineItems = resolvedAdditional.map((m) => ({
        name: m.name,
        hindiName: m.hindiName,
        variantName: m.variantName,
        quantity: m.quantity,
        unitPrice: m.priceAtOrderTime,
        gstSlab: m.gstSlab,
        lineTotal: +(m.priceAtOrderTime * m.quantity).toFixed(2),
        hsnCode: '',
      }));

      order.items.push(...(resolvedAdditional as any));
      order.totalAmountINR = +(
        order.totalAmountINR +
        resolvedAdditional.reduce((sum, i) => sum + i.priceAtOrderTime * i.quantity, 0)
      ).toFixed(2);
    }

    const allLineItems = [...lineItems, ...retailLineItems, ...additionalMenuLineItems];
    const subtotal = +allLineItems.reduce((s: number, l: any) => s + l.lineTotal, 0).toFixed(2);

    // ─ Loyalty settings & customer ─────────────────────────────────────────
    const loyaltySettings = await getOrInitSettings(restaurantId as string);
    const isLoyaltyEnabled = loyaltySettings.isEnabled !== false;
    let loyaltyCustomer: any = null;
    let tierDiscountINR = 0;
    let loyaltyRedemptionDiscount = 0;

    if (customerPhone) {
      loyaltyCustomer = await Customer.findByPhone(restaurantId, customerPhone);
      if (loyaltyCustomer && isLoyaltyEnabled && shouldApplyTierDiscount) {
        const tierConfig = resolveTier(loyaltyCustomer.totalSpend, loyaltySettings.tiers);
        tierDiscountINR = applyTierDiscount(subtotal, tierConfig, loyaltySettings);
      }
    }

    // Discount (manual staff discount + optional tier/loyalty discounts)
    const manualDiscountINR = validateManualDiscount(req, discount, subtotal);
    const billAfterOtherDiscountsINR = Math.max(0, +(subtotal - tierDiscountINR - manualDiscountINR).toFixed(2));

    if (pointsToRedeem && pointsToRedeem > 0) {
      if (!isLoyaltyEnabled) {
        return res.status(400).json({ error: 'Loyalty program is currently disabled' });
      }
      if (loyaltySettings.tierDiscountStacksWithPoints === false && tierDiscountINR > 0) {
        return res.status(400).json({ error: 'Tier discount cannot be combined with points redemption' });
      }
      if (!loyaltyCustomer) {
        return res.status(400).json({ error: 'Customer not found for loyalty redemption' });
      }
      const availableBalance = Math.max(0, (loyaltyCustomer.loyaltyPoints || 0) - (loyaltyCustomer.heldPoints || 0));
      const validation = validateRedemptionRequest({
        pointsToRedeem: Number(pointsToRedeem),
        customerBalance: availableBalance,
        billAfterOtherDiscountsINR,
        settings: loyaltySettings,
      });
      if ('error' in validation) {
        return res.status(400).json({
          error: validation.error,
          ...(validation.maxAllowedPoints !== undefined
            ? { maxAllowedPoints: validation.maxAllowedPoints }
            : {}),
        });
      }
      loyaltyRedemptionDiscount = validation.discountINR;
    }

    const flatDiscount = Math.min(subtotal, +(tierDiscountINR + loyaltyRedemptionDiscount + manualDiscountINR).toFixed(2));

    const allSubtotal = subtotal;

    const gstBreakup = computeGSTBreakup(allLineItems as any, flatDiscount);
    const totalGST = +gstBreakup.reduce((s, g) => s + g.cgst + g.sgst, 0).toFixed(2);
    const raw = Math.max(0, allSubtotal - flatDiscount);
    const rounded = Math.round(raw);
    const roundOff = +(rounded - raw).toFixed(2);
    const grandTotal = rounded;

    const effectiveBranchId = order.branchId?.toString() || req.user!.branchId;
    let branchPrefix: string | undefined;
    if (effectiveBranchId) {
      const branch = await Branch.findById(effectiveBranchId).select('invoicePrefix').lean() as any;
      branchPrefix = branch?.invoicePrefix;
    }

    let redeemedNewBalance: number | undefined;
    const invoice = await runInTransaction(async (session) => {
      const sessionOpt = session ? { session } : {};
      let standaloneDebited = false;

      // Debit loyalty redemption inside the transaction via FIFO lots (or before writes with compensation on standalone Mongo)
      if (pointsToRedeem && loyaltyRedemptionDiscount > 0 && loyaltyCustomer) {
        const redeemRes = await consumeLotsFIFO({
          customerId: loyaltyCustomer._id.toString(),
          restaurantId: restaurantId as string,
          pointsToRedeem: Number(pointsToRedeem),
          pointsPerRupeeRedemption: loyaltySettings.pointsPerRupeeRedemption,
          expiryMonths: loyaltySettings.expiryMonths,
          orderId: (order._id as any).toString(),
          idempotencyKey: `redeem:${(order._id as any).toString()}`,
          session,
        });
        if ('error' in redeemRes) {
          throw new AppError(redeemRes.error, 400, 'REDEMPTION_FAILED');
        }
        redeemedNewBalance = redeemRes.newBalance;
        if (!session) standaloneDebited = true;
      }

      try {
        // Atomically deduct retail stock (prevents negative stock & rolls back on error)
        if (retailItems && retailItems.length > 0) {
          for (const r of retailItems) {
            const qty = Math.floor(Number(r.quantity));
            const updated = await RetailItem.findOneAndUpdate(
              { _id: r._id, restaurantId, stock: { $gte: qty } },
              { $inc: { stock: -qty } },
              { new: true, ...sessionOpt }
            );
            if (!updated) {
              throw new AppError('Insufficient retail stock for checkout item', 400, 'INSUFFICIENT_STOCK');
            }
          }
        }

        for (const item of order.items) {
          if ((item as any).isRetailItem && (item as any).retailItemId) {
            const updated = await RetailItem.findOneAndUpdate(
              { _id: (item as any).retailItemId, restaurantId, stock: { $gte: item.quantity } },
              { $inc: { stock: -item.quantity } },
              { new: true, ...sessionOpt }
            );
            if (!updated) {
              throw new AppError(`Insufficient stock for ${item.name}`, 400, 'INSUFFICIENT_STOCK');
            }
          }
        }

        let createdInvoice: any = null;
        let attempts = 0;
        const maxAttempts = 10;
        let finalError = null;

        while (attempts < maxAttempts && !createdInvoice) {
          try {
            attempts++;
            const sequenceBranchId = branchPrefix ? effectiveBranchId : undefined;
            const seq = await (InvoiceSequence as any).getNextSequence(
              new mongoose.Types.ObjectId(restaurantId as string),
              sequenceBranchId ? new mongoose.Types.ObjectId(sequenceBranchId as string) : undefined
            );

            const invoiceNumber = generateInvoiceNumber(seq, branchPrefix);
            const { english: totalInWords, hindi: totalInWordHindi } = amountInWords(grandTotal);

            const [doc] = await Invoice.create(
              [{
                invoiceNumber,
                restaurantId,
                branchId: effectiveBranchId || undefined,
                orderId: order._id,
                tableNumber: order.tableNumber || 'DIRECT',
                waiterName: order.waiterName || req.user!.name || 'Staff',
                orderType,
                lineItems: allLineItems,
                subtotalINR: allSubtotal,
                gstBreakup,
                totalGSTINR: totalGST,
                discount: flatDiscount > 0
                  ? {
                      type: discount?.type || 'FLAT',
                      value: discount?.value || flatDiscount,
                      flatAmount: flatDiscount,
                      approvedBy: discount?.approvedBy || (tierDiscountINR > 0 ? 'LOYALTY_TIER' : 'SYSTEM'),
                    }
                  : undefined,
                roundOff,
                grandTotalINR: grandTotal,
                payments: payments ?? [{ mode: paymentMode, amountINR: grandTotal }],
                paymentMode,
                amountPaidINR: amountPaidINR ?? grandTotal,
                changeINR: Math.max(0, (amountPaidINR ?? grandTotal) - grandTotal),
                totalInWords,
                totalInWordHindi,
                razorpayOrderId,
                razorpayPaymentId,
                customerPhone,
                customerName,
                dailySequence: seq,
              }],
              session ? { session } : undefined
            );
            createdInvoice = doc;
          } catch (err: any) {
            if (err.code === 11000) {
              const dup = await Invoice.findOne({ orderId: order._id }).sort({ createdAt: -1 }).session(session || null);
              if (dup) {
                createdInvoice = dup;
                break;
              }
              finalError = err;
            } else {
              throw err;
            }
          }
        }

        if (!createdInvoice) {
          throw finalError || new Error('Failed to generate a unique invoice number after multiple attempts.');
        }

        // Update order & table status inside the same transaction
        order.status = 'COMPLETED';
        order.paymentStatus = 'PAID';
        if (customerPhone) {
          order.customerPhone = customerPhone;
          if (customerName) order.customerName = customerName;
        }
        await order.save(sessionOpt);

        await Table.findOneAndUpdate(
          { currentOrderId: order._id, restaurantId },
          { status: 'AVAILABLE', currentOrderId: null, seatedAt: null },
          sessionOpt
        );

        return createdInvoice;
      } catch (txErr) {
        if (standaloneDebited && loyaltyCustomer) {
          await compensateRedemptionDebit({
            customerId: loyaltyCustomer._id.toString(),
            restaurantId: restaurantId as string,
            points: Number(pointsToRedeem),
            orderId: (order._id as any).toString(),
          }).catch((compErr) => console.error('[Loyalty] Compensating credit failed:', compErr));
        }
        throw txErr;
      }
    });

    // ─ Loyalty: commit via LoyaltyEngine (after commit, non-fatal & idempotent) ─────
    let loyaltyInfo: any = null;
    if (customerPhone && grandTotal > 0) {
      try {
        const engineLines = order.items
          .filter((i) => i.menuItemId && i.menuItemId.toString() !== '000000000000000000000000')
          .map((i: any) => {
            const mi = menuItemDocs.find((m) => m._id.toString() === i.menuItemId?.toString());
            return {
              menuItemId: i.menuItemId!.toString(),
              categoryId: mi?.categoryId?.toString(),
              name: i.name,
              quantity: i.quantity,
              lineTotalINR: +(i.priceAtOrderTime * i.quantity).toFixed(2),
            };
          });

        const snap = await commitLoyalty({
          restaurantId: restaurantId as string,
          branchId: effectiveBranchId,
          customer: { phone: customerPhone },
          customerName: customerName || order.customerName || 'Guest',
          customerDob: customerDob === null ? null : (customerDob ? new Date(customerDob) : undefined),
          referredByCode: referralCode,
          orderId: (order._id as any).toString(),
          channel: order.isOnlineOrder ? 'ONLINE' : 'POS',
          orderType: (orderType as any) || 'DINE_IN',
          lines: engineLines,
          subtotalINR: allSubtotal,
          discountsINR: flatDiscount,
          taxINR: totalGST,
          grandTotalINR: grandTotal,
          requestedRedeemPoints: Number(pointsToRedeem || 0),
          at: new Date(),
          applyTierDiscount: shouldApplyTierDiscount,
          skipRedemption: true,
        });

        snap.pointsRedeemed = pointsToRedeem ? Number(pointsToRedeem) : 0;
        snap.redemptionDiscountINR = loyaltyRedemptionDiscount;
        snap.tierDiscountINR = tierDiscountINR;
        await Invoice.updateOne({ _id: invoice._id }, { $set: { loyaltySnapshot: snap } });

        loyaltyInfo = {
          customerId: snap.customerId,
          customerName: snap.customerName,
          tier: snap.tier,
          pointsEarned: snap.pointsEarned,
          pointsRedeemed: snap.pointsRedeemed,
          newBalance: loyaltySettings.isEnabled !== false ? snap.newBalance : (redeemedNewBalance ?? snap.newBalance),
          tierDiscountINR,
          loyaltyRedemptionDiscountINR: loyaltyRedemptionDiscount,
        };

        // Schedule feedback SMS (30-min delay via async setTimeout — in production use Bull queue)
        if (snap.customerId && loyaltySettings.msg91AuthKey) {
          const custDoc = await Customer.findById(snap.customerId).select('smsOptIn').lean();
          if (custDoc?.smsOptIn) {
            await Feedback.create({
              customerId: snap.customerId,
              restaurantId,
              branchId: req.user!.branchId,
              orderId: order._id,
              invoiceId: invoice._id,
              phone: customerPhone,
              feedbackSentAt: new Date(Date.now() + 30 * 60 * 1000),
            });
          }
        }
      } catch (loyaltyErr) {
        console.error('[Loyalty] Error processing loyalty:', loyaltyErr);
        // Non-fatal — don't fail the billing
      }
    }

    // Emit real-time events
    await clearAnalyticsCache(restaurantId);
    const emitBranchId = effectiveBranchId;
    const emitRoom = emitBranchId
      ? `restaurant_${restaurantId}_branch_${emitBranchId}`
      : `restaurant_${restaurantId}`;
    io.to(emitRoom).emit('table_update', {
      type: 'TABLE_FREED', tableNumber: order.tableNumber,
    });
    io.to(emitRoom).emit('order_update', {
      type: 'ORDER_COMPLETED', orderId: order._id, branchId: emitBranchId,
    });
    io.to(`order_${order._id}`).emit('order_update', {
      type: 'ORDER_COMPLETED', orderId: order._id,
    });

    // Send Invoice via WhatsApp if customerPhone is present
    if (customerPhone && sendWhatsApp !== false && customerPhone !== '9999999999') {
      const API_URL = process.env.API_URL || 'https://server.bhojantech.lfvs.in';
      const invoiceUrl = buildSignedInvoicePdfUrl(API_URL, invoice._id.toString());
      sendInvoiceWA(customerPhone, invoiceUrl, invoice.invoiceNumber, {
        restaurantId: req.user!.restaurantId,
        branchId: order.branchId ? order.branchId.toString() : '',
        customerName: customerName || undefined,
        amount: invoice.grandTotalINR,
        date: invoice.createdAt
      }).catch(err => {
        console.error('[WhatsApp] Failed to send invoice:', err);
      });
    }

    // ─ Auto-create Customer Ledger entries ────────────────────────────────────
    await recordInvoiceLedgerEntries({
      restaurantId: restaurantId as string,
      branchId: effectiveBranchId || req.user!.branchId?.toString(),
      staffId: req.user!.userId?.toString() || '',
      staffName: req.user!.name || 'Staff',
      customerPhone,
      invoice,
    });

    return res.status(201).json({ invoice });
  } catch (error: any) {
    if (error instanceof AppError) {
      return res.status(error.statusCode).json({ error: error.message });
    }
    console.error('Payment Error:', error);
    // Handle duplicate invoice number (race condition / retry)
    if (error?.code === 11000) {
      // Unique key violation — invoice already exists, return it
      try {
        const dup = await Invoice.findOne({ orderId: req.body.orderId }).sort({ createdAt: -1 });
        if (dup) return res.status(200).json({ invoice: dup });
      } catch (_) {}
    }
    return res.status(500).json({ error: 'Server error' });
  }
};

// ─── Razorpay Webhook ────────────────────────────────────────────────────────

export const razorpayWebhook = async (req: any, res: Response) => {
  try {
    const secret = process.env.RAZORPAY_WEBHOOK_SECRET;
    if (!secret) {
      return res.status(500).json({ error: 'Razorpay webhook secret not configured' });
    }
    const rawPayload = req.rawBody || JSON.stringify(req.body);
    const signature = req.headers['x-razorpay-signature'] as string | undefined;
    if (!verifyHmacSignature(rawPayload, signature, secret, 'hex')) {
      return res.status(401).json({ error: 'Invalid Razorpay webhook signature' });
    }

    const { event, payload } = req.body;
    if (event === 'payment.captured') {
      const paymentId = payload?.payment?.entity?.id;
      const orderId = payload?.payment?.entity?.order_id;
      if (paymentId && orderId) {
        await Invoice.findOneAndUpdate(
          { razorpayOrderId: orderId },
          { razorpayPaymentId: paymentId }
        );
      }
    }
    return res.json({ received: true });
  } catch (err) {
    return res.status(500).json({ error: 'Webhook error' });
  }
};

// ─── EOD Summary ─────────────────────────────────────────────────────────────

export const eodSummary = async (req: AuthRequest, res: Response) => {
  try {
    const restaurantId = req.user!.restaurantId;
    const dateStr = (req.query.date as string) || getISTDateISO();
    const { start, end } = getISTDayRange(dateStr);

    const query = getBaseQuery(req);

    const invoices = await Invoice.find({
      ...query,
      createdAt: { $gte: start, $lte: end },
    });

    const summary = {
      date: dateStr,
      restaurantId,
      totalOrders: invoices.length,
      totalRevenue: +invoices.reduce((s, i) => s + i.grandTotalINR, 0).toFixed(2),
      cashCollected: +invoices
        .filter(i => ['CASH', 'SPLIT'].includes(i.paymentMode))
        .reduce((s, i) => s + i.payments.filter(p => p.mode === 'CASH').reduce((ss, p) => ss + p.amountINR, 0), 0)
        .toFixed(2),
      cardCollected: +invoices
        .filter(i => ['CARD', 'SPLIT'].includes(i.paymentMode))
        .reduce((s, i) => s + i.payments.filter(p => p.mode === 'CARD').reduce((ss, p) => ss + p.amountINR, 0), 0)
        .toFixed(2),
      upiCollected: +invoices
        .filter(i => ['UPI', 'SPLIT'].includes(i.paymentMode))
        .reduce((s, i) => s + i.payments.filter(p => p.mode === 'UPI').reduce((ss, p) => ss + p.amountINR, 0), 0)
        .toFixed(2),
      totalGSTCollected: +invoices.reduce((s, i) => s + i.totalGSTINR, 0).toFixed(2),
      cgstCollected: +invoices.reduce((s, i) => s + i.gstBreakup.reduce((ss, g) => ss + g.cgst, 0), 0).toFixed(2),
      sgstCollected: +invoices.reduce((s, i) => s + i.gstBreakup.reduce((ss, g) => ss + g.sgst, 0), 0).toFixed(2),
      totalDiscounts: +invoices.reduce((s, i) => s + (i.discount?.flatAmount ?? 0), 0).toFixed(2),
      invoices: invoices.map(i => ({
        invoiceNumber: i.invoiceNumber,
        grandTotal: i.grandTotalINR,
        mode: i.paymentMode,
      })),
    };

    return res.json(summary);
  } catch (err) {
    return res.status(500).json({ error: 'Server error' });
  }
};

// ─── Create Direct Bill (POS) ────────────────────────────────────────────────
export const createDirectBill = async (req: AuthRequest, res: Response) => {
  try {
    const {
      items,
      orderType = 'TAKEAWAY',
      discount,
      payments,
      paymentMode,
      amountPaidINR,
      customerPhone,
      customerName,
      customerDob,
      sendWhatsApp = true,
      sendToKitchen = false,
      referralCode,
      redeemPoints: pointsToRedeem,
      applyTierDiscount: shouldApplyTierDiscount = false, // only apply tier discount when explicitly requested
    } = req.body;

    const restaurantId = req.user!.restaurantId;

    if (!items || items.length === 0) {
      return res.status(400).json({ error: 'No items provided' });
    }

    if (!customerPhone || !customerName) {
      return res.status(400).json({ error: 'Customer mobile number and name are required' });
    }

    return await withIdempotency(req, res, 'direct_bill', async () => {
      const branchId = getCreateBranchId(req)?.toString();
      const shouldSendToKitchen = sendToKitchen === true || sendToKitchen === 'true';

      // 1. Server-side price & GST resolution for all menu/retail items
      const formattedItems = await resolveCatalogItems(
        restaurantId!,
        branchId,
        items,
        { allowCustomItems: true, defaultSentToKitchen: shouldSendToKitchen }
      );
      const totalAmountINR = +formattedItems
        .reduce((sum, item) => sum + item.priceAtOrderTime * item.quantity, 0)
        .toFixed(2);

      // 2. Compute Invoice Data — use authoritative gstSlab
      const lineItems = buildLineItems(formattedItems as any);
      const subtotal = +lineItems.reduce((s, l) => s + l.lineTotal, 0).toFixed(2);

      // 3. Validate Loyalty & Discounts BEFORE creating Order/Invoice
      const loyaltySettings = await getOrInitSettings(restaurantId as string);
      const isLoyaltyEnabled = loyaltySettings.isEnabled !== false;
      let loyaltyCustomer: any = null;
      let tierDiscountINR = 0;
      let loyaltyRedemptionDiscount = 0;

      if (customerPhone) {
        loyaltyCustomer = await Customer.findByPhone(restaurantId, customerPhone);
        if (loyaltyCustomer && isLoyaltyEnabled && shouldApplyTierDiscount) {
          const tierConfig = resolveTier(loyaltyCustomer.totalSpend, loyaltySettings.tiers);
          tierDiscountINR = applyTierDiscount(subtotal, tierConfig, loyaltySettings);
        }
      }

      const manualDiscountINR = validateManualDiscount(req, discount, subtotal);
      const billAfterOtherDiscountsINR = Math.max(0, +(subtotal - tierDiscountINR - manualDiscountINR).toFixed(2));

      if (pointsToRedeem && pointsToRedeem > 0) {
        if (!isLoyaltyEnabled) {
          return { statusCode: 400, body: { error: 'Loyalty program is currently disabled' } };
        }
        if (loyaltySettings.tierDiscountStacksWithPoints === false && tierDiscountINR > 0) {
          return { statusCode: 400, body: { error: 'Tier discount cannot be combined with points redemption' } };
        }
        if (!loyaltyCustomer) {
          return { statusCode: 400, body: { error: 'Customer not found for loyalty redemption' } };
        }
        const availableBalance = Math.max(0, (loyaltyCustomer.loyaltyPoints || 0) - (loyaltyCustomer.heldPoints || 0));
        const validation = validateRedemptionRequest({
          pointsToRedeem: Number(pointsToRedeem),
          customerBalance: availableBalance,
          billAfterOtherDiscountsINR,
          settings: loyaltySettings,
        });
        if ('error' in validation) {
          return {
            statusCode: 400,
            body: {
              error: validation.error,
              ...(validation.maxAllowedPoints !== undefined
                ? { maxAllowedPoints: validation.maxAllowedPoints }
                : {}),
            },
          };
        }
        loyaltyRedemptionDiscount = validation.discountINR;
      }

      const flatDiscount = Math.min(subtotal, +(tierDiscountINR + loyaltyRedemptionDiscount + manualDiscountINR).toFixed(2));

      const gstBreakup = computeGSTBreakup(lineItems, flatDiscount);
      const totalGST = +gstBreakup.reduce((s, g) => s + g.cgst + g.sgst, 0).toFixed(2);
      const raw = Math.max(0, subtotal - flatDiscount);
      const rounded = Math.round(raw);
      const roundOff = +(rounded - raw).toFixed(2);
      const grandTotal = rounded;

      let branchPrefix: string | undefined;
      if (branchId) {
        const branch = await Branch.findById(branchId).select('invoicePrefix').lean() as any;
        branchPrefix = branch?.invoicePrefix;
      }

      // 4. Atomically redeem points + deduct retail stock + create Order & Invoice inside a transaction
      const isOnline = orderType === 'ONLINE';
      const preOrderId = new mongoose.Types.ObjectId();
      let redeemedNewBalance: number | undefined;

      const { order, invoice } = await runInTransaction(async (session) => {
        const sessionOpt = session ? { session } : {};
        let standaloneDebited = false;

        if (pointsToRedeem && loyaltyRedemptionDiscount > 0 && loyaltyCustomer) {
          const redeemRes = await consumeLotsFIFO({
            customerId: loyaltyCustomer._id.toString(),
            restaurantId: restaurantId as string,
            pointsToRedeem: Number(pointsToRedeem),
            pointsPerRupeeRedemption: loyaltySettings.pointsPerRupeeRedemption,
            expiryMonths: loyaltySettings.expiryMonths,
            orderId: preOrderId.toString(),
            idempotencyKey: `redeem:${preOrderId.toString()}`,
            session,
          });
          if ('error' in redeemRes) {
            throw new AppError(redeemRes.error, 400, 'REDEMPTION_FAILED');
          }
          redeemedNewBalance = redeemRes.newBalance;
          if (!session) standaloneDebited = true;
        }

        try {
          for (const fi of formattedItems) {
            if (fi.isRetailItem && fi.retailItemId) {
              const updated = await RetailItem.findOneAndUpdate(
                { _id: fi.retailItemId, restaurantId, stock: { $gte: fi.quantity } },
                { $inc: { stock: -fi.quantity } },
                { new: true, ...sessionOpt }
              );
              if (!updated) {
                throw new AppError(`Insufficient stock for ${fi.name}`, 400, 'INSUFFICIENT_STOCK');
              }
            }
          }

          const [createdOrder] = await Order.create(
            [{
              _id: preOrderId,
              restaurantId,
              ...(branchId ? { branchId } : {}),
              isOnlineOrder: isOnline,
              ...(isOnline ? { deliveryPlatform: 'MANUAL' } : { tableNumber: 'TAKEAWAY' }),
              waiterId: req.user!.userId,
              waiterName: req.user!.name || 'Staff',
              items: formattedItems,
              totalAmountINR,
              status: 'COMPLETED',
              customerName,
              customerPhone,
              paymentMode,
              paymentStatus: 'PAID',
            }],
            session ? { session } : undefined
          );

          const sequenceBranchId = branchPrefix ? branchId : undefined;
          let createdInvoice: any = null;
          let attempts = 0;
          let finalError: any = null;

          while (attempts < 5 && !createdInvoice) {
            try {
              attempts++;
              const seq = await (InvoiceSequence as any).getNextSequence(
                new mongoose.Types.ObjectId(restaurantId as string),
                sequenceBranchId ? new mongoose.Types.ObjectId(sequenceBranchId as string) : undefined
              );
              const invoiceNumber = generateInvoiceNumber(seq, branchPrefix);
              const { english: totalInWords, hindi: totalInWordHindi } = amountInWords(grandTotal);

              const [doc] = await Invoice.create(
                [{
                  invoiceNumber,
                  restaurantId,
                  branchId: branchId || undefined,
                  orderId: createdOrder._id,
                  tableNumber: isOnline ? 'DIRECT' : 'TAKEAWAY',
                  waiterName: createdOrder.waiterName,
                  orderType,
                  lineItems,
                  subtotalINR: subtotal,
                  gstBreakup,
                  totalGSTINR: totalGST,
                  discount: flatDiscount > 0
                    ? {
                        type: discount?.type || 'FLAT',
                        value: discount?.value || flatDiscount,
                        flatAmount: flatDiscount,
                        approvedBy: discount?.approvedBy || (tierDiscountINR > 0 ? 'LOYALTY_TIER' : 'SYSTEM'),
                      }
                    : undefined,
                  roundOff,
                  grandTotalINR: grandTotal,
                  payments: payments ?? [{ mode: paymentMode, amountINR: grandTotal }],
                  paymentMode,
                  amountPaidINR: amountPaidINR ?? grandTotal,
                  changeINR: Math.max(0, (amountPaidINR ?? grandTotal) - grandTotal),
                  totalInWords,
                  totalInWordHindi,
                  customerPhone,
                  customerName,
                  dailySequence: seq,
                }],
                session ? { session } : undefined
              );
              createdInvoice = doc;
            } catch (seqErr: any) {
              if (seqErr?.code === 11000) {
                finalError = seqErr;
              } else {
                throw seqErr;
              }
            }
          }

          if (!createdInvoice) {
            throw finalError || new Error('Failed to generate invoice number.');
          }

          return { order: createdOrder, invoice: createdInvoice };
        } catch (txErr) {
          if (standaloneDebited && loyaltyCustomer) {
            await compensateRedemptionDebit({
              customerId: loyaltyCustomer._id.toString(),
              restaurantId: restaurantId as string,
              points: Number(pointsToRedeem),
              orderId: preOrderId.toString(),
            }).catch((compErr) => console.error('[Loyalty] Compensating credit failed:', compErr));
          }
          throw txErr;
        }
      });

      // 5. Commit Loyalty via LoyaltyEngine (after commit, non-fatal & idempotent)
      let loyaltyInfo: any = null;
      if (customerPhone && grandTotal > 0) {
        try {
          const directMenuIds = order.items
            .map((i: any) => i.menuItemId)
            .filter((id: any) => id && mongoose.Types.ObjectId.isValid(id));
          const directMenuDocs = directMenuIds.length > 0
            ? await MenuItem.find({ _id: { $in: directMenuIds } }).select('categoryId').lean()
            : [];
          const catByMenuId = new Map(directMenuDocs.map((m: any) => [m._id.toString(), m.categoryId?.toString()]));

          const engineLines = order.items
            .filter((i: any) => i.menuItemId && i.menuItemId.toString() !== '000000000000000000000000')
            .map((i: any) => ({
              menuItemId: i.menuItemId!.toString(),
              categoryId: catByMenuId.get(i.menuItemId!.toString()),
              name: i.name,
              quantity: i.quantity,
              lineTotalINR: +(i.priceAtOrderTime * i.quantity).toFixed(2),
            }));

          const snap = await commitLoyalty({
            restaurantId: restaurantId as string,
            branchId: branchId || undefined,
            customer: { phone: customerPhone },
            customerName: customerName || order.customerName || 'Guest',
            customerDob: customerDob === null ? null : (customerDob ? new Date(customerDob) : undefined),
            referredByCode: referralCode,
            orderId: (order._id as any).toString(),
            channel: isOnline ? 'ONLINE' : 'POS',
            orderType: (orderType as any) || 'TAKEAWAY',
            lines: engineLines,
            subtotalINR: subtotal,
            discountsINR: flatDiscount,
            taxINR: totalGST,
            grandTotalINR: grandTotal,
            requestedRedeemPoints: Number(pointsToRedeem || 0),
            at: new Date(),
            applyTierDiscount: shouldApplyTierDiscount,
            skipRedemption: true,
          });

          snap.pointsRedeemed = pointsToRedeem ? Number(pointsToRedeem) : 0;
          snap.redemptionDiscountINR = loyaltyRedemptionDiscount;
          snap.tierDiscountINR = tierDiscountINR;
          await Invoice.updateOne({ _id: invoice._id }, { $set: { loyaltySnapshot: snap } });

          loyaltyInfo = {
            customerId: snap.customerId,
            customerName: snap.customerName,
            tier: snap.tier,
            pointsEarned: snap.pointsEarned,
            pointsRedeemed: snap.pointsRedeemed,
            newBalance: loyaltySettings.isEnabled !== false ? snap.newBalance : (redeemedNewBalance ?? snap.newBalance),
            tierDiscountINR,
            loyaltyRedemptionDiscountINR: loyaltyRedemptionDiscount,
          };
        } catch (loyaltyErr) {
          console.error('[Loyalty] Error processing loyalty:', loyaltyErr);
        }
      }

      await clearAnalyticsCache(restaurantId);

      const room = branchId
        ? `restaurant_${restaurantId}_branch_${branchId}`
        : `restaurant_${restaurantId}`;

      // Only push a KOT to Kitchen Display if explicitly enabled by POS toggle
      if (shouldSendToKitchen) {
        const menuItems = formattedItems.filter((item: any) => !item.isRetailItem && !!item.menuItemId);
        if (menuItems.length > 0) {
          const menuItemIds = menuItems
            .map((i: any) => i.menuItemId)
            .filter((id: any) => id && mongoose.Types.ObjectId.isValid(id));
          const dbMenuItems = await MenuItem.find({ _id: { $in: menuItemIds } }).lean();
          const categoryIds = dbMenuItems.map((m) => m.categoryId);
          const categories = await MenuCategory.find({ _id: { $in: categoryIds } }).lean();

          const kotItems = menuItems.map((item: any) => {
            const menuItem = dbMenuItems.find((m) => m._id.toString() === item.menuItemId.toString());
            const category = categories.find((c) => c._id.toString() === menuItem?.categoryId?.toString());
            return {
              orderItemId: item._id,
              menuItemId: mongoose.Types.ObjectId.isValid(item.menuItemId)
                ? item.menuItemId
                : new mongoose.Types.ObjectId(),
              categoryId: menuItem?.categoryId || new mongoose.Types.ObjectId(),
              station: category?.station || 'General',
              name: item.name,
              variantName: item.variantName,
              quantity: item.quantity,
              status: 'PENDING',
            };
          });

          const newKOT = await KOT.create({
            restaurantId: order.restaurantId,
            branchId: order.branchId,
            orderId: order._id,
            tableNumber: 'TAKEAWAY',
            waiterName: order.waiterName,
            isOnlineOrder: false,
            customerName: order.customerName,
            items: kotItems,
            status: 'PENDING',
          });
          io.to(room).emit('kot_created', newKOT);
        }
      }

      io.to(room).emit('order_update', {
        type: 'ORDER_COMPLETED',
        orderId: order._id,
        branchId: order.branchId,
      });

      // Send Invoice via WhatsApp if customerPhone is present
      if (customerPhone && sendWhatsApp !== false && customerPhone !== '9999999999') {
        const API_URL = process.env.API_URL || 'https://server.bhojantech.lfvs.in';
        const invoiceUrl = buildSignedInvoicePdfUrl(API_URL, invoice._id.toString());
        sendInvoiceWA(customerPhone, invoiceUrl, invoice.invoiceNumber, {
          restaurantId: req.user!.restaurantId,
          branchId: order.branchId ? order.branchId.toString() : '',
          customerName: customerName || undefined,
          amount: invoice.grandTotalINR,
          date: invoice.createdAt
        }).catch(err => {
          console.error('[WhatsApp] Failed to send invoice:', err);
        });
      }

      await recordInvoiceLedgerEntries({
        restaurantId: restaurantId as string,
        branchId: branchId || req.user!.branchId?.toString(),
        staffId: req.user!.userId?.toString() || '',
        staffName: req.user!.name || 'Staff',
        customerPhone,
        invoice,
      });

      return { statusCode: 201, body: { invoice, loyaltyInfo, order } };
    });
  } catch (err) {
    if (err instanceof AppError) {
      return res.status(err.statusCode).json({ error: err.message });
    }
    console.error('Error creating direct bill:', err);
    return res.status(500).json({ error: 'Server error' });
  }
};

export const updateInvoice = async (req: AuthRequest, res: Response) => {
  try {
    const { id } = req.params;
    const {
      paymentMode,
      payments,
      amountPaidINR,
      customerPhone,
      customerName,
      customerDob,
      discount,
      items = [], // menu items
      retailItems = [], // retail items
    } = req.body;

    const restaurantId = req.user!.restaurantId;

    const invoice = await Invoice.findOne({ _id: id, restaurantId });
    if (!invoice) return res.status(404).json({ error: 'Invoice not found' });

    const order = await Order.findOne({ _id: invoice.orderId, restaurantId });
    if (!order) return res.status(404).json({ error: 'Order not found' });

    // Restore old inventory
    for (const oldItem of order.items) {
      if ((oldItem as any).isRetailItem && (oldItem as any).retailItemId) {
        await RetailItem.findOneAndUpdate(
          { _id: (oldItem as any).retailItemId, restaurantId },
          { $inc: { stock: oldItem.quantity } }
        );
      }
    }

    // Set new order items
    order.items = [];
    
    // Process menu items with authoritative catalog lookup
    const enrichedItems = await resolveCatalogItems(
      restaurantId!,
      order.branchId?.toString() || req.user!.branchId,
      items,
      { allowCustomItems: true, defaultSentToKitchen: true }
    );
    order.items.push(...(enrichedItems as any));

    const menuLineItems = buildLineItems(enrichedItems as any);

    // Process retail items
    let retailLineItems: any[] = [];
    if (retailItems && retailItems.length > 0) {
      const retailIds = retailItems.map((r: any) => r._id || r.retailItemId);
      const retailDocs = await RetailItem.find({ _id: { $in: retailIds }, restaurantId });
      retailLineItems = retailItems.map((r: any) => {
        const doc = retailDocs.find((d: any) => d._id.toString() === (r._id || r.retailItemId));
        if (!doc) return null;
        const lineTotal = +(doc.priceINR * r.quantity).toFixed(2);
        
        order.items.push({
          _id: new mongoose.Types.ObjectId(),
          retailItemId: doc._id,
          isRetailItem: true,
          name: doc.name,
          quantity: r.quantity,
          priceAtOrderTime: doc.priceINR,
          gstSlab: doc.gstSlab,
          sentToKitchen: true
        } as any);

        return {
          name: doc.name,
          quantity: r.quantity,
          unitPrice: doc.priceINR,
          gstSlab: doc.gstSlab,
          lineTotal,
          hsnCode: '',
        };
      }).filter(Boolean);

      // Deduct stock for each retail item
      for (const r of retailItems) {
        await RetailItem.findOneAndUpdate(
          { _id: r._id || r.retailItemId, restaurantId },
          { $inc: { stock: -r.quantity } }
        );
      }
    }

    const allLineItems = [...menuLineItems, ...retailLineItems];
    const subtotal = +allLineItems.reduce((s: number, l: any) => s + l.lineTotal, 0).toFixed(2);

    const flatDiscount = validateManualDiscount(req, discount, subtotal);

    const gstBreakup = computeGSTBreakup(allLineItems as any, flatDiscount);
    const totalGST = +gstBreakup.reduce((s, g) => s + g.cgst + g.sgst, 0).toFixed(2);
    const raw = Math.max(0, subtotal - flatDiscount);
    const rounded = Math.round(raw);
    const roundOff = +(rounded - raw).toFixed(2);
    const grandTotal = rounded;

    const priorRedeemDiscount = invoice.loyaltySnapshot?.redemptionDiscountINR || 0;
    if (priorRedeemDiscount > 0 && grandTotal < priorRedeemDiscount) {
      return res.status(400).json({
        error: `Edited invoice total (₹${grandTotal}) cannot be less than loyalty redemption discount already applied (₹${priorRedeemDiscount})`,
      });
    }

    const oldGrandTotalINR = invoice.grandTotalINR;
    const { english: totalInWords, hindi: totalInWordHindi } = amountInWords(grandTotal);

    // Update order totals
    order.totalAmountINR = subtotal; // wait, Order.totalAmountINR is usually sum of priceAtOrderTime * quantity
    if (customerPhone) {
      order.customerPhone = customerPhone;
      if (customerName) order.customerName = customerName;
    }
    await order.save();

    // Update invoice fields
    invoice.lineItems = allLineItems;
    invoice.subtotalINR = subtotal;
    invoice.gstBreakup = gstBreakup;
    invoice.totalGSTINR = totalGST;
    if (discount) {
      invoice.discount = { type: discount.type, value: discount.value, flatAmount: flatDiscount, approvedBy: discount.approvedBy };
    } else {
      invoice.discount = undefined;
    }
    invoice.roundOff = roundOff;
    invoice.grandTotalINR = grandTotal;
    invoice.payments = payments ?? [{ mode: paymentMode, amountINR: grandTotal }];
    invoice.paymentMode = paymentMode;
    invoice.amountPaidINR = amountPaidINR ?? grandTotal;
    invoice.changeINR = Math.max(0, (amountPaidINR ?? grandTotal) - grandTotal);
    invoice.totalInWords = totalInWords;
    invoice.totalInWordHindi = totalInWordHindi;
    if (customerPhone) {
      invoice.customerPhone = customerPhone;
      if (customerName) invoice.customerName = customerName;
    }

    await invoice.save();

    if (invoice.customerPhone) {
      const editMenuIds = order.items
        .map((i: any) => i.menuItemId)
        .filter((mid: any) => mid && mongoose.Types.ObjectId.isValid(mid));
      const editMenuDocs = editMenuIds.length > 0
        ? await MenuItem.find({ _id: { $in: editMenuIds } }).select('categoryId').lean()
        : [];
      const catMap = new Map(editMenuDocs.map((m: any) => [m._id.toString(), m.categoryId?.toString()]));

      await recomputeForInvoice(invoice._id.toString(), req.user!.restaurantId as string, {
        oldGrandTotalINR,
        newSubtotalINR: subtotal,
        newDiscountsINR: flatDiscount,
        newTaxINR: totalGST,
        newGrandTotalINR: grandTotal,
        lines: order.items
          .filter((i: any) => i.menuItemId)
          .map((i: any) => ({
            menuItemId: i.menuItemId.toString(),
            categoryId: catMap.get(i.menuItemId.toString()),
            name: i.name,
            quantity: i.quantity,
            lineTotalINR: +(i.priceAtOrderTime * i.quantity).toFixed(2),
          })),
        revision: (Number(invoice.__v) || 0) + 1,
      }).catch((err) => {
        if (err instanceof AppError) throw err;
        console.error('[Loyalty] recomputeForInvoice error:', err);
      });
    }

    await clearAnalyticsCache(req.user!.restaurantId);

    return res.json({ message: 'Invoice updated successfully', invoice });
  } catch (error: any) {
    console.error('updateInvoice error:', error);
    return res.status(500).json({ error: 'Server error while updating invoice' });
  }
};

export const resendWhatsApp = async (req: AuthRequest, res: Response) => {
  try {
    const { orderId } = req.params;
    const { customerPhone } = req.body;
    
    const order = await Order.findOne({ _id: orderId, restaurantId: req.user!.restaurantId });
    if (!order) return res.status(404).json({ error: 'Order not found' });
    
    const invoice = await Invoice.findOne({ orderId: order._id });
    if (!invoice) return res.status(404).json({ error: 'Invoice not found' });
    
    const phone = customerPhone || order.customerPhone;
    if (!phone) return res.status(400).json({ error: 'No phone number provided or saved for this order' });

    const API_URL = process.env.API_URL || 'https://server.bhojantech.lfvs.in';
    const invoiceUrl = buildSignedInvoicePdfUrl(API_URL, invoice._id.toString());
    
    const waRes = await sendInvoiceWA(phone, invoiceUrl, invoice.invoiceNumber, {
      restaurantId: req.user!.restaurantId,
      branchId: order.branchId ? order.branchId.toString() : '',
      customerName: order.customerName || undefined,
      amount: invoice.grandTotalINR,
      date: invoice.createdAt
    });

    if (!waRes || waRes.success === false) {
      return res.status(500).json({ error: waRes?.error || 'Failed to send WhatsApp via LoomiFlow API' });
    }

    return res.json({ success: true, message: 'WhatsApp receipt sent' });
  } catch (err) {
    console.error('Error resending WhatsApp:', err);
    return res.status(500).json({ error: 'Server error' });
  }
};
