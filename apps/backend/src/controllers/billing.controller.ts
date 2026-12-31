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
import { buildLineItems, generateInvoiceNumber } from '../utils/gst';
import { computeOrderAndTax } from '../utils/taxEngine';
import { resolveOutletContext } from '../utils/outletContext';
import { getZonedDateISO, getZonedDayRange } from '../utils/timezoneDate';
import { amountInWords } from '../utils/numberToWords';
import { emitToRoom } from '../utils/socket';
import { getBaseQuery, getCreateBranchId } from '../utils/queryHelpers';
import { assertWaiterCanAccessOrder } from '../utils/orderAccess';
import { getISTDateISO, getISTDateParts, getISTDayRange } from '../utils/istDate';
import { clearAnalyticsCache } from './analytics.controller';
import { Customer } from '../models/Customer';
import { getCustomerInsightsAndSuggestions } from '../services/insights/customerInsights';
import { recordConsentChangesBatch } from '../services/messaging';
import {
  compensateRedemptionDebit,
  getOrInitSettings,
  resolveTier,
} from '../services/loyaltyService';
import {
  assertDailyPointsRedeemCap,
  commit as commitLoyalty,
  consumeLotsFIFO,
  evaluate as evaluateLoyalty,
  recomputeForInvoice,
} from '../services/loyaltyEngine';
import { Coupon } from '../models/Coupon';
import { CouponCustomerUsage } from '../models/CouponCustomerUsage';
import { CouponRedemption } from '../models/CouponRedemption';
import {
  findEligibleAndAutoApplyCoupons,
  releaseOrReverseCoupon,
  reserveOrCommitCoupon,
  resolveAndEvaluateCoupon,
} from '../services/couponEngine';
import { evaluateCoupon } from '../services/couponEngine/rules';
import { LoyaltyReward } from '../models/LoyaltyReward';
import { RewardVoucher } from '../models/RewardVoucher';
import {
  checkRewardClaimEligibility,
  evaluateVoucher,
  getStampsPreviewForOrder,
  releaseOrReverseVoucher,
  reserveOrCommitVoucher,
  resolveAndEvaluateVoucher,
} from '../services/rewardEngine';
import { computeDiscountPipeline } from '../services/discountPipeline';
import { Feedback } from '../models/Feedback';
import { RetailItem } from '../models/RetailItem';
import {
  applyRetailEditStockDelta,
  deductRetailStockWithLog,
  emitRetailCatalogSync,
} from '../utils/retailStock';
import { sendInvoiceWA } from '../services/whatsappService';
import { createLedgerEntry } from './customerLedger.controller';
import { buildSignedInvoicePdfUrl, verifyHmacSignature } from '../utils/security';
import { resolveCatalogItems, validateManualDiscount } from '../utils/pricing';
import { AppError } from '../utils/AppError';
import { runInTransaction } from '../utils/transaction';
import { ensureIdempotencyOr503, withIdempotency } from '../utils/idempotency';
import { WalletTopup } from '../models/WalletTopup';
import { Wallet } from '../models/Wallet';
import {
  computeWalletBalances,
  consumePosPointsRedeemOtpToken,
  consumePosWalletSpendOtpToken,
  getOrInitWalletSettings,
  inrToPaise,
  isPointsRedeemOtpRequired,
  paiseToInr,
  spend as spendFromWallet,
  spendReversal as reverseWalletSpend,
} from '../services/walletService';

function isBranchAllowedForWallet(settings: any, branchId?: string): boolean {
  if (!settings?.walletBranchRestriction) return true;
  if (!branchId) return false;
  return (settings.walletBranchIds || []).some((b: any) => b.toString() === branchId.toString());
}

function isWalletOtpRequired(settings: any, amountPaise: number): boolean {
  if (amountPaise <= 0) return false;
  const threshold = settings?.walletSpendOtpThresholdINR;
  if (threshold === null || threshold === undefined) return false;
  return amountPaise > inrToPaise(threshold);
}

async function buildWalletPreviewSummary(params: {
  restaurantId: string;
  branchId?: string;
  customerId?: string;
  billTotalINR?: number;
}) {
  const settings = await getOrInitWalletSettings(params.restaurantId);
  const branchAllowed = isBranchAllowedForWallet(settings, params.branchId);
  if (!settings.walletEnabled) {
    return {
      enabled: false,
      status: 'DISABLED',
      availableINR: 0,
      paidINR: 0,
      giftINR: 0,
      bonusINR: 0,
      heldINR: 0,
      maxUsableINR: 0,
      branchAllowed,
      otpRequired: false,
      otpThresholdINR: settings.walletSpendOtpThresholdINR ?? null,
    };
  }
  const wallet = params.customerId
    ? await Wallet.findOne({ restaurantId: params.restaurantId, customerId: params.customerId }).lean()
    : null;
  const bal = wallet
    ? computeWalletBalances(wallet as any)
    : { paid: 0, gift: 0, bonus: 0, held: 0, total: 0, available: 0 };
  const availableINR = paiseToInr(bal.available);
  const isActive = !wallet || wallet.status === 'ACTIVE';
  const maxUsableINR =
    isActive && branchAllowed && typeof params.billTotalINR === 'number' && params.billTotalINR > 0
      ? Math.min(availableINR, +params.billTotalINR.toFixed(2))
      : isActive && branchAllowed
        ? availableINR
        : 0;
  return {
    enabled: true,
    status: wallet?.status || 'ACTIVE',
    availableINR,
    paidINR: paiseToInr(bal.paid),
    giftINR: paiseToInr(bal.gift),
    bonusINR: paiseToInr(bal.bonus),
    heldINR: paiseToInr(bal.held),
    maxUsableINR,
    branchAllowed,
    otpRequired: isWalletOtpRequired(settings, inrToPaise(maxUsableINR)),
    otpThresholdINR: settings.walletSpendOtpThresholdINR ?? null,
  };
}

async function validateAndResolveWalletPayment(params: {
  restaurantId: string;
  branchId?: string;
  paymentMode: string;
  payments?: Array<{ mode: string; amountINR: number; transactionRef?: string }>;
  walletAmountINR?: number;
  walletOtpToken?: string;
  grandTotalINR: number;
  customer: any;
}) {
  const {
    restaurantId,
    branchId,
    paymentMode,
    payments,
    walletAmountINR,
    walletOtpToken,
    grandTotalINR,
    customer,
  } = params;

  const grandTotalPaise = inrToPaise(grandTotalINR);
  let requestedWalletPaise = 0;
  let resolvedPayments = payments ? payments.map((p) => ({ ...p })) : undefined;

  if (paymentMode === 'WALLET') {
    requestedWalletPaise =
      typeof walletAmountINR === 'number' && walletAmountINR > 0
        ? inrToPaise(walletAmountINR)
        : grandTotalPaise;
    if (requestedWalletPaise !== grandTotalPaise) {
      throw new AppError(
        `Wallet payment must equal full payable (${grandTotalINR}) or use SPLIT mode`,
        400,
        'WALLET_AMOUNT_MISMATCH'
      );
    }
    resolvedPayments = [{ mode: 'WALLET', amountINR: grandTotalINR }];
  } else if (paymentMode === 'SPLIT') {
    if (Array.isArray(resolvedPayments) && resolvedPayments.some((p) => p.mode === 'WALLET')) {
      requestedWalletPaise = resolvedPayments
        .filter((p) => p.mode === 'WALLET')
        .reduce((s, p) => s + inrToPaise(Number(p.amountINR || 0)), 0);
    } else if (typeof walletAmountINR === 'number' && walletAmountINR > 0) {
      requestedWalletPaise = inrToPaise(walletAmountINR);
      resolvedPayments = [
        { mode: 'WALLET', amountINR: paiseToInr(requestedWalletPaise) },
        ...(resolvedPayments || []),
      ];
    }
  } else if (typeof walletAmountINR === 'number' && walletAmountINR > 0) {
    // Allow shorthand cash/upi/card + walletAmountINR where caller passes remainder mode
    requestedWalletPaise = inrToPaise(walletAmountINR);
    if (requestedWalletPaise > grandTotalPaise) {
      throw new AppError('Wallet amount cannot exceed bill total', 400, 'WALLET_EXCEEDS_BILL');
    }
    const remINR = paiseToInr(grandTotalPaise - requestedWalletPaise);
    resolvedPayments = [{ mode: 'WALLET', amountINR: paiseToInr(requestedWalletPaise) }];
    if (remINR > 0) {
      resolvedPayments.push({ mode: paymentMode, amountINR: remINR });
    }
  }

  if (requestedWalletPaise <= 0) {
    return {
      requestedWalletPaise: 0,
      requestedWalletINR: 0,
      resolvedPayments: resolvedPayments ?? [{ mode: paymentMode, amountINR: grandTotalINR }],
    };
  }

  if (requestedWalletPaise > grandTotalPaise) {
    throw new AppError('Wallet amount cannot exceed bill total', 400, 'WALLET_EXCEEDS_BILL');
  }

  const walletSettings = await getOrInitWalletSettings(restaurantId);
  if (!walletSettings.walletEnabled) {
    throw new AppError('Store wallet is currently disabled', 400, 'WALLET_DISABLED');
  }
  if (!isBranchAllowedForWallet(walletSettings, branchId)) {
    throw new AppError('Wallet redemption is not enabled for this branch', 400, 'WALLET_BRANCH_RESTRICTED');
  }
  if (!customer) {
    throw new AppError('Customer profile required to pay with wallet', 400, 'CUSTOMER_REQUIRED');
  }

  if (resolvedPayments && resolvedPayments.length > 0) {
    const sumPaise = resolvedPayments.reduce((s, p) => s + inrToPaise(Number(p.amountINR || 0)), 0);
    if (sumPaise < grandTotalPaise) {
      throw new AppError('Split payments total less than bill payable amount', 400, 'UNDERPAYMENT');
    }
  }

  if (isWalletOtpRequired(walletSettings, requestedWalletPaise)) {
    await consumePosWalletSpendOtpToken({
      token: walletOtpToken,
      restaurantId,
      customerId: customer._id.toString(),
      requiredAmountPaise: requestedWalletPaise,
    });
  }

  return {
    requestedWalletPaise,
    requestedWalletINR: paiseToInr(requestedWalletPaise),
    resolvedPayments: resolvedPayments ?? [{ mode: paymentMode, amountINR: grandTotalINR }],
  };
}

async function resolveBillingOfferSlot(params: {
  restaurantId: string;
  explicitCouponCode?: string;
  explicitVoucherCode?: string;
  removeAutoCoupon?: boolean;
  branchId?: string;
  channel: 'POS' | 'ONLINE' | 'QR';
  orderType: 'DINE_IN' | 'TAKEAWAY' | 'DELIVERY';
  subtotalINR: number;
  lines: any[];
  customerId?: string;
  customerPhone?: string;
  currentOrderId?: string;
  now: Date;
  rejectOnIneligible?: boolean;
}): Promise<{
  error?: { statusCode: number; body: any };
  resolvedCoupon: any;
  resolvedVoucher: any;
}> {
  const cleanCoupon = params.explicitCouponCode?.trim().toUpperCase() || '';
  const cleanVoucher = params.explicitVoucherCode?.trim().toUpperCase() || '';

  if (cleanCoupon && cleanVoucher) {
    return {
      error: {
        statusCode: 400,
        body: {
          error: 'Only one coupon or voucher can be applied per order',
          code: 'OFFER_SLOT_EXCLUSIVE',
        },
      },
      resolvedCoupon: null,
      resolvedVoucher: null,
    };
  }

  let resolvedCoupon: any = null;
  let resolvedVoucher: any = null;

  if (cleanVoucher) {
    resolvedVoucher = await resolveAndEvaluateVoucher({
      restaurantId: params.restaurantId,
      code: cleanVoucher,
      orderContext: {
        channel: params.channel,
        orderType: params.orderType,
        subtotalINR: params.subtotalINR,
        lines: params.lines,
        currentOrderId: params.currentOrderId,
      },
      customerId: params.customerId,
      customerPhone: params.customerPhone,
      now: params.now,
    });
    if (params.rejectOnIneligible && !resolvedVoucher.evaluation.eligible) {
      return {
        error: {
          statusCode: 400,
          body: {
            error: resolvedVoucher.evaluation.reasonMessage,
            reasonCode: resolvedVoucher.evaluation.reasonCode,
            ...(resolvedVoucher.evaluation.suggestedAddition
              ? { suggestedAddition: resolvedVoucher.evaluation.suggestedAddition }
              : {}),
          },
        },
        resolvedCoupon: null,
        resolvedVoucher: null,
      };
    }
  } else if (cleanCoupon) {
    resolvedCoupon = await resolveAndEvaluateCoupon({
      restaurantId: params.restaurantId,
      code: cleanCoupon,
      orderContext: {
        branchId: params.branchId,
        channel: params.channel,
        orderType: params.orderType,
        subtotalINR: params.subtotalINR,
        lines: params.lines,
      },
      customerId: params.customerId,
      customerPhone: params.customerPhone,
      now: params.now,
    });
    if (params.rejectOnIneligible && !resolvedCoupon.evaluation.eligible) {
      return {
        error: {
          statusCode: 400,
          body: {
            error: resolvedCoupon.evaluation.reasonMessage,
            reasonCode: resolvedCoupon.evaluation.reasonCode,
          },
        },
        resolvedCoupon: null,
        resolvedVoucher: null,
      };
    }
  } else if (!params.removeAutoCoupon) {
    const elig = await findEligibleAndAutoApplyCoupons({
      restaurantId: params.restaurantId,
      orderContext: {
        branchId: params.branchId,
        channel: params.channel,
        orderType: params.orderType,
        subtotalINR: params.subtotalINR,
        lines: params.lines,
      },
      customerId: params.customerId,
      customerPhone: params.customerPhone,
      now: params.now,
    });
    if (elig.autoApply) {
      resolvedCoupon = {
        coupon: elig.autoApply.coupon,
        resolvedCode: elig.autoApply.coupon.code || elig.autoApply.coupon.name,
        codeDoc: null,
        customerId: params.customerId,
        evaluation: elig.autoApply.evaluation,
        autoApplied: true,
      };
    }
  }

  return { resolvedCoupon, resolvedVoucher };
}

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

async function computeServerBillPreview(params: {
  restaurantId: string;
  branchId?: string;
  channel: 'POS' | 'ONLINE';
  orderType: 'DINE_IN' | 'TAKEAWAY' | 'DELIVERY';
  enrichedItems: any[];
  engineLines: { menuItemId?: string; categoryId?: string; name?: string; quantity: number; lineTotalINR: number }[];
  customerPhone?: string;
  explicitCouponCode?: string;
  explicitVoucherCode?: string;
  removeAutoCoupon?: boolean;
  requestedRedeemPoints?: number;
  applyTierDiscount?: boolean;
  manualDiscountInput?: any;
  currentOrderId?: string;
  fallbackRequestedCouponCode?: string | null;
  fallbackRequestedVoucherCode?: string | null;
  req: AuthRequest;
}): Promise<{ statusCode: number; body: any }> {
  const {
    restaurantId,
    branchId,
    channel,
    orderType,
    enrichedItems,
    engineLines,
    customerPhone,
    explicitCouponCode,
    explicitVoucherCode,
    removeAutoCoupon = false,
    requestedRedeemPoints = 0,
    applyTierDiscount = false,
    manualDiscountInput,
    currentOrderId,
    fallbackRequestedCouponCode = null,
    fallbackRequestedVoucherCode = null,
    req,
  } = params;

  const lineItems = buildLineItems(enrichedItems as any);
  const subtotal = +lineItems.reduce((s, l) => s + l.lineTotal, 0).toFixed(2);
  const now = new Date();

  const [previewSettings, previewCustDoc, evalRes] = await Promise.all([
    getOrInitSettings(restaurantId),
    customerPhone ? Customer.findByPhone(restaurantId, customerPhone) : Promise.resolve(null),
    evaluateLoyalty({
      restaurantId,
      branchId,
      customer: customerPhone ? { phone: customerPhone } : undefined,
      channel,
      orderType,
      lines: engineLines,
      subtotalINR: subtotal,
      discountsINR: 0,
      taxINR: 0,
      grandTotalINR: subtotal,
      at: now,
    }),
  ]);

  const offerRes = await resolveBillingOfferSlot({
    restaurantId,
    explicitCouponCode,
    explicitVoucherCode,
    removeAutoCoupon,
    branchId,
    channel,
    orderType,
    subtotalINR: subtotal,
    lines: engineLines,
    customerId: previewCustDoc?._id?.toString(),
    customerPhone: customerPhone || undefined,
    currentOrderId,
    now,
  });
  if (offerRes.error) {
    return { statusCode: offerRes.error.statusCode, body: offerRes.error.body };
  }
  const { resolvedCoupon, resolvedVoucher } = offerRes;

  const manualDiscountINR = manualDiscountInput
    ? validateManualDiscount(req, manualDiscountInput, subtotal)
    : 0;

  const previewPipeline = computeDiscountPipeline({
    subtotalINR: subtotal,
    coupon: resolvedCoupon
      ? {
          couponId: resolvedCoupon.coupon?._id?.toString(),
          code: resolvedCoupon.resolvedCode,
          name: resolvedCoupon.coupon?.name,
          type: resolvedCoupon.coupon?.type,
          evaluation: resolvedCoupon.evaluation,
          stacking: resolvedCoupon.coupon?.stacking,
        }
      : null,
    voucher: resolvedVoucher?.voucher
      ? {
          voucherId: resolvedVoucher.voucher._id.toString(),
          code: resolvedVoucher.resolvedCode,
          name: resolvedVoucher.voucher.templateSnapshot?.name,
          templateKind: resolvedVoucher.voucher.templateSnapshot?.kind,
          evaluation: resolvedVoucher.evaluation,
        }
      : null,
    tierDiscountPercent: evalRes.tier?.discountPercent || 0,
    applyTierDiscount,
    requestedRedeemPoints: Number.isFinite(requestedRedeemPoints) ? Math.max(0, requestedRedeemPoints) : 0,
    customerAvailableBalance: evalRes.availableBalance || 0,
    customerExists: Boolean(previewCustDoc),
    loyaltySettings: previewSettings,
    manualDiscountINR,
  });

  let dailyCapError: string | null = null;
  let dailyCapMaxAllowed: number | null = null;
  if (previewCustDoc && previewPipeline.redeemedPoints > 0) {
    const dailyCap = await assertDailyPointsRedeemCap({
      restaurantId,
      customerId: previewCustDoc._id,
      requestedPoints: previewPipeline.redeemedPoints,
      settings: previewSettings,
    });
    if (dailyCap.error) {
      dailyCapError = dailyCap.error;
      dailyCapMaxAllowed = dailyCap.remainingDailyCap ?? 0;
    }
  }

  const outletCtx = await resolveOutletContext(restaurantId, branchId);
  const taxRes = computeOrderAndTax(lineItems as any, {
    currencyCode: outletCtx.currencyCode,
    countryCode: outletCtx.countryCode,
    taxConfig: outletCtx.taxConfig,
    totalDiscountINR: previewPipeline.totalDiscountINR,
    offerDiscountINR: previewPipeline.offerDiscountINR,
    offerAllocations: [
      ...(resolvedCoupon?.evaluation?.allocations || []),
      ...(resolvedVoucher?.evaluation?.allocations || []),
    ],
    gstLineLevelDiscountAllocation: outletCtx.gstLineLevelDiscountAllocation,
  });
  const gstBreakup = taxRes.gstBreakup;
  const totalGST = taxRes.totalTax;
  const rounded = taxRes.grandTotal;
  const roundOff = taxRes.roundOff;

  // Re-evaluate post-discount earn preview cleanly if discounts > 0
  const postDiscountEval =
    previewPipeline.totalDiscountINR > 0 && customerPhone
      ? await evaluateLoyalty({
          restaurantId,
          branchId,
          customer: { id: previewCustDoc?._id?.toString(), phone: customerPhone },
          channel,
          orderType,
          lines: engineLines,
          subtotalINR: subtotal,
          discountsINR: previewPipeline.totalDiscountINR,
          taxINR: totalGST,
          grandTotalINR: rounded,
          at: now,
        })
      : evalRes;

  const [activeVouchers, activeRewards, stampsPreview, walletSummary, couponCandidates, insightsPayload] =
    await Promise.all([
      previewCustDoc
        ? RewardVoucher.find({
            restaurantId,
            customerId: previewCustDoc._id,
            status: 'ISSUED',
            expiresAt: { $gt: now },
          })
            .sort({ expiresAt: 1 })
            .lean()
        : Promise.resolve([]),
      previewCustDoc && Boolean(previewSettings.isEnabled) && Boolean(previewSettings.rewardsEnabled)
        ? LoyaltyReward.find({ restaurantId, isActive: true }).sort({ sortOrder: 1, costPoints: 1 }).lean()
        : Promise.resolve([]),
      previewCustDoc
        ? getStampsPreviewForOrder({
            restaurantId,
            customerId: previewCustDoc._id.toString(),
            branchId,
            channel,
            orderType,
            subtotalINR: subtotal,
            grandTotalINR: rounded,
            lines: engineLines,
            now,
          })
        : Promise.resolve([]),
      buildWalletPreviewSummary({
        restaurantId,
        branchId,
        customerId: previewCustDoc?._id?.toString(),
        billTotalINR: rounded,
      }),
      findEligibleAndAutoApplyCoupons({
        restaurantId,
        orderContext: {
          branchId,
          channel,
          orderType,
          subtotalINR: subtotal,
          lines: engineLines,
          hasTierDiscount: applyTierDiscount && previewPipeline.tierDiscountINR > 0,
          hasPointsRedemption: previewPipeline.redeemedPoints > 0,
        },
        customerPhone: customerPhone || undefined,
        now,
      }).catch(() => ({ suggestions: [], autoApply: null })),
      previewCustDoc
        ? getCustomerInsightsAndSuggestions({
            restaurantId,
            customerId: previewCustDoc._id.toString(),
            now,
          }).catch(() => ({ insights: null, suggestions: [] }))
        : Promise.resolve({ insights: null, suggestions: [] }),
    ]);

  const claimableRewards = previewCustDoc
    ? await Promise.all(
        activeRewards.map(async (rw: any) => {
          const chk = await checkRewardClaimEligibility({
            restaurantId,
            customer: previewCustDoc,
            reward: rw,
            maxActiveVouchersPerCustomer: previewSettings.maxActiveVouchersPerCustomer || 10,
            now,
          });
          return {
            ...rw,
            canClaim: chk.canClaim,
            lockedReason: chk.lockedReason || null,
            lockedMessage: chk.message || null,
          };
        })
      )
    : [];

  const isLoyaltyEnabled = Boolean(previewSettings.isEnabled);
  const maxRedeemablePts =
    typeof evalRes.maxRedeemablePoints === 'number'
      ? Math.min(evalRes.maxRedeemablePoints, previewPipeline.maxRedeemablePoints)
      : previewPipeline.maxRedeemablePoints;

  const baseTaxRes = computeOrderAndTax(lineItems, {
    currencyCode: outletCtx.currencyCode,
    countryCode: outletCtx.countryCode,
    taxConfig: outletCtx.taxConfig,
    totalDiscountINR: 0,
  });
  const baseGstBreakup = baseTaxRes.gstBreakup;
  const baseTotalGST = baseTaxRes.totalTax;
  const baseRounded = baseTaxRes.grandTotal;
  const baseRoundOff = baseTaxRes.roundOff;

  return {
    statusCode: 200,
    body: {
      currencyCode: outletCtx.currencyCode,
      currencySymbol: outletCtx.currencySymbol,
      locale: outletCtx.locale,
      decimals: outletCtx.decimals,
      taxConfig: outletCtx.taxConfig,
      lineItems,
      subtotalINR: subtotal,
      baseGstBreakup,
      baseTaxBreakup: baseTaxRes.taxBreakup,
      baseTotalGSTINR: baseTotalGST,
      baseGrandTotalINR: baseRounded,
      baseRoundOff,
      gstBreakup,
      taxBreakup: taxRes.taxBreakup,
      totalGSTINR: totalGST,
      serviceChargeRate: taxRes.serviceChargeRate,
      serviceChargeINR: taxRes.serviceChargeAmount,
      serviceChargeLabel: outletCtx.taxConfig.serviceChargeLabel || 'Service Charge',
      grandTotalINR: rounded,
      roundOff,
      requestedCouponCode: fallbackRequestedCouponCode,
      requestedVoucherCode: fallbackRequestedVoucherCode,
      appliedCoupon:
        resolvedCoupon?.coupon && resolvedCoupon.evaluation?.eligible
          ? {
              couponId: resolvedCoupon.coupon._id.toString(),
              name: resolvedCoupon.coupon.name,
              code: resolvedCoupon.resolvedCode,
              type: resolvedCoupon.coupon.type,
              discountINR: previewPipeline.couponDiscountINR,
              allocations: resolvedCoupon.evaluation.allocations,
              autoApplied: Boolean(resolvedCoupon.autoApplied),
            }
          : null,
      couponEvaluation: resolvedCoupon?.evaluation || null,
      appliedVoucher:
        resolvedVoucher?.voucher && resolvedVoucher.evaluation?.eligible
          ? {
              voucherId: resolvedVoucher.voucher._id.toString(),
              name: resolvedVoucher.voucher.templateSnapshot?.name,
              code: resolvedVoucher.resolvedCode,
              templateKind: resolvedVoucher.voucher.templateSnapshot?.kind,
              discountINR: previewPipeline.voucherDiscountINR,
              allocations: resolvedVoucher.evaluation.allocations,
            }
          : null,
      voucherEvaluation: resolvedVoucher?.evaluation || null,
      suggestedAddition: resolvedVoucher?.evaluation?.suggestedAddition || null,
      couponSuggestions: couponCandidates.suggestions || [],
      autoApplyCoupon: couponCandidates.autoApply || null,
      activeVouchers,
      claimableRewards,
      stampsPreview,
      wallet: walletSummary,
      pipeline: previewPipeline,
      customer: previewCustDoc
        ? {
            _id: previewCustDoc._id,
            name: previewCustDoc.name,
            phone: previewCustDoc.phone,
            tier: previewCustDoc.tier,
            segment: previewCustDoc.segment,
            loyaltyPoints: previewCustDoc.loyaltyPoints,
            heldPoints: previewCustDoc.heldPoints || 0,
            availablePoints: Math.max(
              0,
              (previewCustDoc.loyaltyPoints || 0) - (previewCustDoc.heldPoints || 0)
            ),
            tierValidUntil: previewCustDoc.tierValidUntil || null,
            totalVisits: previewCustDoc.totalVisits,
            totalSpend: previewCustDoc.totalSpend,
          }
        : null,
      isLoyaltyEnabled,
      pointsPerRupeeRedemption: previewSettings.pointsPerRupeeRedemption ?? 10,
      minimumRedemptionPoints: previewSettings.minimumRedemptionPoints ?? 500,
      maxRedemptionPercent: previewSettings.maxRedemptionPercent ?? 100,
      tierDiscountPercent: evalRes.tier?.discountPercent || 0,
      earnPreview: postDiscountEval.earnPreview,
      maxRedeemablePoints: maxRedeemablePts,
      redemptionOtpThresholdPoints: evalRes.redemptionOtpThresholdPoints ?? null,
      maxPointsRedeemedPerCustomerPerDay: evalRes.maxPointsRedeemedPerCustomerPerDay ?? null,
      remainingDailyRedeemPoints:
        dailyCapMaxAllowed !== null
          ? dailyCapMaxAllowed
          : evalRes.remainingDailyRedeemPoints ?? null,
      dailyCapError,
      expiringSoon: evalRes.expiringSoon,
      loyaltyRulesApplied: postDiscountEval.earnPreview.breakdown,
      insights: insightsPayload.insights,
      suggestions: insightsPayload.suggestions,
    },
  };
}

export const previewBill = async (req: AuthRequest, res: Response) => {
  try {
    const { orderId } = req.params;
    const order = await Order.findOne({ _id: orderId, restaurantId: req.user!.restaurantId });
    if (!order) return res.status(404).json({ error: 'Order not found' });
    try {
      assertWaiterCanAccessOrder(req, order, { restrictCompletedForOtherWaiter: true });
    } catch (err) {
      if (err instanceof AppError) return res.status(err.statusCode).json({ error: err.message, code: err.errorCode });
      throw err;
    }

    const menuItemIds = order.items
      .map((i) => i.menuItemId)
      .filter((id) => id && id.toString() !== '000000000000000000000000');
    const menuItems = menuItemIds.length > 0 ? await MenuItem.find({ _id: { $in: menuItemIds } }) : [];

    const enrichedItems = order.items.map((i) => {
      const mi = menuItems.find((m) => m._id.toString() === i.menuItemId?.toString());
      return {
        ...(i as any).toObject(),
        gstSlab: (i as any).gstSlab ?? mi?.gstSlab ?? 0,
        hindiName: mi?.hindiName,
      };
    });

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

    const explicitCodeQuery = typeof req.query.couponCode === 'string' ? req.query.couponCode.trim().toUpperCase() : '';
    const explicitVoucherQuery = typeof req.query.voucherCode === 'string' ? req.query.voucherCode.trim().toUpperCase() : '';
    const explicitVoucherCode =
      explicitVoucherQuery || (!explicitCodeQuery && order.requestedVoucherCode ? order.requestedVoucherCode.trim().toUpperCase() : '');
    const explicitCode =
      explicitCodeQuery || (!explicitVoucherCode && order.requestedCouponCode ? order.requestedCouponCode.trim().toUpperCase() : '');
    const removeAuto = req.query.removeAutoCoupon === 'true';
    const requestedRedeemPoints = req.query.redeemPoints ? Number(req.query.redeemPoints) : 0;
    const applyTierDiscount = req.query.applyTierDiscount === 'true';
    const manualDiscountAmount = req.query.manualDiscountINR ? Number(req.query.manualDiscountINR) : 0;
    const manualDiscountInput =
      Number.isFinite(manualDiscountAmount) && manualDiscountAmount > 0
        ? { type: 'FLAT', value: manualDiscountAmount, approvedBy: req.user!.name }
        : undefined;

    const previewRes = await computeServerBillPreview({
      restaurantId: req.user!.restaurantId as string,
      branchId: order.branchId?.toString() || req.user!.branchId,
      channel: order.isOnlineOrder ? 'ONLINE' : 'POS',
      orderType: order.tableNumber === 'TAKEAWAY' ? 'TAKEAWAY' : 'DINE_IN',
      enrichedItems,
      engineLines,
      customerPhone: previewPhone || undefined,
      explicitCouponCode: explicitCode,
      explicitVoucherCode,
      removeAutoCoupon: removeAuto,
      requestedRedeemPoints,
      applyTierDiscount,
      manualDiscountInput,
      currentOrderId: order._id.toString(),
      fallbackRequestedCouponCode: order.requestedCouponCode || null,
      fallbackRequestedVoucherCode: order.requestedVoucherCode || null,
      req,
    });
    if (previewRes.statusCode !== 200) {
      return res.status(previewRes.statusCode).json(previewRes.body);
    }

    const d = previewRes.body;
    const authoritativeMode =
      req.query.authoritative === '1' ||
      req.query.authoritative === 'true' ||
      requestedRedeemPoints > 0 ||
      applyTierDiscount ||
      manualDiscountAmount > 0 ||
      Boolean(explicitCodeQuery) ||
      Boolean(explicitVoucherQuery);

    return res.json({
      order,
      ...d,
      // Legacy top-level GST/grandTotal when no discount intent params requested; post-discount otherwise
      gstBreakup: authoritativeMode ? d.gstBreakup : d.baseGstBreakup,
      totalGSTINR: authoritativeMode ? d.totalGSTINR : d.baseTotalGSTINR,
      grandTotalINR: authoritativeMode ? d.grandTotalINR : d.baseGrandTotalINR,
      roundOff: authoritativeMode ? d.roundOff : d.baseRoundOff,
      serverPreview: {
        subtotalINR: d.subtotalINR,
        gstBreakup: d.gstBreakup,
        totalGSTINR: d.totalGSTINR,
        grandTotalINR: d.grandTotalINR,
        roundOff: d.roundOff,
        pipeline: d.pipeline,
        earnPreview: d.earnPreview,
        maxRedeemablePoints: d.maxRedeemablePoints,
        redemptionOtpThresholdPoints: d.redemptionOtpThresholdPoints,
        remainingDailyRedeemPoints: d.remainingDailyRedeemPoints,
        dailyCapError: d.dailyCapError,
      },
    });
  } catch (err) {
    return res.status(500).json({ error: 'Server error' });
  }
};

export const previewDirectBill = async (req: AuthRequest, res: Response) => {
  try {
    const restaurantId = req.user!.restaurantId as string;
    const branchId = getCreateBranchId(req)?.toString() || req.user!.branchId;
    const {
      items = [],
      orderType = 'TAKEAWAY',
      discount,
      customerPhone,
      redeemPoints,
      couponCode,
      voucherCode,
      removeAutoCoupon = false,
      applyTierDiscount = false,
    } = req.body || {};

    if (!Array.isArray(items) || items.length === 0) {
      return res.json({
        lineItems: [],
        subtotalINR: 0,
        gstBreakup: [],
        totalGSTINR: 0,
        grandTotalINR: 0,
        roundOff: 0,
        pipeline: {
          subtotalINR: 0,
          couponDiscountINR: 0,
          couponApplied: false,
          voucherDiscountINR: 0,
          voucherApplied: false,
          tierDiscountINR: 0,
          pointsDiscountINR: 0,
          redeemedPoints: 0,
          maxRedeemablePoints: 0,
          manualDiscountINR: 0,
          totalDiscountINR: 0,
          netAfterDiscountsINR: 0,
        },
        earnPreview: { totalPoints: 0, breakdown: [] },
        maxRedeemablePoints: 0,
        activeVouchers: [],
        claimableRewards: [],
        stampsPreview: [],
        suggestions: [],
        couponSuggestions: [],
      });
    }

    const formattedItems = await resolveCatalogItems(restaurantId, branchId, items, {
      allowCustomItems: true,
      defaultSentToKitchen: false,
    });
    const menuIds = formattedItems
      .filter((fi) => fi.menuItemId && fi.menuItemId.toString() !== '000000000000000000000000')
      .map((fi) => fi.menuItemId!);
    const menuDocs = menuIds.length > 0 ? await MenuItem.find({ _id: { $in: menuIds } }).select('categoryId').lean() : [];
    const catMap = new Map(menuDocs.map((m: any) => [m._id.toString(), m.categoryId?.toString()]));
    const engineLines = formattedItems.map((fi) => ({
      menuItemId: fi.menuItemId?.toString(),
      categoryId: fi.menuItemId ? catMap.get(fi.menuItemId.toString()) : undefined,
      name: fi.name,
      quantity: fi.quantity,
      lineTotalINR: +(fi.priceAtOrderTime * fi.quantity).toFixed(2),
    }));

    const out = await computeServerBillPreview({
      restaurantId,
      branchId,
      channel: 'POS',
      orderType: ['DINE_IN', 'TAKEAWAY', 'DELIVERY'].includes(orderType) ? orderType : 'TAKEAWAY',
      enrichedItems: formattedItems,
      engineLines,
      customerPhone: typeof customerPhone === 'string' && customerPhone.trim() ? customerPhone.trim() : undefined,
      explicitCouponCode: typeof couponCode === 'string' && couponCode.trim() ? couponCode.trim().toUpperCase() : undefined,
      explicitVoucherCode: typeof voucherCode === 'string' && voucherCode.trim() ? voucherCode.trim().toUpperCase() : undefined,
      removeAutoCoupon: Boolean(removeAutoCoupon),
      requestedRedeemPoints: redeemPoints ? Number(redeemPoints) : 0,
      applyTierDiscount: Boolean(applyTierDiscount),
      manualDiscountInput: discount,
      req,
    });
    return res.status(out.statusCode).json(out.body);
  } catch (err: any) {
    if (err instanceof AppError || err?.isOperational) {
      return res.status(err.statusCode || 400).json({ error: err.message, ...(err.errorCode ? { errorCode: err.errorCode } : {}) });
    }
    console.error('[BillingPreviewDirect] Error:', err);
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

    const branchIdForCtx = req.user!.branchId || (typeof req.headers['x-branch-id'] === 'string' && req.headers['x-branch-id'] !== 'all' ? req.headers['x-branch-id'] : undefined);
    const outletCtx = await resolveOutletContext(req.user!.restaurantId as string, branchIdForCtx);
    const factor = 10 ** outletCtx.decimals;
    const rpOrder = await razorpay.orders.create({
      amount: Math.round(verifiedAmountINR * factor), // currency minor units
      currency: outletCtx.currencyCode,
      receipt: `rcpt_${Date.now()}`,
      notes: orderId ? { order_id: String(orderId) } : undefined,
    });
    return res.json({ razorpayOrderId: rpOrder.id, amount: rpOrder.amount, currency: outletCtx.currencyCode });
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
    const isLoyaltyEnabled = Boolean(settings.isEnabled);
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
    const couponDiscHint = Number(req.query.couponDiscountINR || 0);
    const evalRes = await evaluateLoyalty({
      restaurantId,
      customer: { id: customer._id.toString(), phone: customer.phone },
      channel: 'POS',
      orderType: 'DINE_IN',
      lines: [],
      subtotalINR: Number.isFinite(subtotalHint) && subtotalHint > 0 ? subtotalHint : 0,
      discountsINR: Number.isFinite(couponDiscHint) && couponDiscHint > 0 ? couponDiscHint : 0,
      taxINR: 0,
      grandTotalINR: Number.isFinite(subtotalHint) && subtotalHint > 0 ? subtotalHint : 0,
      at: new Date(),
    });

    const lookupPipe = computeDiscountPipeline({
      subtotalINR: Number.isFinite(subtotalHint) && subtotalHint > 0 ? subtotalHint : 0,
      loyaltySettings: settings,
      customerAvailableBalance: evalRes.availableBalance ?? Math.max(0, (customer.loyaltyPoints || 0) - (customer.heldPoints || 0)),
      manualDiscountINR: Number.isFinite(couponDiscHint) && couponDiscHint > 0 ? couponDiscHint : 0,
    });

    const lookupNow = new Date();
    const [activeVouchers, activeRewards, stampsPreview, walletSummary, insightsPayload] = await Promise.all([
      RewardVoucher.find({
        restaurantId,
        customerId: customer._id,
        status: 'ISSUED',
        expiresAt: { $gt: lookupNow },
      })
        .sort({ expiresAt: 1 })
        .lean(),
      LoyaltyReward.find({ restaurantId, isActive: true })
        .sort({ sortOrder: 1, costPoints: 1 })
        .lean(),
      getStampsPreviewForOrder({
        restaurantId,
        customerId: customer._id.toString(),
        channel: 'POS',
        orderType: 'DINE_IN',
        subtotalINR: Number.isFinite(subtotalHint) && subtotalHint > 0 ? subtotalHint : 0,
        grandTotalINR: Number.isFinite(subtotalHint) && subtotalHint > 0 ? subtotalHint : 0,
        lines: [],
        now: lookupNow,
      }),
      buildWalletPreviewSummary({
        restaurantId,
        branchId: req.user!.branchId,
        customerId: customer._id.toString(),
        billTotalINR: Number.isFinite(subtotalHint) && subtotalHint > 0 ? subtotalHint : undefined,
      }),
      getCustomerInsightsAndSuggestions({
        restaurantId,
        customerId: customer._id.toString(),
        now: lookupNow,
      }).catch(() => ({ insights: null, suggestions: [] })),
    ]);

    const claimableRewards = await Promise.all(
      activeRewards.map(async (rw: any) => {
        const elig = await checkRewardClaimEligibility({
          restaurantId,
          customer,
          reward: rw,
          maxActiveVouchersPerCustomer: settings.maxActiveVouchersPerCustomer || 10,
          now: lookupNow,
        });
        return {
          ...rw,
          canClaim: elig.canClaim,
          lockedReason: elig.lockedReason || null,
          lockedMessage: elig.message || null,
        };
      })
    );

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
      rewardsEnabled: Boolean(settings.rewardsEnabled),
      stampsEnabled: Boolean(settings.stampsEnabled),
      tierMode: evalRes.tierMode || settings.tierMode || 'LIFETIME',
      tierValidUntil: evalRes.tierValidUntil || customer.tierValidUntil || null,
      ...(evalRes.spendNeededToRetain !== undefined ? { spendNeededToRetain: evalRes.spendNeededToRetain } : {}),
      tierDiscountPercent: evalRes.tier?.discountPercent ?? tierConfig?.discountPercent ?? 0,
      tierPerks: evalRes.tier?.perks ?? tierConfig?.perks ?? [],
      pointsPerRupeeRedemption: settings.pointsPerRupeeRedemption,
      minimumRedemptionPoints: settings.minimumRedemptionPoints,
      maxRedemptionPercent: settings.maxRedemptionPercent ?? 100,
      redemptionValuePerPoint: +(1 / settings.pointsPerRupeeRedemption).toFixed(4),
      maxRedeemablePoints:
        subtotalHint > 0
          ? Math.min(lookupPipe.maxRedeemablePoints, evalRes.maxRedeemablePoints)
          : evalRes.maxRedeemablePoints,
      redemptionOtpThresholdPoints: evalRes.redemptionOtpThresholdPoints ?? null,
      maxPointsRedeemedPerCustomerPerDay: evalRes.maxPointsRedeemedPerCustomerPerDay ?? null,
      remainingDailyRedeemPoints: evalRes.remainingDailyRedeemPoints ?? null,
      earnPreview: evalRes.earnPreview,
      expiringSoon: evalRes.expiringSoon,
      loyaltyRulesApplied: evalRes.earnPreview.breakdown,
      vouchers: activeVouchers,
      claimableRewards,
      stampsPreview,
      wallet: walletSummary,
      insights: insightsPayload.insights,
      suggestions: insightsPayload.suggestions,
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
    try {
      assertWaiterCanAccessOrder(req, order);
    } catch (err) {
      if (err instanceof AppError) return res.status(err.statusCode).json({ error: err.message, code: err.errorCode });
      throw err;
    }
    if (order.status !== 'OPEN' && order.status !== 'BILLED') {
      return res.status(400).json({ error: 'Order is not open' });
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
         customer.birthdayMonth = getISTDateParts(customer.dob).month;
      } else if (customerDob === null) {
         customer.dob = undefined;
         customer.birthdayMonth = undefined;
      }
      
      await customer.save();
    } else if (customerName && typeof customerName === 'string' && customerName.trim()) {
      order.customerName = customerName.trim();
    }

    order.status = 'BILLED';
    order.billRequested = false;
    await order.save();
    await clearAnalyticsCache(restaurantId);

    // Notify Waiter/Customer via Socket.io
    emitToRoom(`restaurant_${restaurantId}_branch_${req.user!.branchId}`, 'order_update', { type: 'BILL_GENERATED', order });
    emitToRoom(`restaurant_${restaurantId}_branch_${req.user!.branchId}`, 'bill_requested', { tableNumber: order.tableNumber, orderId: order._id });
    
    emitToRoom(`order_${order._id}`, 'order_update', { type: 'BILL_GENERATED', order });

    return res.json({ message: 'Bill generated successfully', order });
  } catch (err) {
    return res.status(500).json({ error: 'Server error' });
  }
};

// ─── Process Payment & Generate Invoice ─────────────────────────────────────

export const processPayment = async (req: AuthRequest, res: Response) => {
  try {
    // Explicit fail-closed idempotency check for payment settlement when Redis is unavailable in production
    if (!ensureIdempotencyOr503(res, 'billing_pay', { failClosed: true })) {
      return;
    }
    const {
      orderId,
      orderType = 'DINE_IN',
      discount,
      payments,           // PaymentSplit[]
      paymentMode,
      amountPaidINR,
      walletAmountINR,
      walletOtpToken,
      customerPhone,
      customerName,
      customerDob,
      sendWhatsApp = true,
      sendToKitchen = false,
      referralCode,
      redeemPoints: pointsToRedeem,
      pointsOtpToken,
      couponCode,
      voucherCode,
      removeAutoCoupon = false,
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
    try {
      assertWaiterCanAccessOrder(req, order);
    } catch (err) {
      if (err instanceof AppError) return res.status(err.statusCode).json({ error: err.message, code: err.errorCode });
      throw err;
    }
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
        menuItemId: m.menuItemId?.toString(),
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

    // ─ Loyalty settings, customer & coupon pipeline ─────────────────────────
    const loyaltySettings = await getOrInitSettings(restaurantId as string);
    const isLoyaltyEnabled = Boolean(loyaltySettings.isEnabled);
    let loyaltyCustomer: any = null;
    let tierPct = 0;

    if (customerPhone) {
      loyaltyCustomer = await Customer.findByPhone(restaurantId, customerPhone);
      if (loyaltyCustomer && isLoyaltyEnabled && shouldApplyTierDiscount) {
        const tierConfig = resolveTier(loyaltyCustomer.totalSpend, loyaltySettings.tiers);
        tierPct = tierConfig?.discountPercent || 0;
      }
    }

    const menuCatMap = new Map(menuItemDocs.map((m: any) => [m._id.toString(), m.categoryId?.toString()]));
    const pipelineLines = [
      ...order.items.map((i: any) => ({
        menuItemId: i.menuItemId?.toString(),
        categoryId: menuCatMap.get(i.menuItemId?.toString() || ''),
        name: i.name,
        quantity: i.quantity,
        lineTotalINR: +(i.priceAtOrderTime * i.quantity).toFixed(2),
      })),
      ...retailLineItems.map((r: any) => ({
        name: r.name,
        quantity: r.quantity,
        lineTotalINR: r.lineTotal,
      })),
    ];

    const now = new Date();
    const offerRes = await resolveBillingOfferSlot({
      restaurantId: restaurantId as string,
      explicitCouponCode: typeof couponCode === 'string' ? couponCode : undefined,
      explicitVoucherCode: typeof voucherCode === 'string' ? voucherCode : undefined,
      removeAutoCoupon,
      branchId: order.branchId?.toString() || req.user!.branchId,
      channel: order.isOnlineOrder ? 'ONLINE' : 'POS',
      orderType: (orderType as any) || 'DINE_IN',
      subtotalINR: subtotal,
      lines: pipelineLines,
      customerId: loyaltyCustomer?._id?.toString(),
      customerPhone,
      currentOrderId: order._id.toString(),
      now,
      rejectOnIneligible: true,
    });
    if (offerRes.error) {
      return res.status(offerRes.error.statusCode).json(offerRes.error.body);
    }
    const { resolvedCoupon, resolvedVoucher } = offerRes;

    const manualDiscountINR = validateManualDiscount(req, discount, subtotal);
    const availableBalance = loyaltyCustomer
      ? Math.max(0, (loyaltyCustomer.loyaltyPoints || 0) - (loyaltyCustomer.heldPoints || 0))
      : 0;

    const pipeline = computeDiscountPipeline({
      subtotalINR: subtotal,
      coupon: resolvedCoupon
        ? {
            couponId: resolvedCoupon.coupon?._id?.toString(),
            code: resolvedCoupon.resolvedCode,
            name: resolvedCoupon.coupon?.name,
            type: resolvedCoupon.coupon?.type,
            evaluation: resolvedCoupon.evaluation,
            stacking: resolvedCoupon.coupon?.stacking,
          }
        : null,
      voucher: resolvedVoucher?.voucher
        ? {
            voucherId: resolvedVoucher.voucher._id.toString(),
            code: resolvedVoucher.resolvedCode,
            name: resolvedVoucher.voucher.templateSnapshot?.name,
            templateKind: resolvedVoucher.voucher.templateSnapshot?.kind,
            evaluation: resolvedVoucher.evaluation,
          }
        : null,
      tierDiscountPercent: tierPct,
      applyTierDiscount: shouldApplyTierDiscount,
      requestedRedeemPoints: pointsToRedeem ? Number(pointsToRedeem) : 0,
      customerAvailableBalance: availableBalance,
      customerExists: Boolean(loyaltyCustomer),
      loyaltySettings,
      manualDiscountINR,
    });

    if (pointsToRedeem && Number(pointsToRedeem) > 0 && pipeline.redemptionError) {
      return res.status(400).json({
        error: pipeline.redemptionError,
        ...(pipeline.redemptionMaxAllowedPoints !== undefined
          ? { maxAllowedPoints: pipeline.redemptionMaxAllowedPoints }
          : {}),
      });
    }

    if (loyaltyCustomer && pipeline.redeemedPoints > 0) {
      const dailyCap = await assertDailyPointsRedeemCap({
        restaurantId: restaurantId as string,
        customerId: loyaltyCustomer._id,
        requestedPoints: pipeline.redeemedPoints,
        settings: loyaltySettings,
      });
      if (dailyCap.error) {
        return res.status(400).json({
          error: dailyCap.error,
          errorCode: 'DAILY_REDEEM_CAP_EXCEEDED',
          maxAllowedPoints: dailyCap.remainingDailyCap ?? 0,
        });
      }
      if (isPointsRedeemOtpRequired(loyaltySettings, pipeline.redeemedPoints)) {
        await consumePosPointsRedeemOtpToken({
          token: pointsOtpToken,
          restaurantId: restaurantId as string,
          customerId: loyaltyCustomer._id.toString(),
          requiredPoints: pipeline.redeemedPoints,
        });
      }
    }

    const couponDiscountINR = pipeline.couponDiscountINR;
    const voucherDiscountINR = pipeline.voucherDiscountINR;
    const tierDiscountINR = pipeline.tierDiscountINR;
    const loyaltyRedemptionDiscount = pipeline.pointsDiscountINR;
    const flatDiscount = pipeline.totalDiscountINR;

    const effectiveBranchId = order.branchId?.toString() || req.user!.branchId;
    const outletCtx = await resolveOutletContext(restaurantId as string, effectiveBranchId);

    const allSubtotal = subtotal;
    const taxRes = computeOrderAndTax(allLineItems as any, {
      currencyCode: outletCtx.currencyCode,
      countryCode: outletCtx.countryCode,
      taxConfig: outletCtx.taxConfig,
      totalDiscountINR: flatDiscount,
      offerDiscountINR: pipeline.offerDiscountINR,
      offerAllocations: pipeline.voucherApplied
        ? resolvedVoucher?.evaluation?.allocations
        : pipeline.couponApplied
          ? resolvedCoupon?.evaluation?.allocations
          : [],
      gstLineLevelDiscountAllocation: outletCtx.gstLineLevelDiscountAllocation,
    });
    const gstBreakup = taxRes.gstBreakup;
    const lineDiscounts = taxRes.lineDiscounts;
    const persistedLineItems = allLineItems.map((li: any, idx: number) => ({
      ...li,
      discountINR: lineDiscounts[idx] ?? 0,
    }));
    const totalGST = taxRes.totalTax;
    const roundOff = taxRes.roundOff;
    const grandTotal = taxRes.grandTotal;

    let branchPrefix: string | undefined;
    if (effectiveBranchId) {
      const branch = await Branch.findOne({ _id: effectiveBranchId, restaurantId }).select('invoicePrefix').lean() as any;
      branchPrefix = branch?.invoicePrefix;
    }

    const walletAlloc = await validateAndResolveWalletPayment({
      restaurantId: restaurantId as string,
      branchId: effectiveBranchId,
      paymentMode,
      payments,
      walletAmountINR: walletAmountINR !== undefined ? Number(walletAmountINR) : undefined,
      walletOtpToken,
      grandTotalINR: grandTotal,
      customer: loyaltyCustomer,
    });

    let redeemedNewBalance: number | undefined;
    const invoice = await runInTransaction(async (session) => {
      const sessionOpt = session ? { session } : {};
      let standaloneDebited = false;
      let standaloneCouponCommitted = false;
      let standaloneVoucherCommitted = false;
      let standaloneWalletDebited = false;

      if (pipeline.couponApplied && resolvedCoupon?.coupon) {
        const couponCommit = await reserveOrCommitCoupon({
          restaurantId: restaurantId as string,
          coupon: resolvedCoupon.coupon,
          codeId: resolvedCoupon.codeDoc?._id || null,
          code: resolvedCoupon.resolvedCode,
          customerId: resolvedCoupon.customerId || loyaltyCustomer?._id || null,
          orderId: order._id as any,
          channel: order.isOnlineOrder ? 'ONLINE' : 'POS',
          discountINR: couponDiscountINR,
          mode: 'COMMIT',
          now,
          session,
        });
        if (!session && !couponCommit.alreadyApplied) standaloneCouponCommitted = true;
      }

      if (pipeline.voucherApplied && resolvedVoucher?.voucher && loyaltyCustomer) {
        const voucherCommit = await reserveOrCommitVoucher({
          restaurantId: restaurantId as string,
          voucherId: resolvedVoucher.voucher._id,
          customerId: loyaltyCustomer._id,
          orderId: order._id as any,
          discountINR: voucherDiscountINR,
          mode: 'COMMIT',
          now,
          session,
        });
        if (!session && !voucherCommit.alreadyApplied) standaloneVoucherCommitted = true;
      }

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
        if (!session && !redeemRes.alreadyApplied) standaloneDebited = true;
      }

      // Debit wallet inside the same transaction (or standalone before invoice write + compensate on failure)
      if (walletAlloc.requestedWalletPaise > 0 && loyaltyCustomer) {
        const walletSpendRes = await spendFromWallet({
          restaurantId: restaurantId as string,
          customerId: loyaltyCustomer._id.toString(),
          amountPaise: walletAlloc.requestedWalletPaise,
          orderId: (order._id as any).toString(),
          channel: order.isOnlineOrder ? 'ONLINE' : 'POS',
          actorUserId: req.user!.userId?.toString(),
          reason: `POS bill settlement for order ${order._id.toString()}`,
          session,
          now,
        });
        if (!session && !walletSpendRes.alreadyApplied) standaloneWalletDebited = true;
      }

      try {
        // Atomically deduct retail stock + append StockLog SALE audit entries (rolls back on error)
        const linesToDeduct = [
          ...(Array.isArray(retailItems)
            ? retailItems.map((r: any) => ({
                retailItemId: (r._id || r.retailItemId)?.toString(),
                quantity: Number(r.quantity),
                name: r.name,
              }))
            : []),
          ...(order.items || [])
            .filter((item: any) => item.isRetailItem && item.retailItemId)
            .map((item: any) => ({
              retailItemId: item.retailItemId.toString(),
              quantity: Number(item.quantity),
              name: item.name,
            })),
        ];

        await deductRetailStockWithLog({
          req,
          restaurantId: restaurantId as string,
          lines: linesToDeduct,
          note: `POS invoice sale (Order ${order._id.toString()})`,
          session,
        });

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
              sequenceBranchId ? new mongoose.Types.ObjectId(sequenceBranchId as string) : undefined,
              undefined,
              outletCtx.timezone
            );

            const invoiceNumber = generateInvoiceNumber(seq, branchPrefix, outletCtx.timezone);
            const { english: totalInWords, hindi: totalInWordHindi } = amountInWords(grandTotal, outletCtx.currencyCode);

            const [doc] = await Invoice.create(
              [{
                invoiceNumber,
                restaurantId,
                branchId: effectiveBranchId || undefined,
                orderId: order._id,
                tableNumber: order.tableNumber || 'DIRECT',
                waiterName: order.waiterName || req.user!.name || 'Staff',
                orderType,
                lineItems: persistedLineItems,
                subtotalINR: allSubtotal,
                gstBreakup,
                taxBreakup: taxRes.taxBreakup,
                totalGSTINR: totalGST,
                currencyCode: outletCtx.currencyCode,
                currencySymbol: outletCtx.currencySymbol,
                taxMode: outletCtx.taxConfig.mode,
                taxPricingMode: outletCtx.taxConfig.pricingMode,
                taxLabel: outletCtx.taxConfig.taxLabel,
                taxIdLabel: outletCtx.taxConfig.taxIdLabel,
                taxRegistrationNumber: outletCtx.taxConfig.registrationNumber,
                serviceChargeRate: taxRes.serviceChargeRate,
                serviceChargeINR: taxRes.serviceChargeAmount,
                serviceChargeLabel: outletCtx.taxConfig.serviceChargeLabel || 'Service Charge',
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
                payments: walletAlloc.resolvedPayments,
                paymentMode,
                amountPaidINR: amountPaidINR ?? grandTotal,
                walletPaidINR: walletAlloc.requestedWalletINR,
                changeINR: Math.max(0, (amountPaidINR ?? grandTotal) - grandTotal),
                totalInWords,
                totalInWordHindi,
                razorpayOrderId,
                razorpayPaymentId,
                customerPhone,
                customerName,
                dailySequence: seq,
                ...(pipeline.couponApplied && resolvedCoupon?.coupon
                  ? {
                      couponSnapshot: {
                        couponId: resolvedCoupon.coupon._id.toString(),
                        name: resolvedCoupon.coupon.name,
                        code: resolvedCoupon.resolvedCode,
                        type: resolvedCoupon.coupon.type,
                        discountINR: couponDiscountINR,
                        allocations: resolvedCoupon.evaluation.allocations || [],
                      },
                    }
                  : {}),
                ...(pipeline.voucherApplied && resolvedVoucher?.voucher
                  ? {
                      voucherSnapshot: {
                        kind: 'VOUCHER' as const,
                        voucherId: resolvedVoucher.voucher._id.toString(),
                        rewardId: resolvedVoucher.voucher.rewardId?.toString(),
                        source: resolvedVoucher.voucher.source,
                        name: resolvedVoucher.voucher.templateSnapshot?.name || 'Voucher',
                        code: resolvedVoucher.resolvedCode,
                        templateKind: resolvedVoucher.voucher.templateSnapshot?.kind,
                        discountINR: voucherDiscountINR,
                        allocations: resolvedVoucher.evaluation.allocations || [],
                      },
                    }
                  : {}),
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
        order.billRequested = false;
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
        if (standaloneCouponCommitted) {
          await releaseOrReverseCoupon({
            restaurantId: restaurantId as string,
            orderId: (order._id as any).toString(),
            reason: 'Invoice creation failed (standalone compensation)',
            targetStatus: 'RELEASED',
          }).catch((compErr) => console.error('[Coupon] Compensating release failed:', compErr));
        }
        if (standaloneVoucherCommitted) {
          await releaseOrReverseVoucher({
            restaurantId: restaurantId as string,
            orderId: (order._id as any).toString(),
          }).catch((compErr) => console.error('[Voucher] Compensating release failed:', compErr));
        }
        if (standaloneWalletDebited) {
          await reverseWalletSpend({
            restaurantId: restaurantId as string,
            orderId: (order._id as any).toString(),
            reason: 'Invoice creation failed (standalone compensation)',
            actorUserId: req.user!.userId?.toString(),
            idempotencyKey: `walletcomp:${(order._id as any).toString()}`,
          }).catch((compErr) => console.error('[Wallet] Compensating reversal failed:', compErr));
        }
        throw txErr;
      }
    });

    // ─ Loyalty: commit via LoyaltyEngine (after commit, non-fatal & idempotent) ─────
    let loyaltyInfo: any = null;
    if (customerPhone && (grandTotal > 0 || voucherDiscountINR > 0 || couponDiscountINR > 0)) {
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
          walletPaidINR: walletAlloc.requestedWalletINR,
          requestedRedeemPoints: Number(pointsToRedeem || 0),
          at: new Date(),
          applyTierDiscount: shouldApplyTierDiscount,
          skipRedemption: true,
        });

        snap.pointsRedeemed = pointsToRedeem ? Number(pointsToRedeem) : 0;
        snap.redemptionDiscountINR = loyaltyRedemptionDiscount;
        snap.tierDiscountINR = tierDiscountINR;
        await Invoice.updateOne({ _id: invoice._id, restaurantId }, { $set: { loyaltySnapshot: snap } });

        loyaltyInfo = {
          customerId: snap.customerId,
          customerName: snap.customerName,
          tier: snap.tier,
          pointsEarned: snap.pointsEarned,
          pointsRedeemed: snap.pointsRedeemed,
          newBalance: loyaltySettings.isEnabled ? snap.newBalance : (redeemedNewBalance ?? snap.newBalance),
          tierDiscountINR,
          loyaltyRedemptionDiscountINR: loyaltyRedemptionDiscount,
        };

        // Schedule feedback SMS (30-min delay via async setTimeout — in production use Bull queue)
        if (snap.customerId && loyaltySettings.msg91AuthKey) {
          const custDoc = await Customer.findOne({ _id: snap.customerId, restaurantId }).select('smsOptIn').lean();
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

    if (customerPhone && req.body?.consent && typeof req.body.consent === 'object') {
      try {
        const custForConsent = await Customer.findByPhone(restaurantId, customerPhone);
        if (custForConsent) {
          if (req.body.consent.preferredLanguage === 'en' || req.body.consent.preferredLanguage === 'hi') {
            custForConsent.preferredLanguage = req.body.consent.preferredLanguage;
            await custForConsent.save();
          }
          await recordConsentChangesBatch({
            restaurantId: restaurantId as any,
            customer: custForConsent,
            whatsappMarketing: req.body.consent.whatsappMarketing,
            whatsappLoyaltyUpdates: req.body.consent.whatsappLoyaltyUpdates,
            smsMarketing: req.body.consent.smsMarketing,
            smsLoyaltyUpdates: req.body.consent.smsLoyaltyUpdates,
            source: 'POS',
            capturedByUserId: req.user!.userId,
            onlyOnChange: true,
          });
        }
      } catch (consentErr) {
        console.error('[Consent] POS consent capture failed:', consentErr);
      }
    }

    // Emit real-time events
    await clearAnalyticsCache(restaurantId);
    const emitBranchId = effectiveBranchId;
    const emitRoom = emitBranchId
      ? `restaurant_${restaurantId}_branch_${emitBranchId}`
      : `restaurant_${restaurantId}`;
    emitToRoom(emitRoom, 'table_update', {
      type: 'TABLE_FREED', tableNumber: order.tableNumber,
    });
    emitToRoom(emitRoom, 'order_update', {
      type: 'ORDER_COMPLETED', orderId: order._id, branchId: emitBranchId,
    });
    emitToRoom(`order_${order._id}`, 'order_update', {
      type: 'ORDER_COMPLETED', orderId: order._id,
    });
    if (
      (Array.isArray(retailItems) && retailItems.length > 0) ||
      order.items.some((i: any) => i.isRetailItem)
    ) {
      emitRetailCatalogSync(restaurantId, emitBranchId, 'POS_SALE_STOCK_UPDATE');
    }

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
    if (error instanceof AppError || error?.isOperational) {
      return res.status(error.statusCode || 400).json({
        error: error.message,
        ...(error.errorCode ? { errorCode: error.errorCode } : {}),
      });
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
    const branchIdForCtx =
      req.user!.branchId ||
      (typeof req.headers['x-branch-id'] === 'string' && req.headers['x-branch-id'] !== 'all'
        ? req.headers['x-branch-id']
        : undefined);
    const outletCtx = await resolveOutletContext(restaurantId as string, branchIdForCtx);
    const dateStr = (req.query.date as string) || getZonedDateISO(new Date(), outletCtx.timezone);
    const { start, end } = getZonedDayRange(dateStr, outletCtx.timezone);

    const query = getBaseQuery(req);

    const [invoices, topups] = await Promise.all([
      Invoice.find({
        ...query,
        createdAt: { $gte: start, $lte: end },
      }),
      WalletTopup.find({
        ...query,
        status: 'SUCCEEDED',
        createdAt: { $gte: start, $lte: end },
      })
        .select('method amountPaise')
        .lean(),
    ]);

    const walletTopupsCashINR = paiseToInr(
      topups.filter((t: any) => t.method === 'CASH').reduce((s: number, t: any) => s + (t.amountPaise || 0), 0)
    );
    const walletTopupsUpiINR = paiseToInr(
      topups.filter((t: any) => t.method === 'UPI_COUNTER').reduce((s: number, t: any) => s + (t.amountPaise || 0), 0)
    );
    const walletTopupsCardINR = paiseToInr(
      topups.filter((t: any) => t.method === 'CARD_COUNTER').reduce((s: number, t: any) => s + (t.amountPaise || 0), 0)
    );
    const walletTopupsTotalINR = +(walletTopupsCashINR + walletTopupsUpiINR + walletTopupsCardINR).toFixed(2);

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
      walletCollected: +invoices.reduce((s, i) => s + (i.walletPaidINR || 0), 0).toFixed(2),
      walletTopupsCashINR,
      walletTopupsUpiINR,
      walletTopupsCardINR,
      walletTopupsTotalINR,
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
      walletAmountINR,
      walletOtpToken,
      customerPhone,
      customerName,
      customerDob,
      sendWhatsApp = true,
      sendToKitchen = false,
      referralCode,
      redeemPoints: pointsToRedeem,
      pointsOtpToken,
      couponCode,
      voucherCode,
      removeAutoCoupon = false,
      applyTierDiscount: shouldApplyTierDiscount = false, // only apply tier discount when explicitly requested
    } = req.body;

    const restaurantId = req.user!.restaurantId;

    if (!items || items.length === 0) {
      return res.status(400).json({ error: 'No items provided' });
    }

    if (!customerPhone || !customerName) {
      return res.status(400).json({ error: 'Customer mobile number and name are required' });
    }

    return await withIdempotency(
      req,
      res,
      'direct_bill',
      async () => {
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

      // 3. Validate Loyalty, Coupon & Discounts BEFORE creating Order/Invoice
      const loyaltySettings = await getOrInitSettings(restaurantId as string);
      const isLoyaltyEnabled = Boolean(loyaltySettings.isEnabled);
      let loyaltyCustomer: any = null;
      let tierPct = 0;

      if (customerPhone) {
        loyaltyCustomer = await Customer.findByPhone(restaurantId, customerPhone);
        if (loyaltyCustomer && isLoyaltyEnabled && shouldApplyTierDiscount) {
          const tierConfig = resolveTier(loyaltyCustomer.totalSpend, loyaltySettings.tiers);
          tierPct = tierConfig?.discountPercent || 0;
        }
      }

      const directCatMenuIds = formattedItems
        .filter((fi) => fi.menuItemId && fi.menuItemId.toString() !== '000000000000000000000000')
        .map((fi) => fi.menuItemId!);
      const directCatDocs =
        directCatMenuIds.length > 0
          ? await MenuItem.find({ _id: { $in: directCatMenuIds } }).select('categoryId').lean()
          : [];
      const directCatMap = new Map(directCatDocs.map((m: any) => [m._id.toString(), m.categoryId?.toString()]));
      const pipelineLines = formattedItems.map((fi) => ({
        menuItemId: fi.menuItemId?.toString(),
        categoryId: fi.menuItemId ? directCatMap.get(fi.menuItemId.toString()) : undefined,
        name: fi.name,
        quantity: fi.quantity,
        lineTotalINR: +(fi.priceAtOrderTime * fi.quantity).toFixed(2),
      }));

      const now = new Date();
      const offerRes = await resolveBillingOfferSlot({
        restaurantId: restaurantId as string,
        explicitCouponCode: typeof couponCode === 'string' ? couponCode : undefined,
        explicitVoucherCode: typeof voucherCode === 'string' ? voucherCode : undefined,
        removeAutoCoupon,
        branchId,
        channel: orderType === 'ONLINE' ? 'ONLINE' : 'POS',
        orderType: (orderType as any) || 'TAKEAWAY',
        subtotalINR: subtotal,
        lines: pipelineLines,
        customerId: loyaltyCustomer?._id?.toString(),
        customerPhone,
        now,
        rejectOnIneligible: true,
      });
      if (offerRes.error) {
        return {
          statusCode: offerRes.error.statusCode,
          body: offerRes.error.body,
        };
      }
      const { resolvedCoupon, resolvedVoucher } = offerRes;

      const manualDiscountINR = validateManualDiscount(req, discount, subtotal);
      const availableBalance = loyaltyCustomer
        ? Math.max(0, (loyaltyCustomer.loyaltyPoints || 0) - (loyaltyCustomer.heldPoints || 0))
        : 0;

      const pipeline = computeDiscountPipeline({
        subtotalINR: subtotal,
        coupon: resolvedCoupon
          ? {
              couponId: resolvedCoupon.coupon?._id?.toString(),
              code: resolvedCoupon.resolvedCode,
              name: resolvedCoupon.coupon?.name,
              type: resolvedCoupon.coupon?.type,
              evaluation: resolvedCoupon.evaluation,
              stacking: resolvedCoupon.coupon?.stacking,
            }
          : null,
        voucher: resolvedVoucher?.voucher
          ? {
              voucherId: resolvedVoucher.voucher._id.toString(),
              code: resolvedVoucher.resolvedCode,
              name: resolvedVoucher.voucher.templateSnapshot?.name,
              templateKind: resolvedVoucher.voucher.templateSnapshot?.kind,
              evaluation: resolvedVoucher.evaluation,
            }
          : null,
        tierDiscountPercent: tierPct,
        applyTierDiscount: shouldApplyTierDiscount,
        requestedRedeemPoints: pointsToRedeem ? Number(pointsToRedeem) : 0,
        customerAvailableBalance: availableBalance,
        customerExists: Boolean(loyaltyCustomer),
        loyaltySettings,
        manualDiscountINR,
      });

      if (pointsToRedeem && Number(pointsToRedeem) > 0 && pipeline.redemptionError) {
        return {
          statusCode: 400,
          body: {
            error: pipeline.redemptionError,
            ...(pipeline.redemptionMaxAllowedPoints !== undefined
              ? { maxAllowedPoints: pipeline.redemptionMaxAllowedPoints }
              : {}),
          },
        };
      }

      if (loyaltyCustomer && pipeline.redeemedPoints > 0) {
        const dailyCap = await assertDailyPointsRedeemCap({
          restaurantId: restaurantId as string,
          customerId: loyaltyCustomer._id,
          requestedPoints: pipeline.redeemedPoints,
          settings: loyaltySettings,
        });
        if (dailyCap.error) {
          return {
            statusCode: 400,
            body: {
              error: dailyCap.error,
              errorCode: 'DAILY_REDEEM_CAP_EXCEEDED',
              maxAllowedPoints: dailyCap.remainingDailyCap ?? 0,
            },
          };
        }
        if (isPointsRedeemOtpRequired(loyaltySettings, pipeline.redeemedPoints)) {
          await consumePosPointsRedeemOtpToken({
            token: pointsOtpToken,
            restaurantId: restaurantId as string,
            customerId: loyaltyCustomer._id.toString(),
            requiredPoints: pipeline.redeemedPoints,
          });
        }
      }

      const couponDiscountINR = pipeline.couponDiscountINR;
      const voucherDiscountINR = pipeline.voucherDiscountINR;
      const tierDiscountINR = pipeline.tierDiscountINR;
      const loyaltyRedemptionDiscount = pipeline.pointsDiscountINR;
      const flatDiscount = pipeline.totalDiscountINR;

      const outletCtx = await resolveOutletContext(restaurantId as string, branchId);
      const taxRes = computeOrderAndTax(lineItems, {
        currencyCode: outletCtx.currencyCode,
        countryCode: outletCtx.countryCode,
        taxConfig: outletCtx.taxConfig,
        totalDiscountINR: flatDiscount,
        offerDiscountINR: pipeline.offerDiscountINR,
        offerAllocations: pipeline.voucherApplied
          ? resolvedVoucher?.evaluation?.allocations
          : pipeline.couponApplied
            ? resolvedCoupon?.evaluation?.allocations
            : [],
        gstLineLevelDiscountAllocation: outletCtx.gstLineLevelDiscountAllocation,
      });
      const gstBreakup = taxRes.gstBreakup;
      const lineDiscounts = taxRes.lineDiscounts;
      const persistedLineItems = lineItems.map((li: any, idx: number) => ({
        ...li,
        discountINR: lineDiscounts[idx] ?? 0,
      }));
      const totalGST = taxRes.totalTax;
      const roundOff = taxRes.roundOff;
      const grandTotal = taxRes.grandTotal;

      let branchPrefix: string | undefined;
      if (branchId) {
        const branch = await Branch.findOne({ _id: branchId, restaurantId }).select('invoicePrefix').lean() as any;
        branchPrefix = branch?.invoicePrefix;
      }

      const directWalletAlloc = await validateAndResolveWalletPayment({
        restaurantId: restaurantId as string,
        branchId,
        paymentMode,
        payments,
        walletAmountINR: walletAmountINR !== undefined ? Number(walletAmountINR) : undefined,
        walletOtpToken,
        grandTotalINR: grandTotal,
        customer: loyaltyCustomer,
      });

      // 4. Atomically redeem points + deduct retail stock + create Order & Invoice inside a transaction
      const isOnline = orderType === 'ONLINE';
      const preOrderId = new mongoose.Types.ObjectId();
      let redeemedNewBalance: number | undefined;

      const { order, invoice } = await runInTransaction(async (session) => {
        const sessionOpt = session ? { session } : {};
        let standaloneDebited = false;
        let standaloneCouponCommitted = false;
        let standaloneVoucherCommitted = false;
        let standaloneWalletDebited = false;

        if (pipeline.couponApplied && resolvedCoupon?.coupon) {
          const couponCommit = await reserveOrCommitCoupon({
            restaurantId: restaurantId as string,
            coupon: resolvedCoupon.coupon,
            codeId: resolvedCoupon.codeDoc?._id || null,
            code: resolvedCoupon.resolvedCode,
            customerId: resolvedCoupon.customerId || loyaltyCustomer?._id || null,
            orderId: preOrderId,
            channel: isOnline ? 'ONLINE' : 'POS',
            discountINR: couponDiscountINR,
            mode: 'COMMIT',
            now,
            session,
          });
          if (!session && !couponCommit.alreadyApplied) standaloneCouponCommitted = true;
        }

        if (pipeline.voucherApplied && resolvedVoucher?.voucher && loyaltyCustomer) {
          const voucherCommit = await reserveOrCommitVoucher({
            restaurantId: restaurantId as string,
            voucherId: resolvedVoucher.voucher._id,
            customerId: loyaltyCustomer._id,
            orderId: preOrderId,
            discountINR: voucherDiscountINR,
            mode: 'COMMIT',
            now,
            session,
          });
          if (!session && !voucherCommit.alreadyApplied) standaloneVoucherCommitted = true;
        }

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
          if (!session && !redeemRes.alreadyApplied) standaloneDebited = true;
        }

        if (directWalletAlloc.requestedWalletPaise > 0 && loyaltyCustomer) {
          const walletSpendRes = await spendFromWallet({
            restaurantId: restaurantId as string,
            customerId: loyaltyCustomer._id.toString(),
            amountPaise: directWalletAlloc.requestedWalletPaise,
            orderId: preOrderId.toString(),
            channel: isOnline ? 'ONLINE' : 'POS',
            actorUserId: req.user!.userId?.toString(),
            reason: `Direct POS bill settlement for order ${preOrderId.toString()}`,
            session,
            now,
          });
          if (!session && !walletSpendRes.alreadyApplied) standaloneWalletDebited = true;
        }

        try {
          const directRetailLines = formattedItems
            .filter((fi: any) => fi.isRetailItem && fi.retailItemId)
            .map((fi: any) => ({
              retailItemId: fi.retailItemId.toString(),
              quantity: Number(fi.quantity),
              name: fi.name,
            }));

          await deductRetailStockWithLog({
            req,
            restaurantId: restaurantId as string,
            lines: directRetailLines,
            note: `Direct POS sale (Order ${preOrderId.toString()})`,
            session,
          });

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
            if (directWalletAlloc.requestedWalletPaise > 0 && loyaltyCustomer) {
          const walletSpendRes = await spendFromWallet({
            restaurantId: restaurantId as string,
            customerId: loyaltyCustomer._id.toString(),
            amountPaise: directWalletAlloc.requestedWalletPaise,
            orderId: preOrderId.toString(),
            channel: isOnline ? 'ONLINE' : 'POS',
            actorUserId: req.user!.userId?.toString(),
            reason: `Direct POS bill settlement for order ${preOrderId.toString()}`,
            session,
            now,
          });
          if (!session && !walletSpendRes.alreadyApplied) standaloneWalletDebited = true;
        }

        try {
              attempts++;
              const seq = await (InvoiceSequence as any).getNextSequence(
                new mongoose.Types.ObjectId(restaurantId as string),
                sequenceBranchId ? new mongoose.Types.ObjectId(sequenceBranchId as string) : undefined,
                undefined,
                outletCtx.timezone
              );
              const invoiceNumber = generateInvoiceNumber(seq, branchPrefix, outletCtx.timezone);
              const { english: totalInWords, hindi: totalInWordHindi } = amountInWords(grandTotal, outletCtx.currencyCode);

              const [doc] = await Invoice.create(
                [{
                  invoiceNumber,
                  restaurantId,
                  branchId: branchId || undefined,
                  orderId: createdOrder._id,
                  tableNumber: isOnline ? 'DIRECT' : 'TAKEAWAY',
                  waiterName: createdOrder.waiterName,
                  orderType,
                  lineItems: persistedLineItems,
                  subtotalINR: subtotal,
                  gstBreakup,
                  taxBreakup: taxRes.taxBreakup,
                  totalGSTINR: totalGST,
                  currencyCode: outletCtx.currencyCode,
                  currencySymbol: outletCtx.currencySymbol,
                  taxMode: outletCtx.taxConfig.mode,
                  taxPricingMode: outletCtx.taxConfig.pricingMode,
                  taxLabel: outletCtx.taxConfig.taxLabel,
                  taxIdLabel: outletCtx.taxConfig.taxIdLabel,
                  taxRegistrationNumber: outletCtx.taxConfig.registrationNumber,
                  serviceChargeRate: taxRes.serviceChargeRate,
                  serviceChargeINR: taxRes.serviceChargeAmount,
                  serviceChargeLabel: outletCtx.taxConfig.serviceChargeLabel || 'Service Charge',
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
                  payments: directWalletAlloc.resolvedPayments,
                  paymentMode,
                  amountPaidINR: amountPaidINR ?? grandTotal,
                  walletPaidINR: directWalletAlloc.requestedWalletINR,
                  changeINR: Math.max(0, (amountPaidINR ?? grandTotal) - grandTotal),
                  totalInWords,
                  totalInWordHindi,
                  customerPhone,
                  customerName,
                  dailySequence: seq,
                  ...(pipeline.couponApplied && resolvedCoupon?.coupon
                    ? {
                        couponSnapshot: {
                          couponId: resolvedCoupon.coupon._id.toString(),
                          name: resolvedCoupon.coupon.name,
                          code: resolvedCoupon.resolvedCode,
                          type: resolvedCoupon.coupon.type,
                          discountINR: couponDiscountINR,
                          allocations: resolvedCoupon.evaluation.allocations || [],
                        },
                      }
                    : {}),
                  ...(pipeline.voucherApplied && resolvedVoucher?.voucher
                    ? {
                        voucherSnapshot: {
                          kind: 'VOUCHER' as const,
                          voucherId: resolvedVoucher.voucher._id.toString(),
                          rewardId: resolvedVoucher.voucher.rewardId?.toString(),
                          source: resolvedVoucher.voucher.source,
                          name: resolvedVoucher.voucher.templateSnapshot?.name || 'Voucher',
                          code: resolvedVoucher.resolvedCode,
                          templateKind: resolvedVoucher.voucher.templateSnapshot?.kind,
                          discountINR: voucherDiscountINR,
                          allocations: resolvedVoucher.evaluation.allocations || [],
                        },
                      }
                    : {}),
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
          if (standaloneCouponCommitted) {
            await releaseOrReverseCoupon({
              restaurantId: restaurantId as string,
              orderId: preOrderId.toString(),
              reason: 'Direct invoice creation failed (standalone compensation)',
              targetStatus: 'RELEASED',
            }).catch((compErr) => console.error('[Coupon] Compensating release failed:', compErr));
          }
          if (standaloneVoucherCommitted) {
            await releaseOrReverseVoucher({
              restaurantId: restaurantId as string,
              orderId: preOrderId.toString(),
            }).catch((compErr) => console.error('[Voucher] Compensating release failed:', compErr));
          }
          if (standaloneWalletDebited) {
            await reverseWalletSpend({
              restaurantId: restaurantId as string,
              orderId: preOrderId.toString(),
              reason: 'Direct invoice creation failed (standalone compensation)',
              actorUserId: req.user!.userId?.toString(),
              idempotencyKey: `walletcomp:${preOrderId.toString()}`,
            }).catch((compErr) => console.error('[Wallet] Compensating reversal failed:', compErr));
          }
          throw txErr;
        }
      });

      // 5. Commit Loyalty via LoyaltyEngine (after commit, non-fatal & idempotent)
      let loyaltyInfo: any = null;
      if (customerPhone && (grandTotal > 0 || voucherDiscountINR > 0 || couponDiscountINR > 0)) {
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
            walletPaidINR: directWalletAlloc.requestedWalletINR,
            requestedRedeemPoints: Number(pointsToRedeem || 0),
            at: new Date(),
            applyTierDiscount: shouldApplyTierDiscount,
            skipRedemption: true,
          });

          snap.pointsRedeemed = pointsToRedeem ? Number(pointsToRedeem) : 0;
          snap.redemptionDiscountINR = loyaltyRedemptionDiscount;
          snap.tierDiscountINR = tierDiscountINR;
          await Invoice.updateOne({ _id: invoice._id, restaurantId }, { $set: { loyaltySnapshot: snap } });

          loyaltyInfo = {
            customerId: snap.customerId,
            customerName: snap.customerName,
            tier: snap.tier,
            pointsEarned: snap.pointsEarned,
            pointsRedeemed: snap.pointsRedeemed,
            newBalance: loyaltySettings.isEnabled ? snap.newBalance : (redeemedNewBalance ?? snap.newBalance),
            tierDiscountINR,
            loyaltyRedemptionDiscountINR: loyaltyRedemptionDiscount,
          };
        } catch (loyaltyErr) {
          console.error('[Loyalty] Error processing loyalty:', loyaltyErr);
        }
      }

      if (customerPhone && req.body?.consent && typeof req.body.consent === 'object') {
        try {
          const custForConsent = await Customer.findByPhone(restaurantId, customerPhone);
          if (custForConsent) {
            if (req.body.consent.preferredLanguage === 'en' || req.body.consent.preferredLanguage === 'hi') {
              custForConsent.preferredLanguage = req.body.consent.preferredLanguage;
              await custForConsent.save();
            }
            await recordConsentChangesBatch({
              restaurantId: restaurantId as any,
              customer: custForConsent,
              whatsappMarketing: req.body.consent.whatsappMarketing,
              whatsappLoyaltyUpdates: req.body.consent.whatsappLoyaltyUpdates,
              smsMarketing: req.body.consent.smsMarketing,
              smsLoyaltyUpdates: req.body.consent.smsLoyaltyUpdates,
              source: 'POS',
              capturedByUserId: req.user!.userId,
              onlyOnChange: true,
            });
          }
        } catch (consentErr) {
          console.error('[Consent] Direct POS consent capture failed:', consentErr);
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
          emitToRoom(room, 'kot_created', newKOT);
        }
      }

      emitToRoom(room, 'order_update', {
        type: 'ORDER_COMPLETED',
        orderId: order._id,
        branchId: order.branchId,
      });
      if (formattedItems.some((fi: any) => fi.isRetailItem)) {
        emitRetailCatalogSync(restaurantId, order.branchId?.toString() || branchId, 'DIRECT_SALE_STOCK_UPDATE');
      }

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
    }, { failClosed: true });
  } catch (err: any) {
    if (err instanceof AppError || err?.isOperational) {
      return res.status(err.statusCode || 400).json({
        error: err.message,
        ...(err.errorCode ? { errorCode: err.errorCode } : {}),
      });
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

    // Resolve & validate new items + existing coupon BEFORE modifying stock or invoice
    const enrichedItems = await resolveCatalogItems(
      restaurantId!,
      order.branchId?.toString() || req.user!.branchId,
      items,
      { allowCustomItems: true, defaultSentToKitchen: true }
    );
    const menuLineItems = buildLineItems(enrichedItems as any);

    let retailLineItems: any[] = [];
    const newRetailOrderItems: any[] = [];
    if (retailItems && retailItems.length > 0) {
      const retailIds = retailItems.map((r: any) => r._id || r.retailItemId);
      const retailDocs = await RetailItem.find({ _id: { $in: retailIds }, restaurantId });
      retailLineItems = retailItems.map((r: any) => {
        const doc = retailDocs.find((d: any) => d._id.toString() === (r._id || r.retailItemId));
        if (!doc) return null;
        const lineTotal = +(doc.priceINR * r.quantity).toFixed(2);
        newRetailOrderItems.push({
          _id: new mongoose.Types.ObjectId(),
          retailItemId: doc._id,
          isRetailItem: true,
          name: doc.name,
          quantity: r.quantity,
          priceAtOrderTime: doc.priceINR,
          gstSlab: doc.gstSlab,
          sentToKitchen: true,
        });
        return {
          name: doc.name,
          quantity: r.quantity,
          unitPrice: doc.priceINR,
          gstSlab: doc.gstSlab,
          lineTotal,
          hsnCode: '',
        };
      }).filter(Boolean);
    }

    const allLineItems = [...menuLineItems, ...retailLineItems];
    const subtotal = +allLineItems.reduce((s: number, l: any) => s + l.lineTotal, 0).toFixed(2);

    const editMenuIdsPre = enrichedItems
      .map((i: any) => i.menuItemId)
      .filter((mid: any) => mid && mongoose.Types.ObjectId.isValid(mid));
    const editMenuDocsPre = editMenuIdsPre.length > 0
      ? await MenuItem.find({ _id: { $in: editMenuIdsPre } }).select('categoryId').lean()
      : [];
    const catMapPre = new Map(editMenuDocsPre.map((m: any) => [m._id.toString(), m.categoryId?.toString()]));

    let updatedCouponSnapshot = invoice.couponSnapshot;
    let editedCouponEval: any = null;
    let editedCouponDoc: any = null;

    let updatedVoucherSnapshot = invoice.voucherSnapshot;
    let editedVoucherEval: any = null;
    let editedVoucherDoc: any = null;

    const editEvalLines = [
      ...enrichedItems.map((i: any) => ({
        menuItemId: i.menuItemId?.toString(),
        categoryId: i.menuItemId ? catMapPre.get(i.menuItemId.toString()) : undefined,
        name: i.name,
        quantity: i.quantity,
        lineTotalINR: +(i.priceAtOrderTime * i.quantity).toFixed(2),
      })),
      ...retailLineItems.map((r: any) => ({
        name: r.name,
        quantity: r.quantity,
        lineTotalINR: r.lineTotal,
      })),
    ];

    if (invoice.voucherSnapshot?.voucherId) {
      editedVoucherDoc = await RewardVoucher.findOne({
        _id: invoice.voucherSnapshot.voucherId,
        restaurantId,
      }).lean();
      if (!editedVoucherDoc) {
        return res.status(400).json({ error: 'Previously applied voucher no longer exists', reasonCode: 'VOUCHER_NOT_FOUND' });
      }
      editedVoucherEval = evaluateVoucher(
        { ...editedVoucherDoc, status: 'ISSUED' } as any,
        {
          channel: order.isOnlineOrder ? 'ONLINE' : 'POS',
          orderType: invoice.orderType || 'DINE_IN',
          subtotalINR: subtotal,
          lines: editEvalLines,
          currentOrderId: order._id.toString(),
        },
        { customerId: editedVoucherDoc.customerId?.toString() },
        new Date()
      );
      if (!editedVoucherEval.eligible) {
        return res.status(400).json({
          error: `Voucher ${invoice.voucherSnapshot.code} is no longer valid after edit: ${editedVoucherEval.reasonMessage}`,
          reasonCode: editedVoucherEval.reasonCode,
        });
      }
    }

    if (invoice.couponSnapshot?.couponId) {
      editedCouponDoc = await Coupon.findOne({
        _id: invoice.couponSnapshot.couponId,
        restaurantId,
      }).lean();
      if (!editedCouponDoc) {
        return res.status(400).json({ error: 'Previously applied coupon no longer exists', reasonCode: 'NOT_FOUND' });
      }
      const effPhone = customerPhone || invoice.customerPhone;
      const custDoc = effPhone ? await Customer.findByPhone(restaurantId, effPhone) : null;
      let usageCount = 0;
      if (custDoc) {
        const u = await CouponCustomerUsage.findOne({
          couponId: editedCouponDoc._id,
          customerId: custDoc._id,
        }).lean();
        usageCount = Math.max(0, (u?.count || 0) - 1);
      }
      editedCouponEval = evaluateCoupon(
        {
          ...editedCouponDoc,
          // Subtract current order's 1 usage when re-evaluating totalUsageLimit
          usageCount: Math.max(0, (editedCouponDoc.usageCount || 0) - 1),
        },
        {
          branchId: order.branchId?.toString(),
          channel: order.isOnlineOrder ? 'ONLINE' : 'POS',
          orderType: invoice.orderType || 'DINE_IN',
          subtotalINR: subtotal,
          lines: editEvalLines,
        },
        custDoc
          ? {
              customerId: custDoc._id.toString(),
              tier: custDoc.tier,
              segment: custDoc.segment,
              paidVisitsCount: Math.max(0, (custDoc.totalVisits || 1) - 1),
              customerUsageCount: usageCount,
            }
          : null,
        new Date()
      );
      if (!editedCouponEval.eligible) {
        return res.status(400).json({
          error: `Coupon ${invoice.couponSnapshot.code} is no longer valid after edit: ${editedCouponEval.reasonMessage}`,
          reasonCode: editedCouponEval.reasonCode,
        });
      }
    }

    const loyaltySettingsEdit = await getOrInitSettings(restaurantId as string);
    const manualDiscountINR = validateManualDiscount(req, discount, subtotal);
    const priorRedeemDiscount = invoice.loyaltySnapshot?.redemptionDiscountINR || 0;
    const priorTierDiscount = invoice.loyaltySnapshot?.tierDiscountINR || 0;
    const editPipe = computeDiscountPipeline({
      subtotalINR: subtotal,
      coupon: editedCouponDoc && editedCouponEval
        ? {
            couponId: editedCouponDoc._id.toString(),
            code: invoice.couponSnapshot!.code,
            name: editedCouponDoc.name,
            type: editedCouponDoc.type,
            evaluation: editedCouponEval,
            stacking: editedCouponDoc.stacking,
          }
        : null,
      voucher: editedVoucherDoc && editedVoucherEval
        ? {
            voucherId: editedVoucherDoc._id.toString(),
            code: invoice.voucherSnapshot!.code,
            name: editedVoucherDoc.templateSnapshot?.name,
            templateKind: editedVoucherDoc.templateSnapshot?.kind,
            evaluation: editedVoucherEval,
          }
        : null,
      loyaltySettings: loyaltySettingsEdit,
      manualDiscountINR: +(manualDiscountINR + priorRedeemDiscount + priorTierDiscount).toFixed(2),
    });

    const flatDiscount = editPipe.totalDiscountINR;
    const outletCtxEdit = await resolveOutletContext(restaurantId as string, invoice.branchId?.toString());
    const taxResEdit = computeOrderAndTax(allLineItems as any, {
      currencyCode: outletCtxEdit.currencyCode,
      countryCode: outletCtxEdit.countryCode,
      taxConfig: outletCtxEdit.taxConfig,
      totalDiscountINR: flatDiscount,
      offerDiscountINR: editPipe.offerDiscountINR,
      offerAllocations: editPipe.voucherApplied
        ? editedVoucherEval?.allocations
        : editPipe.couponApplied
          ? editedCouponEval?.allocations
          : [],
      gstLineLevelDiscountAllocation: outletCtxEdit.gstLineLevelDiscountAllocation,
    });
    const gstBreakup = taxResEdit.gstBreakup;
    const lineDiscounts = taxResEdit.lineDiscounts;
    const persistedEditLines = allLineItems.map((li: any, idx: number) => ({
      ...li,
      discountINR: lineDiscounts[idx] ?? 0,
    }));
    const totalGST = taxResEdit.totalTax;
    const roundOff = taxResEdit.roundOff;
    const grandTotal = taxResEdit.grandTotal;

    if (priorRedeemDiscount > 0 && (subtotal - editPipe.offerDiscountINR) < priorRedeemDiscount) {
      return res.status(400).json({
        error: `Edited invoice total (${outletCtxEdit.currencySymbol}${grandTotal}) cannot be less than loyalty redemption discount already applied (${outletCtxEdit.currencySymbol}${priorRedeemDiscount})`,
      });
    }

    if (updatedVoucherSnapshot && editedVoucherEval) {
      updatedVoucherSnapshot = {
        ...updatedVoucherSnapshot,
        discountINR: editPipe.voucherDiscountINR,
        allocations: editedVoucherEval.allocations || [],
      };
    }

    if (updatedCouponSnapshot && editedCouponEval) {
      updatedCouponSnapshot = {
        ...updatedCouponSnapshot,
        discountINR: editPipe.couponDiscountINR,
        allocations: editedCouponEval.allocations || [],
      };
      await CouponRedemption.updateOne(
        { restaurantId, orderId: order._id, couponId: updatedCouponSnapshot.couponId },
        { $set: { discountINR: editPipe.couponDiscountINR } }
      );
    }

    // All validation passed — now safely apply net stock delta inside transaction (never negative stock)
    const retailMutated = await runInTransaction(async (session) => {
      return applyRetailEditStockDelta({
        req,
        restaurantId: restaurantId as string,
        oldOrderItems: order.items,
        newRetailItems: retailItems,
        note: `Invoice ${invoice.invoiceNumber} edited`,
        session,
      });
    });

    order.items = [...(enrichedItems as any), ...(newRetailOrderItems as any)];

    const oldGrandTotalINR = invoice.grandTotalINR;
    const oldWalletPaidINR = invoice.walletPaidINR || 0;
    const editNow = new Date();
    const editRevision = (Number(invoice.__v) || 0) + 1;
    let newWalletPaidINR = oldWalletPaidINR;
    if (oldWalletPaidINR > 0 && grandTotal < oldWalletPaidINR) {
      const diffPaise = inrToPaise(oldWalletPaidINR) - inrToPaise(grandTotal);
      if (diffPaise > 0) {
        await reverseWalletSpend({
          restaurantId: restaurantId as string,
          orderId: order._id,
          reversePaise: diffPaise,
          reason: `Edited invoice ${invoice.invoiceNumber} reduced total below wallet-paid amount`,
          actorUserId: req.user!.userId?.toString(),
          channel: 'ADMIN',
          idempotencyKey: `walleteditrev:${invoice._id.toString()}:${editRevision}`,
          now: editNow,
        });
        newWalletPaidINR = grandTotal;
      }
    }

    const { english: totalInWords, hindi: totalInWordHindi } = amountInWords(grandTotal, outletCtxEdit.currencyCode);

    order.totalAmountINR = subtotal;
    if (customerPhone) {
      order.customerPhone = customerPhone;
      if (customerName) order.customerName = customerName;
    }
    await order.save();

    invoice.lineItems = persistedEditLines;
    invoice.subtotalINR = subtotal;
    invoice.gstBreakup = gstBreakup;
    invoice.taxBreakup = taxResEdit.taxBreakup;
    invoice.totalGSTINR = totalGST;
    invoice.currencyCode = outletCtxEdit.currencyCode;
    invoice.currencySymbol = outletCtxEdit.currencySymbol;
    invoice.taxMode = outletCtxEdit.taxConfig.mode;
    invoice.taxPricingMode = outletCtxEdit.taxConfig.pricingMode;
    invoice.taxLabel = outletCtxEdit.taxConfig.taxLabel;
    invoice.taxIdLabel = outletCtxEdit.taxConfig.taxIdLabel;
    invoice.taxRegistrationNumber = outletCtxEdit.taxConfig.registrationNumber;
    invoice.serviceChargeRate = taxResEdit.serviceChargeRate;
    invoice.serviceChargeINR = taxResEdit.serviceChargeAmount;
    invoice.serviceChargeLabel = outletCtxEdit.taxConfig.serviceChargeLabel || 'Service Charge';
    if (discount || flatDiscount > 0) {
      invoice.discount = { type: discount?.type || 'FLAT', value: discount?.value || flatDiscount, flatAmount: flatDiscount, approvedBy: discount?.approvedBy || 'SYSTEM' };
    } else {
      invoice.discount = undefined;
    }
    invoice.couponSnapshot = updatedCouponSnapshot;
    invoice.voucherSnapshot = updatedVoucherSnapshot;
    invoice.roundOff = roundOff;
    invoice.grandTotalINR = grandTotal;
    invoice.walletPaidINR = newWalletPaidINR;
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
    if (retailMutated) {
      emitRetailCatalogSync(
        req.user!.restaurantId,
        order.branchId?.toString(),
        'INVOICE_EDIT_STOCK_UPDATE'
      );
    }

    return res.json({ message: 'Invoice updated successfully', invoice });
  } catch (error: any) {
    if (error instanceof AppError || error?.isOperational) {
      return res.status(error.statusCode || 400).json({
        error: error.message,
        ...(error.errorCode ? { errorCode: error.errorCode } : {}),
      });
    }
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
    try {
      assertWaiterCanAccessOrder(req, order, { restrictCompletedForOtherWaiter: true });
    } catch (err) {
      if (err instanceof AppError) return res.status(err.statusCode).json({ error: err.message, code: err.errorCode });
      throw err;
    }
    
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
