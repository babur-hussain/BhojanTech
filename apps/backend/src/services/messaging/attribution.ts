import mongoose from 'mongoose';
import { Campaign } from '../../models/Campaign';
import { CampaignRecipient } from '../../models/CampaignRecipient';
import { JourneyEnrollment } from '../../models/JourneyEnrollment';
import { getOrInitMessagingSettings } from './consent';

/**
 * Attributes a paid invoice/order back to the latest SENT (or HOLDOUT) journey enrollment
 * and CampaignRecipient within the configured attribution window. Idempotent per invoice/order.
 */
export async function attributeConversion(params: {
  restaurantId: string;
  customerId: string;
  orderId: string;
  invoiceId?: string;
  amountINR: number;
  usedCouponCode?: string | null;
  usedVoucherCode?: string | null;
  at?: Date;
}): Promise<{ journeyAttributedId?: string; campaignAttributedId?: string }> {
  const {
    restaurantId,
    customerId,
    orderId,
    invoiceId,
    amountINR,
    usedCouponCode,
    usedVoucherCode,
    at = new Date(),
  } = params;

  if (!customerId || !orderId || amountINR <= 0) return {};

  const settings = await getOrInitMessagingSettings(restaurantId);
  const defaultWindowDays = settings.attributionWindowDays || 7;
  const maxLookbackDate = new Date(at.getTime() - 90 * 24 * 60 * 60 * 1000);

  let journeyAttributedId: string | undefined;
  let campaignAttributedId: string | undefined;

  // Idempotent guard: already attributed this orderId?
  const alreadyJourney = await JourneyEnrollment.findOne({
    restaurantId,
    customerId,
    'converted.orderId': orderId,
    'converted.reversedAt': null,
  }).lean();

  if (!alreadyJourney) {
    // Check SENT enrollment first, then HOLDOUT enrollment (measured from createdAt)
    const sentCandidates = await JourneyEnrollment.find({
      restaurantId,
      customerId,
      status: { $in: ['SENT', 'HOLDOUT'] },
      $or: [
        { 'converted.orderId': { $exists: false } },
        { 'converted.orderId': null },
        { 'converted.reversedAt': { $ne: null } },
      ],
      createdAt: { $gte: maxLookbackDate },
    })
      .populate('journeyId', 'attributionWindowDays')
      .sort({ sentAt: -1, createdAt: -1 })
      .limit(10);

    for (const enr of sentCandidates) {
      const baseTime = enr.status === 'SENT' ? enr.sentAt || enr.createdAt : enr.createdAt;
      if (!baseTime || baseTime.getTime() > at.getTime()) continue;
      const winDays = (enr.journeyId as any)?.attributionWindowDays || defaultWindowDays;
      const cutoffMs = winDays * 24 * 60 * 60 * 1000;
      if (at.getTime() - baseTime.getTime() > cutoffMs) continue;

      const directRedemption = Boolean(
        (enr.rewardRef?.couponCode && usedCouponCode && enr.rewardRef.couponCode === usedCouponCode) ||
          (enr.rewardRef?.voucherCode && usedVoucherCode && enr.rewardRef.voucherCode === usedVoucherCode)
      );

      await JourneyEnrollment.updateOne(
        { _id: enr._id },
        {
          $set: {
            converted: {
              orderId: new mongoose.Types.ObjectId(orderId),
              ...(invoiceId ? { invoiceId: new mongoose.Types.ObjectId(invoiceId) } : {}),
              amountINR,
              at,
              reversedAt: null,
              directRedemption,
            },
          },
        }
      );
      journeyAttributedId = enr._id.toString();
      break;
    }
  } else {
    journeyAttributedId = alreadyJourney._id.toString();
  }

  // Campaign attribution (SENT, DELIVERED, READ, or HOLDOUT within attributionWindowDays)
  const alreadyCampaign = await CampaignRecipient.findOne({
    restaurantId,
    customerId,
    orderId,
    reversedAt: null,
  }).lean();

  if (!alreadyCampaign) {
    const campaignWindowStart = new Date(at.getTime() - defaultWindowDays * 24 * 60 * 60 * 1000);
    const campRecip = await CampaignRecipient.findOne({
      restaurantId,
      customerId,
      responded: { $ne: true },
      status: { $in: ['SENT', 'DELIVERED', 'READ', 'HOLDOUT'] },
      $or: [
        { sentAt: { $gte: campaignWindowStart, $lte: at } },
        { isHoldout: true, createdAt: { $gte: campaignWindowStart, $lte: at } },
      ],
    }).sort({ sentAt: -1, createdAt: -1 });

    if (campRecip) {
      await CampaignRecipient.updateOne(
        { _id: campRecip._id },
        {
          $set: {
            responded: true,
            respondedAt: at,
            orderId: new mongoose.Types.ObjectId(orderId),
            revenueFromOrder: amountINR,
            reversedAt: null,
          },
        }
      );
      if (!campRecip.isHoldout) {
        await Campaign.updateOne(
          { _id: campRecip.campaignId, restaurantId },
          { $inc: { totalResponded: 1, respondedCount: 1, revenueGenerated: amountINR, attributedRevenueINR: amountINR } }
        );
      }
      campaignAttributedId = campRecip._id.toString();
    }
  } else {
    campaignAttributedId = alreadyCampaign._id.toString();
  }

  return { journeyAttributedId, campaignAttributedId };
}

export async function reverseAttributionForOrder(params: {
  restaurantId: string;
  orderId: string;
  at?: Date;
}): Promise<void> {
  const { restaurantId, orderId, at = new Date() } = params;
  if (!orderId) return;

  await JourneyEnrollment.updateMany(
    {
      restaurantId,
      'converted.orderId': orderId,
      'converted.reversedAt': null,
    },
    { $set: { 'converted.reversedAt': at } }
  );

  const recips = await CampaignRecipient.find({
    restaurantId,
    orderId,
    responded: true,
    reversedAt: null,
  });

  for (const r of recips) {
    await CampaignRecipient.updateOne(
      { _id: r._id, responded: true, reversedAt: null },
      { $set: { responded: false, reversedAt: at } }
    );
    if (!r.isHoldout && r.revenueFromOrder > 0) {
      await Campaign.updateOne(
        { _id: r.campaignId, restaurantId },
        {
          $inc: {
            totalResponded: -1,
            respondedCount: -1,
            revenueGenerated: -r.revenueFromOrder,
            attributedRevenueINR: -r.revenueFromOrder,
          },
        }
      );
    }
  }
}
