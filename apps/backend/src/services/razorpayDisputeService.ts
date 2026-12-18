import mongoose from 'mongoose';
import { GiftCard } from '../models/GiftCard';
import { LoyaltyIncident } from '../models/LoyaltyIncident';
import { Order } from '../models/Order';
import { WalletTopup } from '../models/WalletTopup';
import { WalletTransaction } from '../models/WalletTransaction';
import { runInTransaction } from '../utils/transaction';
import { reverseLoyaltyForOrder } from './loyaltyService';
import { releaseHoldForOrder } from './loyaltyEngine/holds';
import { releaseOrReverseCoupon } from './couponEngine';
import { releaseOrReverseVoucher, reverseStampsForOrder } from './rewardEngine';
import { reverseAttributionForOrder } from './messaging/attribution';
import {
  getOrCreateWallet,
  releaseHold as releaseWalletHold,
  reverseExternalTopupOrGiftBucket,
  spendReversal as reverseWalletSpend,
} from './walletService';
import { inrToPaise, paiseToInr } from './walletService/rules';

export const RAZORPAY_REFUND_EVENTS = new Set([
  'refund.created',
  'refund.processed',
  'refund.failed',
  'payment.refunded',
]);

export const RAZORPAY_DISPUTE_EVENTS = new Set([
  'payment.dispute.created',
  'payment.dispute.under_review',
  'payment.dispute.action_required',
  'payment.dispute.won',
  'payment.dispute.lost',
  'payment.dispute.closed',
]);

/**
 * Shared order reversal helper used by both POS/online order cancellation and admin external refund/dispute action.
 * Safe to invoke repeatedly: every underlying step is idempotent by orderId.
 */
export async function reverseOrderLoyaltyAndOffers(params: {
  restaurantId: string;
  orderId: string;
  actorUserId?: string;
  reason?: string;
  now?: Date;
}): Promise<{
  loyaltyReversed: { reversedCount: number; netPointsDelta: number };
  holdReleased: { released: boolean; pointsReleased: number };
  couponReleased: { released: boolean };
  voucherReleased: { released: boolean };
  stampsReversed: { reversedEntries: number; incidentsCreated: number };
  walletHoldReleased: { released: boolean };
  walletSpendReversed: { reversed: boolean; reversedPaise: number; alreadyApplied?: boolean };
}> {
  const {
    restaurantId,
    orderId,
    actorUserId,
    reason = 'Order cancelled / external refund reversal',
    now = new Date(),
  } = params;

  const [
    loyaltyReversed,
    holdReleased,
    couponReleased,
    voucherReleased,
    stampsReversed,
    walletHoldReleased,
    walletSpendReversed,
  ] = await Promise.all([
    reverseLoyaltyForOrder(orderId, restaurantId, reason).catch(() => ({
      reversedCount: 0,
      netPointsDelta: 0,
    })),
    releaseHoldForOrder({
      restaurantId,
      orderId,
      newStatus: 'RELEASED',
    }).catch(() => ({ released: false, pointsReleased: 0 })),
    releaseOrReverseCoupon({
      restaurantId,
      orderId,
      reason,
    }).catch(() => ({ released: false })),
    releaseOrReverseVoucher({
      restaurantId,
      orderId,
      now,
    }).catch(() => ({ released: false })),
    reverseStampsForOrder({
      restaurantId,
      orderId,
      reason,
      now,
    }).catch(() => ({ reversedEntries: 0, incidentsCreated: 0 })),
    releaseWalletHold({
      restaurantId,
      orderId,
      newStatus: 'RELEASED',
    }).catch(() => ({ released: false })),
    reverseWalletSpend({
      restaurantId,
      orderId,
      reason,
      actorUserId,
      now,
    }).catch(() => ({ reversed: false, reversedPaise: 0 })),
  ]);

  await reverseAttributionForOrder({ restaurantId, orderId, at: now }).catch(() => {});

  return {
    loyaltyReversed,
    holdReleased,
    couponReleased,
    voucherReleased,
    stampsReversed,
    walletHoldReleased,
    walletSpendReversed,
  };
}

async function upsertExternalIncident(params: {
  restaurantId: mongoose.Types.ObjectId;
  externalEventId: string;
  kind: 'WALLET_TOPUP_REFUND_DISPUTE' | 'GIFTCARD_REFUND_DISPUTE' | 'ORDER_REFUND_DISPUTE';
  customerId?: mongoose.Types.ObjectId;
  orderId?: mongoose.Types.ObjectId;
  walletId?: mongoose.Types.ObjectId;
  topupId?: mongoose.Types.ObjectId;
  giftCardId?: mongoose.Types.ObjectId;
  shortfallINR: number;
  notes: string;
  metadata: Record<string, any>;
}): Promise<{ incident: any; created: boolean }> {
  try {
    const existing = await LoyaltyIncident.findOne({
      restaurantId: params.restaurantId,
      externalEventId: params.externalEventId,
    });
    if (existing) {
      return { incident: existing, created: false };
    }
    const created = await LoyaltyIncident.create({
      restaurantId: params.restaurantId,
      externalEventId: params.externalEventId,
      kind: params.kind,
      customerId: params.customerId,
      orderId: params.orderId,
      walletId: params.walletId,
      topupId: params.topupId,
      giftCardId: params.giftCardId,
      shortfallPoints: 0,
      shortfallINR: Math.max(0, +Number(params.shortfallINR || 0).toFixed(2)),
      status: 'OPEN',
      notes: params.notes,
      metadata: params.metadata,
    });
    return { incident: created, created: true };
  } catch (err: any) {
    if (err?.code === 11000) {
      const dup = await LoyaltyIncident.findOne({
        restaurantId: params.restaurantId,
        externalEventId: params.externalEventId,
      });
      return { incident: dup, created: false };
    }
    throw err;
  }
}

function isReverseRequiredEvent(event: string, disputeEntity?: any): boolean {
  if (event === 'refund.failed') return false;
  if (event === 'refund.created' || event === 'refund.processed' || event === 'payment.refunded') {
    return true;
  }
  if (event === 'payment.dispute.won') return false;
  if (
    event === 'payment.dispute.created' ||
    event === 'payment.dispute.under_review' ||
    event === 'payment.dispute.action_required' ||
    event === 'payment.dispute.lost'
  ) {
    return true;
  }
  if (event === 'payment.dispute.closed') {
    const status = String(disputeEntity?.status || '').toLowerCase();
    return status !== 'won';
  }
  return false;
}

export async function handleRazorpayRefundOrDisputeWebhook(params: {
  event: string;
  payload: any;
  now?: Date;
}): Promise<{
  handled: boolean;
  status: string;
  entityKind?: 'WALLET_TOPUP' | 'GIFTCARD_PURCHASE' | 'ONLINE_ORDER';
  incidentId?: string;
  reversedPaise?: number;
  shortfallPaise?: number;
  walletFrozen?: boolean;
}> {
  const { event, payload = {}, now = new Date() } = params;
  const isRefund = RAZORPAY_REFUND_EVENTS.has(event);
  const isDispute = RAZORPAY_DISPUTE_EVENTS.has(event);

  if (!isRefund && !isDispute) {
    return { handled: false, status: 'ignored' };
  }

  if (event === 'refund.failed') {
    return { handled: true, status: 'refund_failed_no_action' };
  }

  const paymentEntity = payload.payment?.entity || {};
  const refundEntity = payload.refund?.entity || {};
  const disputeEntity = payload.dispute?.entity || {};

  const notes = {
    ...(disputeEntity.notes || {}),
    ...(refundEntity.notes || {}),
    ...(paymentEntity.notes || {}),
  };

  const paymentId: string | undefined =
    refundEntity.payment_id || disputeEntity.payment_id || paymentEntity.id || undefined;
  const rzpOrderId: string | undefined = paymentEntity.order_id || undefined;

  const externalId = String(
    (isDispute ? disputeEntity.id : refundEntity.id) ||
      paymentId ||
      rzpOrderId ||
      `${event}:${now.getTime()}`
  );
  const canonicalRevKey = isDispute ? `dispute:${externalId}` : `refund:${externalId}`;
  const incidentKey = isDispute ? `rzp-inc:dispute:${externalId}` : `rzp-inc:refund:${externalId}`;

  const rawEventAmount = isDispute
    ? Number(disputeEntity.amount_deducted ?? disputeEntity.amount ?? paymentEntity.amount ?? 0)
    : Number(refundEntity.amount ?? paymentEntity.amount ?? 0);
  const eventAmountPaise = Number.isFinite(rawEventAmount) && rawEventAmount > 0 ? Math.trunc(rawEventAmount) : 0;

  // Resolve target entity (notes first, then Razorpay paymentId / orderId fallback)
  let topup =
    notes.kind === 'WALLET_TOPUP' && notes.topup_id && mongoose.Types.ObjectId.isValid(String(notes.topup_id))
      ? await WalletTopup.findById(notes.topup_id)
      : null;
  if (!topup && (paymentId || rzpOrderId)) {
    const orConds: any[] = [];
    if (paymentId) orConds.push({ razorpayPaymentId: paymentId });
    if (rzpOrderId) orConds.push({ razorpayOrderId: rzpOrderId });
    topup = await WalletTopup.findOne({ $or: orConds });
  }

  let giftCard =
    !topup && notes.kind === 'GIFTCARD_PURCHASE' && notes.giftcard_id && mongoose.Types.ObjectId.isValid(String(notes.giftcard_id))
      ? await GiftCard.findById(notes.giftcard_id)
      : null;
  if (!topup && !giftCard && (paymentId || rzpOrderId)) {
    const orConds: any[] = [];
    if (paymentId) orConds.push({ razorpayPaymentId: paymentId });
    if (rzpOrderId) orConds.push({ razorpayOrderId: rzpOrderId });
    giftCard = await GiftCard.findOne({ $or: orConds });
  }

  let order =
    !topup && !giftCard && notes.order_id && mongoose.Types.ObjectId.isValid(String(notes.order_id))
      ? await Order.findById(notes.order_id)
      : null;
  if (!topup && !giftCard && !order && (paymentId || rzpOrderId)) {
    const orConds: any[] = [];
    if (paymentId) orConds.push({ razorpayPaymentId: paymentId });
    if (rzpOrderId) orConds.push({ razorpayOrderId: rzpOrderId });
    order = await Order.findOne({ $or: orConds });
  }

  const shouldReverse = isReverseRequiredEvent(event, disputeEntity);

  // 1) WALLET TOPUP
  if (topup) {
    if (!shouldReverse && event === 'payment.dispute.won') {
      const { incident } = await upsertExternalIncident({
        restaurantId: topup.restaurantId,
        externalEventId: `${incidentKey}:won`,
        kind: 'WALLET_TOPUP_REFUND_DISPUTE',
        customerId: topup.customerId,
        topupId: topup._id,
        shortfallINR: 0,
        notes: `Razorpay dispute ${externalId} won for wallet top-up ${topup._id.toString()}.`,
        metadata: { event, externalId, paymentId, status: disputeEntity.status },
      });
      return {
        handled: true,
        status: 'dispute_won_recorded',
        entityKind: 'WALLET_TOPUP',
        incidentId: incident?._id?.toString(),
      };
    }

    // Out-of-order PENDING/EXPIRED/FAILED topup -> mark REVERSED so late payment.captured cannot credit
    if (topup.status !== 'SUCCEEDED' && topup.status !== 'REVERSED') {
      await WalletTopup.updateOne(
        { _id: topup._id, status: { $in: ['PENDING', 'EXPIRED', 'FAILED'] } },
        { $set: { status: 'REVERSED', ...(paymentId ? { razorpayPaymentId: paymentId } : {}) } }
      );
      const { incident } = await upsertExternalIncident({
        restaurantId: topup.restaurantId,
        externalEventId: incidentKey,
        kind: 'WALLET_TOPUP_REFUND_DISPUTE',
        customerId: topup.customerId,
        topupId: topup._id,
        shortfallINR: 0,
        notes: `Razorpay ${event} (${externalId}) received for non-captured top-up ${topup._id.toString()} (status=${topup.status}); marked REVERSED to block late capture.`,
        metadata: { event, externalId, paymentId, topupStatus: topup.status, eventAmountPaise },
      });
      return {
        handled: true,
        status: 'topup_marked_reversed_before_capture',
        entityKind: 'WALLET_TOPUP',
        incidentId: incident?._id?.toString(),
        reversedPaise: 0,
        shortfallPaise: 0,
      };
    }

    const revIdemKey = `rzp-rev:topup:${topup._id.toString()}:${canonicalRevKey}`;
    const existingRevTx = await WalletTransaction.findOne({
      restaurantId: topup.restaurantId,
      idempotencyKey: revIdemKey,
    });

    if (existingRevTx) {
      const w = await getOrCreateWallet(topup.restaurantId, topup.customerId);
      const inc = await LoyaltyIncident.findOne({
        restaurantId: topup.restaurantId,
        externalEventId: incidentKey,
      }).lean();
      return {
        handled: true,
        status: 'already_processed',
        entityKind: 'WALLET_TOPUP',
        incidentId: inc?._id?.toString(),
        reversedPaise: Math.abs(existingRevTx.deltas.paid),
        shortfallPaise: inrToPaise(inc?.shortfallINR || 0),
        walletFrozen: w.status === 'FROZEN',
      };
    }

    // Clamp target reversal by cumulative prior TOPUP_REVERSAL txns on this topup
    const priorRevs = await WalletTransaction.find({
      restaurantId: topup.restaurantId,
      topupId: topup._id,
      type: 'TOPUP_REVERSAL',
    })
      .select('deltas.paid')
      .lean();
    const alreadyReversedPaise = priorRevs.reduce((s, t: any) => s + Math.abs(t.deltas?.paid || 0), 0);
    const remainingTopupCap = Math.max(0, topup.amountPaise - alreadyReversedPaise);
    const targetPaise = Math.min(remainingTopupCap, eventAmountPaise || remainingTopupCap);

    const revResult = await runInTransaction(async (session) => {
      const r = await reverseExternalTopupOrGiftBucket({
        restaurantId: topup!.restaurantId,
        customerId: topup!.customerId,
        bucket: 'PAID',
        targetPaise,
        topupId: topup!._id,
        idempotencyKey: revIdemKey,
        freezeReasonIfShortfall: `Wallet frozen due to external Razorpay ${event} (${externalId}); part of top-up balance was already spent.`,
        reason: `External Razorpay ${event} (${externalId})`,
        session,
        now,
      });

      if (alreadyReversedPaise + targetPaise >= topup!.amountPaise) {
        await WalletTopup.updateOne(
          { _id: topup!._id, restaurantId: topup!.restaurantId },
          { $set: { status: 'REVERSED' } },
          session ? { session } : undefined
        );
      }
      return r;
    });

    const { incident } = await upsertExternalIncident({
      restaurantId: topup.restaurantId,
      externalEventId: incidentKey,
      kind: 'WALLET_TOPUP_REFUND_DISPUTE',
      customerId: topup.customerId,
      walletId: revResult.wallet._id as any,
      topupId: topup._id,
      shortfallINR: paiseToInr(revResult.shortfallPaise),
      notes: `Razorpay ${event} (${externalId}) for top-up ₹${paiseToInr(topup.amountPaise)}: reversed unspent ₹${paiseToInr(revResult.reversedPaise)}, already spent shortfall ₹${paiseToInr(revResult.shortfallPaise)}.${revResult.frozen ? ' Wallet frozen pending review.' : ''}`,
      metadata: {
        event,
        externalId,
        paymentId,
        reasonCode: disputeEntity.reason_code || null,
        targetPaise,
        reversedPaise: revResult.reversedPaise,
        shortfallPaise: revResult.shortfallPaise,
        walletFrozen: revResult.frozen,
      },
    });

    return {
      handled: true,
      status: 'ok',
      entityKind: 'WALLET_TOPUP',
      incidentId: incident?._id?.toString(),
      reversedPaise: revResult.reversedPaise,
      shortfallPaise: revResult.shortfallPaise,
      walletFrozen: revResult.frozen,
    };
  }

  // 2) GIFT CARD PURCHASE
  if (giftCard) {
    if (!shouldReverse && event === 'payment.dispute.won') {
      const { incident } = await upsertExternalIncident({
        restaurantId: giftCard.restaurantId,
        externalEventId: `${incidentKey}:won`,
        kind: 'GIFTCARD_REFUND_DISPUTE',
        customerId: giftCard.redeemedByCustomerId || giftCard.purchaserCustomerId,
        giftCardId: giftCard._id,
        shortfallINR: 0,
        notes: `Razorpay dispute ${externalId} won for gift card ${giftCard._id.toString()}.`,
        metadata: { event, externalId, paymentId },
      });
      return {
        handled: true,
        status: 'dispute_won_recorded',
        entityKind: 'GIFTCARD_PURCHASE',
        incidentId: incident?._id?.toString(),
      };
    }

    // Pending or Active unredeemed gift card -> void immediately & open incident
    if (giftCard.status !== 'REDEEMED') {
      if (giftCard.status === 'PENDING_PAYMENT' || giftCard.status === 'ACTIVE') {
        await GiftCard.updateOne(
          { _id: giftCard._id, restaurantId: giftCard.restaurantId, status: { $in: ['PENDING_PAYMENT', 'ACTIVE'] } },
          {
            $set: {
              status: 'VOID',
              balancePaise: 0,
              voidedReason: `External Razorpay ${event} (${externalId})`,
            },
          }
        );
      }
      const { incident } = await upsertExternalIncident({
        restaurantId: giftCard.restaurantId,
        externalEventId: incidentKey,
        kind: 'GIFTCARD_REFUND_DISPUTE',
        customerId: giftCard.purchaserCustomerId,
        giftCardId: giftCard._id,
        shortfallINR: 0,
        notes: `Razorpay ${event} (${externalId}) for unredeemed gift card ₹${paiseToInr(giftCard.faceValuePaise)} (was ${giftCard.status}); card voided.`,
        metadata: {
          event,
          externalId,
          paymentId,
          priorStatus: giftCard.status,
          faceValuePaise: giftCard.faceValuePaise,
        },
      });
      return {
        handled: true,
        status: 'giftcard_voided',
        entityKind: 'GIFTCARD_PURCHASE',
        incidentId: incident?._id?.toString(),
        reversedPaise: 0,
        shortfallPaise: 0,
      };
    }

    // Redeemed gift card -> reverse unspent gift balance from recipient's wallet & freeze if shortfall
    const targetPaise = Math.min(giftCard.faceValuePaise, eventAmountPaise || giftCard.faceValuePaise);
    const recipientId = giftCard.redeemedByCustomerId;

    if (!recipientId) {
      const { incident } = await upsertExternalIncident({
        restaurantId: giftCard.restaurantId,
        externalEventId: incidentKey,
        kind: 'GIFTCARD_REFUND_DISPUTE',
        giftCardId: giftCard._id,
        shortfallINR: paiseToInr(targetPaise),
        notes: `Razorpay ${event} (${externalId}) for redeemed gift card missing redeemedByCustomerId.`,
        metadata: { event, externalId, paymentId, targetPaise },
      });
      return {
        handled: true,
        status: 'giftcard_redeemed_missing_recipient',
        entityKind: 'GIFTCARD_PURCHASE',
        incidentId: incident?._id?.toString(),
      };
    }

    const revIdemKey = `rzp-rev:gc:${giftCard._id.toString()}:${canonicalRevKey}`;
    const revResult = await runInTransaction(async (session) =>
      reverseExternalTopupOrGiftBucket({
        restaurantId: giftCard!.restaurantId,
        customerId: recipientId,
        bucket: 'GIFT',
        targetPaise,
        giftCardId: giftCard!._id,
        idempotencyKey: revIdemKey,
        freezeReasonIfShortfall: `Wallet frozen due to external Razorpay ${event} (${externalId}) on redeemed gift card.`,
        reason: `External Razorpay ${event} (${externalId}) on gift card`,
        session,
        now,
      })
    );

    const { incident } = await upsertExternalIncident({
      restaurantId: giftCard.restaurantId,
      externalEventId: incidentKey,
      kind: 'GIFTCARD_REFUND_DISPUTE',
      customerId: recipientId,
      walletId: revResult.wallet._id as any,
      giftCardId: giftCard._id,
      shortfallINR: paiseToInr(revResult.shortfallPaise),
      notes: `Razorpay ${event} (${externalId}) for redeemed gift card ₹${paiseToInr(giftCard.faceValuePaise)}: reversed unspent gift balance ₹${paiseToInr(revResult.reversedPaise)}, shortfall ₹${paiseToInr(revResult.shortfallPaise)}.${revResult.frozen ? ' Recipient wallet frozen.' : ''}`,
      metadata: {
        event,
        externalId,
        paymentId,
        targetPaise,
        reversedPaise: revResult.reversedPaise,
        shortfallPaise: revResult.shortfallPaise,
        walletFrozen: revResult.frozen,
      },
    });

    return {
      handled: true,
      status: 'ok',
      entityKind: 'GIFTCARD_PURCHASE',
      incidentId: incident?._id?.toString(),
      reversedPaise: revResult.reversedPaise,
      shortfallPaise: revResult.shortfallPaise,
      walletFrozen: revResult.frozen,
    };
  }

  // 3) ONLINE FOOD ORDER
  if (order) {
    const { incident } = await upsertExternalIncident({
      restaurantId: order.restaurantId,
      externalEventId: incidentKey,
      kind: 'ORDER_REFUND_DISPUTE',
      orderId: order._id,
      shortfallINR: paiseToInr(eventAmountPaise || inrToPaise(order.totalAmountINR || 0)),
      notes: `Razorpay ${event} (${externalId}) on online order ${order._id.toString()} (₹${order.totalAmountINR || 0}, payment=${paymentId || 'n/a'}). Review and trigger admin reversal of loyalty/offers if appropriate.`,
      metadata: {
        event,
        externalId,
        paymentId,
        rzpOrderId,
        reasonCode: disputeEntity.reason_code || null,
        disputeStatus: disputeEntity.status || null,
        orderTotalINR: order.totalAmountINR || 0,
        walletPaidINR: order.walletPaidINR || 0,
        amountPaise: eventAmountPaise,
      },
    });

    return {
      handled: true,
      status: 'order_incident_opened',
      entityKind: 'ONLINE_ORDER',
      incidentId: incident?._id?.toString(),
    };
  }

  return { handled: true, status: 'entity_not_found' };
}
