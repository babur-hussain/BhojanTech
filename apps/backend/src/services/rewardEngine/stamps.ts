import mongoose from 'mongoose';
import { LoyaltyIncident } from '../../models/LoyaltyIncident';
import { RewardVoucher } from '../../models/RewardVoucher';
import { StampCard } from '../../models/StampCard';
import { StampEntry } from '../../models/StampEntry';
import { StampProgram } from '../../models/StampProgram';
import { getISTDateISO, getISTDayRange } from '../../utils/istDate';
import { getOrInitSettings } from '../loyaltyEngine';
import { isDuplicateKeyError } from '../loyaltyEngine/lots';
import { publishLoyaltyEvent } from '../loyaltyEngine/events';
import type { CouponEvalLine } from '../couponEngine/rules';
import { computeStampAward } from './rules';
import { issueDirectVoucher } from './vouchers';

export interface StampAwardInput {
  restaurantId: string;
  orderId: string;
  customerId: string;
  branchId?: string;
  channel: 'POS' | 'ONLINE' | 'QR';
  orderType: 'DINE_IN' | 'TAKEAWAY' | 'DELIVERY';
  subtotalINR: number;
  grandTotalINR: number;
  lines: CouponEvalLine[];
  at?: Date;
}

function computeCardExpiry(
  cardExpiryDays: number | null | undefined,
  refDate: Date
): Date | null {
  if (!cardExpiryDays || cardExpiryDays <= 0) return null;
  return new Date(refDate.getTime() + cardExpiryDays * 24 * 60 * 60 * 1000);
}

export async function expireStaleStampCards(
  restaurantId: string,
  customerId: string,
  now: Date
): Promise<void> {
  await StampCard.updateMany(
    {
      restaurantId,
      customerId,
      status: 'ACTIVE',
      expiresAt: { $ne: null, $lte: now },
    },
    { $set: { status: 'EXPIRED' } }
  );
}

async function getOrCreateActiveCard(params: {
  restaurantId: string;
  customerId: string;
  program: any;
  now: Date;
}) {
  const { restaurantId, customerId, program, now } = params;
  let card = await StampCard.findOne({
    restaurantId,
    customerId,
    programId: program._id,
    status: 'ACTIVE',
  });
  if (card) return card;

  const latest = await StampCard.findOne({
    restaurantId,
    customerId,
    programId: program._id,
  })
    .sort({ cardNumber: -1 })
    .select('cardNumber')
    .lean();

  const nextNum = (latest?.cardNumber || 0) + 1;
  try {
    card = await StampCard.create({
      restaurantId,
      customerId,
      programId: program._id,
      cardNumber: nextNum,
      stampCount: 0,
      status: 'ACTIVE',
      startedAt: now,
      lastStampAt: null,
      expiresAt:
        program.expiryBasis === 'FIRST_STAMP'
          ? computeCardExpiry(program.cardExpiryDays, now)
          : null,
    });
    return card;
  } catch (err: any) {
    if (isDuplicateKeyError(err)) {
      const existing = await StampCard.findOne({
        restaurantId,
        customerId,
        programId: program._id,
        status: 'ACTIVE',
      });
      if (existing) return existing;
    }
    throw err;
  }
}

export async function processStampsForOrder(
  input: StampAwardInput
): Promise<{ programsAwarded: number; totalStampsAdded: number; cardsCompleted: number }> {
  const { restaurantId, orderId, customerId, at = new Date() } = input;
  if (!customerId || !mongoose.Types.ObjectId.isValid(orderId)) {
    return { programsAwarded: 0, totalStampsAdded: 0, cardsCompleted: 0 };
  }

  const settings = await getOrInitSettings(restaurantId);
  if (settings.stampsEnabled === false || settings.isEnabled === false) {
    return { programsAwarded: 0, totalStampsAdded: 0, cardsCompleted: 0 };
  }

  await expireStaleStampCards(restaurantId, customerId, at);

  const programs = await StampProgram.find({ restaurantId, isActive: true }).lean();
  if (programs.length === 0) {
    return { programsAwarded: 0, totalStampsAdded: 0, cardsCompleted: 0 };
  }

  const { start: dayStart, end: dayEnd } = getISTDayRange(getISTDateISO(at));
  let programsAwarded = 0;
  let totalStampsAdded = 0;
  let cardsCompleted = 0;

  for (const program of programs) {
    const existingEntry = await StampEntry.exists({ programId: program._id, orderId });
    if (existingEntry) continue;

    const todayAgg = await StampEntry.aggregate([
      {
        $match: {
          restaurantId: new mongoose.Types.ObjectId(restaurantId),
          customerId: new mongoose.Types.ObjectId(customerId),
          programId: program._id,
          at: { $gte: dayStart, $lte: dayEnd },
          $or: [{ reversedAt: null }, { reversedAt: { $exists: false } }],
        },
      },
      { $group: { _id: null, total: { $sum: '$count' } } },
    ]);
    const stampsEarnedToday = todayAgg[0]?.total || 0;

    const existingActiveCard = await StampCard.findOne({
      restaurantId,
      customerId,
      programId: program._id,
      status: 'ACTIVE',
    }).lean();

    const award = computeStampAward({
      program: program as any,
      order: {
        branchId: input.branchId,
        channel: input.channel,
        orderType: input.orderType,
        subtotalINR: input.subtotalINR,
        grandTotalINR: input.grandTotalINR,
        lines: input.lines,
      },
      card: existingActiveCard,
      stampsEarnedToday,
      now: at,
    });

    if (award.stampsToAdd <= 0) continue;

    let activeCard = await getOrCreateActiveCard({
      restaurantId,
      customerId,
      program,
      now: at,
    });

    try {
      await StampEntry.create({
        restaurantId,
        cardId: activeCard._id,
        programId: program._id,
        customerId,
        orderId,
        count: award.stampsToAdd,
        at,
      });
    } catch (err: any) {
      if (isDuplicateKeyError(err)) {
        continue; // Already stamped for this order + program
      }
      throw err;
    }

    const updatedExpiry =
      program.expiryBasis === 'LAST_STAMP'
        ? computeCardExpiry(program.cardExpiryDays, at)
        : activeCard.expiresAt || computeCardExpiry(program.cardExpiryDays, activeCard.startedAt || at);

    const updatedCard = await StampCard.findOneAndUpdate(
      { _id: activeCard._id, restaurantId, status: 'ACTIVE' },
      {
        $inc: { stampCount: award.stampsToAdd },
        $set: {
          lastStampAt: at,
          ...(updatedExpiry ? { expiresAt: updatedExpiry } : {}),
        },
      },
      { new: true }
    );
    if (!updatedCard) continue;

    programsAwarded += 1;
    totalStampsAdded += award.stampsToAdd;

    publishLoyaltyEvent({
      type: 'STAMP_ADDED',
      restaurantId,
      customerId,
      programId: program._id.toString(),
      cardId: updatedCard._id.toString(),
      orderId,
      stampsAdded: award.stampsToAdd,
      stampCount: Math.min(updatedCard.stampCount, program.stampsRequired),
      stampsRequired: program.stampsRequired,
    });

    // Completion loop (handles carry-over overflow if carryOverExtraStamps is true)
    let curCard: any = updatedCard;
    let safetyIter = 0;
    while (curCard && curCard.stampCount >= program.stampsRequired && safetyIter < 10) {
      safetyIter += 1;
      const overflow = program.carryOverExtraStamps
        ? curCard.stampCount - program.stampsRequired
        : 0;

      const completed = await StampCard.findOneAndUpdate(
        { _id: curCard._id, restaurantId, status: 'ACTIVE' },
        {
          $set: {
            status: 'COMPLETED',
            completedAt: at,
            stampCount: program.stampsRequired,
          },
        },
        { new: true }
      );
      if (!completed) break;

      const voucherRes = await issueDirectVoucher({
        restaurantId,
        customerId,
        source: 'STAMP_CARD',
        rewardTemplate: program.rewardTemplate as any,
        voucherValidityDays: program.voucherValidityDays || 30,
        idempotencyKey: `stampvoucher:${completed._id.toString()}`,
        now: at,
      });

      await StampCard.updateOne(
        { _id: completed._id },
        { $set: { voucherId: voucherRes.voucher._id } }
      );

      cardsCompleted += 1;
      publishLoyaltyEvent({
        type: 'STAMP_CARD_COMPLETED',
        restaurantId,
        customerId,
        programId: program._id.toString(),
        cardId: completed._id.toString(),
        voucherId: voucherRes.voucher._id.toString(),
      });

      if (overflow > 0) {
        try {
          curCard = await StampCard.create({
            restaurantId,
            customerId,
            programId: program._id,
            cardNumber: completed.cardNumber + 1,
            stampCount: overflow,
            status: 'ACTIVE',
            startedAt: at,
            lastStampAt: at,
            expiresAt: computeCardExpiry(program.cardExpiryDays, at),
          });
        } catch (err: any) {
          if (isDuplicateKeyError(err)) break;
          throw err;
        }
      } else {
        curCard = null;
      }
    }
  }

  return { programsAwarded, totalStampsAdded, cardsCompleted };
}

export async function reverseStampsForOrder(params: {
  restaurantId: string;
  orderId: string;
  reason?: string;
  now?: Date;
}): Promise<{ reversedEntries: number; incidentsCreated: number }> {
  const { restaurantId, orderId, reason = 'Order cancelled/reversed', now = new Date() } = params;
  if (!mongoose.Types.ObjectId.isValid(orderId)) {
    return { reversedEntries: 0, incidentsCreated: 0 };
  }

  const entries = await StampEntry.find({
    restaurantId,
    orderId,
    $or: [{ reversedAt: null }, { reversedAt: { $exists: false } }],
  });

  let reversedEntries = 0;
  let incidentsCreated = 0;

  for (const entry of entries) {
    const marked = await StampEntry.findOneAndUpdate(
      { _id: entry._id, $or: [{ reversedAt: null }, { reversedAt: { $exists: false } }] },
      { $set: { reversedAt: now } },
      { new: true }
    );
    if (!marked) continue;
    reversedEntries += 1;

    const card = await StampCard.findOne({ _id: entry.cardId, restaurantId });
    if (!card) continue;

    if (card.status === 'ACTIVE') {
      const nextCount = Math.max(0, card.stampCount - entry.count);
      await StampCard.updateOne(
        { _id: card._id, restaurantId },
        { $set: { stampCount: nextCount } }
      );
      continue;
    }

    if (card.status === 'COMPLETED' && card.voucherId) {
      const voucher = await RewardVoucher.findOne({ _id: card.voucherId, restaurantId });
      if (voucher && voucher.status === 'USED') {
        await LoyaltyIncident.create({
          restaurantId,
          customerId: card.customerId,
          orderId,
          kind: 'STAMP_REVERSAL_AFTER_USE',
          voucherId: voucher._id,
          stampCardId: card._id,
          shortfallPoints: 0,
          shortfallINR: 0,
          status: 'OPEN',
          notes: `Stamp card #${card.cardNumber} reversed after reward voucher ${voucher.code} was already USED (${reason})`,
        });
        incidentsCreated += 1;
        continue;
      }

      if (voucher && voucher.status !== 'VOID') {
        await RewardVoucher.updateOne(
          { _id: voucher._id, restaurantId },
          {
            $set: {
              status: 'VOID',
              voidedReason: reason,
              reservedOrderId: null,
              reservedUntil: null,
            },
          }
        );
      }

      // Compute remaining net non-reversed stamps logged specifically on this card
      const activeEntriesOnCard = await StampEntry.find({
        cardId: card._id,
        $or: [{ reversedAt: null }, { reversedAt: { $exists: false } }],
      }).lean();
      const reopenedCount = activeEntriesOnCard.reduce((s, e) => s + (e.count || 0), 0);

      // Handle partial unique index on ACTIVE { restaurantId, customerId, programId } safely:
      // if an empty/carryover ACTIVE card was created after this completed card, remove it only if it has no entries of its own
      const newerActive = await StampCard.findOne({
        restaurantId,
        customerId: card.customerId,
        programId: card.programId,
        status: 'ACTIVE',
        cardNumber: { $gt: card.cardNumber },
      });
      if (newerActive) {
        const newerEntries = await StampEntry.countDocuments({
          cardId: newerActive._id,
          $or: [{ reversedAt: null }, { reversedAt: { $exists: false } }],
        });
        if (newerEntries === 0) {
          await StampCard.deleteOne({ _id: newerActive._id });
        } else {
          // A subsequent order already earned stamps on the new card -> cannot reopen older card safely without violating single ACTIVE card invariant;
          // instead keep older card COMPLETED without re-issuing voided voucher or adjust newer card carryover
          await StampCard.updateOne(
            { _id: card._id, restaurantId },
            { $set: { voucherId: null } }
          );
          continue;
        }
      }

      await StampCard.updateOne(
        { _id: card._id, restaurantId },
        {
          $set: {
            status: 'ACTIVE',
            stampCount: Math.max(0, reopenedCount),
            completedAt: null,
            voucherId: null,
          },
        }
      );
    }
  }

  return { reversedEntries, incidentsCreated };
}

export async function getStampsPreviewForOrder(params: {
  restaurantId: string;
  customerId?: string;
  branchId?: string;
  channel: 'POS' | 'ONLINE' | 'QR';
  orderType: 'DINE_IN' | 'TAKEAWAY' | 'DELIVERY';
  subtotalINR: number;
  grandTotalINR: number;
  lines: CouponEvalLine[];
  now?: Date;
}) {
  const { restaurantId, customerId, now = new Date() } = params;
  const settings = await getOrInitSettings(restaurantId);
  if (settings.stampsEnabled === false || settings.isEnabled === false) {
    return [];
  }

  const programs = await StampProgram.find({ restaurantId, isActive: true }).lean();
  if (programs.length === 0) return [];

  const { start: dayStart, end: dayEnd } = getISTDayRange(getISTDateISO(now));
  const results: Array<{
    programId: string;
    name: string;
    artwork: any;
    stampsRequired: number;
    currentStamps: number;
    stampsToAdd: number;
    willComplete: boolean;
    rewardName: string;
  }> = [];

  for (const program of programs) {
    let currentStamps = 0;
    let stampsEarnedToday = 0;
    let activeCard: any = null;

    if (customerId) {
      activeCard = await StampCard.findOne({
        restaurantId,
        customerId,
        programId: program._id,
        status: 'ACTIVE',
      }).lean();
      if (activeCard && (!activeCard.expiresAt || new Date(activeCard.expiresAt) > now)) {
        currentStamps = activeCard.stampCount || 0;
      }
      const todayAgg = await StampEntry.aggregate([
        {
          $match: {
            restaurantId: new mongoose.Types.ObjectId(restaurantId),
            customerId: new mongoose.Types.ObjectId(customerId),
            programId: program._id,
            at: { $gte: dayStart, $lte: dayEnd },
            $or: [{ reversedAt: null }, { reversedAt: { $exists: false } }],
          },
        },
        { $group: { _id: null, total: { $sum: '$count' } } },
      ]);
      stampsEarnedToday = todayAgg[0]?.total || 0;
    }

    const award = computeStampAward({
      program: program as any,
      order: {
        branchId: params.branchId,
        channel: params.channel,
        orderType: params.orderType,
        subtotalINR: params.subtotalINR,
        grandTotalINR: params.grandTotalINR,
        lines: params.lines,
      },
      card: activeCard,
      stampsEarnedToday,
      now,
    });

    if (award.stampsToAdd > 0 || currentStamps > 0) {
      results.push({
        programId: program._id.toString(),
        name: program.name,
        artwork: program.artwork || { emoji: '☕' },
        stampsRequired: program.stampsRequired,
        currentStamps,
        stampsToAdd: award.stampsToAdd,
        willComplete: currentStamps + award.stampsToAdd >= program.stampsRequired,
        rewardName: program.rewardTemplate?.name || 'Reward Voucher',
      });
    }
  }

  return results;
}
