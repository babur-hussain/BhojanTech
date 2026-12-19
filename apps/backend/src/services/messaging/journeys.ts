import mongoose from 'mongoose';
import crypto from 'crypto';
import { Journey, IJourney, JourneyRewardAttachType } from '../../models/Journey';
import { JourneyEnrollment, IJourneyEnrollment } from '../../models/JourneyEnrollment';
import { MessageLog } from '../../models/MessageLog';
import {
  computePhoneHash,
  Customer,
  decryptCustomerList,
  decryptCustomerRecord,
  ICustomer,
  withEncryptedPhoneSelect,
} from '../../models/Customer';
import { Restaurant } from '../../models/Restaurant';
import { CouponCode } from '../../models/CouponCode';
import { RewardVoucher } from '../../models/RewardVoucher';
import { LoyaltyMilestone } from '../../models/LoyaltyMilestone';
import { LoyaltyIncident } from '../../models/LoyaltyIncident';
import { WalletBonusLot } from '../../models/WalletBonusLot';
import { Order } from '../../models/Order';
import { MessagingSettings, IMessagingSettings } from '../../models/MessagingSettings';
import { LoyaltySettings, normalizeProgramName } from '../../models/LoyaltySettings';
import { Campaign } from '../../models/Campaign';
import { CampaignRecipient } from '../../models/CampaignRecipient';
import { TemplateCategory } from '../../models/MessageTemplate';
import { ConsentChannel, ConsentPurpose } from '../../models/CustomerConsent';
import { getISTDateISO, getISTDayRange } from '../../utils/istDate';
import { maskPhoneNumber, signUnsubscribeToken } from '../../utils/security';
import { AppError } from '../../utils/AppError';
import { adjust } from '../loyaltyEngine';
import { LoyaltyDomainEvent, publishLoyaltyEvent } from '../loyaltyEngine/events';
import { generateUniqueVoucherCode, resolveTemplateSnapshot } from '../rewardEngine/vouchers';
import { sendBulkSMS } from '../smsService';
import { checkCustomerCanSend, getOrInitMessagingSettings, suppressPhone } from './consent';
import { resolveSendableTemplate } from './templates';
import { getWhatsAppSender } from './sender';
import {
  arbitratePriority,
  buildOccurrenceKey,
  checkFrequencyCap,
  isInHoldout,
  isInQuietHoursIST,
  isWithinSendWindow,
  mapMessagingError,
  nextQuietHoursEndUTC,
  renderTemplateVariables,
  resolveCustomerLanguage,
  sanitizeTemplateVar,
} from './rules';
import {
  enqueueJourneySendJob,
  isJourneysKillSwitchEnabled,
} from './queue';

export interface JourneySendJobData {
  enrollmentId: string;
}

export interface CampaignSendJobData {
  campaignId: string;
  recipientId: string;
  channel: 'WHATSAPP' | 'SMS';
  purpose: 'MARKETING';
}

export interface JourneyDefinition {
  key: string;
  name: string;
  isEnabled: boolean;
  category: TemplateCategory;
  trigger: {
    kind: 'EVENT' | 'SCHEDULE';
    event?: string;
    lapsedDays?: number;
  };
  delayMinutes: number;
  sendWindowHours: number;
  conditions: {
    tiers: string[];
    segments: string[];
    minBillINR?: number;
    branchIds: string[];
  };
  templateKey: string;
  rewardAttach: {
    type: JourneyRewardAttachType;
    config?: Record<string, any>;
  };
  priority: number;
  holdoutPercent: number;
  attributionWindowDays: number;
  smsFallback: boolean;
  disabledReason?: string;
}

export const BUILT_IN_JOURNEYS: JourneyDefinition[] = [
  {
    key: 'WELCOME',
    name: 'Welcome First Visit',
    isEnabled: false,
    category: 'MARKETING',
    trigger: { kind: 'EVENT', event: 'FIRST_VISIT' },
    delayMinutes: 10,
    sendWindowHours: 24,
    conditions: { tiers: [], segments: [], branchIds: [] },
    templateKey: 'WELCOME',
    rewardAttach: { type: 'NONE', config: {} },
    priority: 60,
    holdoutPercent: 10,
    attributionWindowDays: 7,
    smsFallback: false,
  },
  {
    key: 'POINTS_EARNED',
    name: 'Points Earned Confirmation',
    isEnabled: false,
    category: 'UTILITY',
    trigger: { kind: 'EVENT', event: 'POINTS_EARNED' },
    delayMinutes: 2,
    sendWindowHours: 24,
    conditions: { tiers: [], segments: [], branchIds: [] },
    templateKey: 'POINTS_EARNED',
    rewardAttach: { type: 'NONE', config: {} },
    priority: 70,
    holdoutPercent: 0,
    attributionWindowDays: 7,
    smsFallback: false,
  },
  {
    key: 'POINTS_EXPIRING',
    name: 'Points Expiry Reminder',
    isEnabled: false,
    category: 'UTILITY',
    trigger: { kind: 'EVENT', event: 'POINTS_EXPIRING' },
    delayMinutes: 0,
    sendWindowHours: 48,
    conditions: { tiers: [], segments: [], branchIds: [] },
    templateKey: 'POINTS_EXPIRING',
    rewardAttach: { type: 'NONE', config: {} },
    priority: 80,
    holdoutPercent: 0,
    attributionWindowDays: 7,
    smsFallback: false,
  },
  {
    key: 'VOUCHER_EXPIRING',
    name: 'Voucher Expiry Reminder',
    isEnabled: false,
    category: 'UTILITY',
    trigger: { kind: 'EVENT', event: 'VOUCHER_EXPIRING' },
    delayMinutes: 0,
    sendWindowHours: 48,
    conditions: { tiers: [], segments: [], branchIds: [] },
    templateKey: 'VOUCHER_EXPIRING',
    rewardAttach: { type: 'NONE', config: {} },
    priority: 75,
    holdoutPercent: 0,
    attributionWindowDays: 7,
    smsFallback: false,
  },
  {
    key: 'STAMP_CARD_COMPLETED',
    name: 'Stamp Card Reward Ready',
    isEnabled: false,
    category: 'UTILITY',
    trigger: { kind: 'EVENT', event: 'STAMP_CARD_COMPLETED' },
    delayMinutes: 0,
    sendWindowHours: 24,
    conditions: { tiers: [], segments: [], branchIds: [] },
    templateKey: 'STAMP_CARD_COMPLETED',
    rewardAttach: { type: 'NONE', config: {} },
    priority: 85,
    holdoutPercent: 0,
    attributionWindowDays: 7,
    smsFallback: false,
  },
  {
    key: 'TIER_UPGRADED',
    name: 'Tier Upgrade Celebration',
    isEnabled: false,
    category: 'UTILITY',
    trigger: { kind: 'EVENT', event: 'TIER_UPGRADED' },
    delayMinutes: 0,
    sendWindowHours: 24,
    conditions: { tiers: [], segments: [], branchIds: [] },
    templateKey: 'TIER_UPGRADED',
    rewardAttach: { type: 'NONE', config: {} },
    priority: 85,
    holdoutPercent: 0,
    attributionWindowDays: 7,
    smsFallback: false,
  },
  {
    key: 'BIRTHDAY',
    name: 'Birthday Offer',
    isEnabled: false,
    category: 'MARKETING',
    trigger: { kind: 'EVENT', event: 'MILESTONE_GRANTED' },
    delayMinutes: 0,
    sendWindowHours: 72,
    conditions: { tiers: [], segments: [], branchIds: [] },
    templateKey: 'BIRTHDAY_OFFER',
    rewardAttach: { type: 'NONE', config: {} },
    priority: 90,
    holdoutPercent: 10,
    attributionWindowDays: 14,
    smsFallback: false,
  },
  {
    key: 'WINBACK_14',
    name: 'Win-Back Stage 1',
    isEnabled: false,
    category: 'MARKETING',
    trigger: { kind: 'SCHEDULE', lapsedDays: 30 },
    delayMinutes: 0,
    sendWindowHours: 48,
    conditions: { tiers: [], segments: [], branchIds: [] },
    templateKey: 'WINBACK',
    rewardAttach: { type: 'NONE', config: {} },
    priority: 40,
    holdoutPercent: 10,
    attributionWindowDays: 7,
    smsFallback: false,
  },
  {
    key: 'WINBACK_30',
    name: 'Win-Back Stage 2',
    isEnabled: false,
    category: 'MARKETING',
    trigger: { kind: 'SCHEDULE', lapsedDays: 60 },
    delayMinutes: 0,
    sendWindowHours: 48,
    conditions: { tiers: [], segments: [], branchIds: [] },
    templateKey: 'WINBACK',
    rewardAttach: { type: 'NONE', config: {} },
    priority: 50,
    holdoutPercent: 10,
    attributionWindowDays: 7,
    smsFallback: false,
  },
  {
    key: 'WINBACK_60',
    name: 'Win-Back Stage 3',
    isEnabled: false,
    category: 'MARKETING',
    trigger: { kind: 'SCHEDULE', lapsedDays: 90 },
    delayMinutes: 0,
    sendWindowHours: 48,
    conditions: { tiers: [], segments: [], branchIds: [] },
    templateKey: 'WINBACK',
    rewardAttach: { type: 'NONE', config: {} },
    priority: 55,
    holdoutPercent: 10,
    attributionWindowDays: 7,
    smsFallback: false,
  },
  {
    key: 'WALLET_BONUS_EXPIRING',
    name: 'Wallet Bonus Expiry Notice',
    isEnabled: false,
    category: 'UTILITY',
    trigger: { kind: 'EVENT', event: 'WALLET_BONUS_EXPIRING' },
    delayMinutes: 0,
    sendWindowHours: 48,
    conditions: { tiers: [], segments: [], branchIds: [] },
    templateKey: 'WALLET_BONUS_EXPIRING',
    rewardAttach: { type: 'NONE', config: {} },
    priority: 75,
    holdoutPercent: 0,
    attributionWindowDays: 7,
    smsFallback: false,
  },
  {
    key: 'WALLET_TOPUP_CONFIRMED',
    name: 'Wallet Top-Up Confirmation',
    isEnabled: false,
    category: 'UTILITY',
    trigger: { kind: 'EVENT', event: 'WALLET_TOPUP_CONFIRMED' },
    delayMinutes: 0,
    sendWindowHours: 24,
    conditions: { tiers: [], segments: [], branchIds: [] },
    templateKey: 'WALLET_TOPUP_CONFIRMED',
    rewardAttach: { type: 'NONE', config: {} },
    priority: 95,
    holdoutPercent: 0,
    attributionWindowDays: 7,
    smsFallback: false,
  },
  {
    key: 'REFERRAL_REWARDED',
    name: 'Referral Reward Credited',
    isEnabled: false,
    category: 'UTILITY',
    trigger: { kind: 'EVENT', event: 'REFERRAL_REWARDED' },
    delayMinutes: 0,
    sendWindowHours: 24,
    conditions: { tiers: [], segments: [], branchIds: [] },
    templateKey: 'REFERRAL_REWARDED',
    rewardAttach: { type: 'NONE', config: {} },
    priority: 70,
    holdoutPercent: 0,
    attributionWindowDays: 7,
    smsFallback: false,
  },
];

function mergeJourneyDoc(def: JourneyDefinition, override?: IJourney | null): JourneyDefinition & { _id?: string; updatedAt?: Date } {
  if (!override) return { ...def };
  return {
    _id: override._id.toString(),
    key: def.key,
    name: override.name || def.name,
    isEnabled: override.isEnabled,
    category: override.category || def.category,
    trigger:
      def.trigger.kind === 'SCHEDULE'
        ? {
            kind: 'SCHEDULE',
            lapsedDays: override.trigger?.lapsedDays ?? def.trigger.lapsedDays,
          }
        : def.trigger,
    delayMinutes: override.delayMinutes ?? def.delayMinutes,
    sendWindowHours: override.sendWindowHours ?? def.sendWindowHours,
    conditions: {
      tiers: override.conditions?.tiers || def.conditions.tiers,
      segments: override.conditions?.segments || def.conditions.segments,
      minBillINR: override.conditions?.minBillINR ?? def.conditions.minBillINR,
      branchIds: (override.conditions?.branchIds || []).map((id) => id.toString()),
    },
    templateKey: override.templateKey || def.templateKey,
    rewardAttach: override.rewardAttach?.type
      ? { type: override.rewardAttach.type, config: override.rewardAttach.config || {} }
      : def.rewardAttach,
    priority: override.priority ?? def.priority,
    holdoutPercent: override.holdoutPercent ?? def.holdoutPercent,
    attributionWindowDays: override.attributionWindowDays ?? def.attributionWindowDays,
    smsFallback: override.smsFallback ?? def.smsFallback,
    disabledReason: override.disabledReason,
    updatedAt: override.updatedAt,
  };
}

export async function ensureJourneyDoc(restaurantId: string, key: string): Promise<IJourney> {
  const def = BUILT_IN_JOURNEYS.find((j) => j.key === key);
  if (!def) {
    throw new Error(`Unknown built-in journey key: ${key}`);
  }
  const existing = await Journey.findOne({ restaurantId, key });
  if (existing) return existing;

  return Journey.findOneAndUpdate(
    { restaurantId, key },
    {
      $setOnInsert: {
        restaurantId,
        key: def.key,
        name: def.name,
        isEnabled: def.isEnabled,
        category: def.category,
        trigger: def.trigger,
        delayMinutes: def.delayMinutes,
        sendWindowHours: def.sendWindowHours,
        conditions: def.conditions,
        templateKey: def.templateKey,
        rewardAttach: def.rewardAttach,
        priority: def.priority,
        holdoutPercent: def.holdoutPercent,
        attributionWindowDays: def.attributionWindowDays,
        smsFallback: def.smsFallback,
      },
    },
    { upsert: true, new: true }
  ) as Promise<IJourney>;
}

export async function listMergedJourneys(restaurantId: string) {
  const overrides = await Journey.find({ restaurantId }).lean<IJourney[]>();
  const map = new Map(overrides.map((o) => [o.key, o]));

  // Aggregate 30d funnel stats per journeyKey
  const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
  const agg = await JourneyEnrollment.aggregate([
    {
      $match: {
        restaurantId: new mongoose.Types.ObjectId(restaurantId),
        createdAt: { $gte: since },
      },
    },
    {
      $group: {
        _id: '$journeyKey',
        enrolled: { $sum: 1 },
        sent: { $sum: { $cond: [{ $eq: ['$status', 'SENT'] }, 1, 0] } },
        holdout: { $sum: { $cond: [{ $eq: ['$status', 'HOLDOUT'] }, 1, 0] } },
        suppressed: { $sum: { $cond: [{ $eq: ['$status', 'SUPPRESSED'] }, 1, 0] } },
        converted: {
          $sum: {
            $cond: [
              {
                $and: [
                  { $ifNull: ['$converted.orderId', false] },
                  { $eq: [{ $ifNull: ['$converted.reversedAt', null] }, null] },
                ],
              },
              1,
              0,
            ],
          },
        },
        revenueINR: {
          $sum: {
            $cond: [
              {
                $and: [
                  { $ifNull: ['$converted.orderId', false] },
                  { $eq: [{ $ifNull: ['$converted.reversedAt', null] }, null] },
                ],
              },
              { $ifNull: ['$converted.amountINR', 0] },
              0,
            ],
          },
        },
      },
    },
  ]);

  const statsMap = new Map(agg.map((a) => [a._id, a]));

  return BUILT_IN_JOURNEYS.map((def) => {
    const merged = mergeJourneyDoc(def, map.get(def.key) as any);
    const stats = statsMap.get(def.key) || {
      enrolled: 0,
      sent: 0,
      holdout: 0,
      suppressed: 0,
      converted: 0,
      revenueINR: 0,
    };
    return { ...merged, stats };
  });
}

export async function updateJourney(
  restaurantId: string,
  key: string,
  patch: Partial<{
    isEnabled: boolean;
    lapsedDays: number;
    delayMinutes: number;
    sendWindowHours: number;
    conditions: {
      tiers?: string[];
      segments?: string[];
      minBillINR?: number | null;
      branchIds?: string[];
    };
    rewardAttach: {
      type: JourneyRewardAttachType;
      config?: Record<string, any>;
    };
    priority: number;
    holdoutPercent: number;
    attributionWindowDays: number;
    smsFallback: boolean;
  }>
) {
  const doc = await ensureJourneyDoc(restaurantId, key);

  if (patch.lapsedDays !== undefined) {
    if (doc.trigger?.kind !== 'SCHEDULE') {
      throw new AppError('lapsedDays is only configurable on win-back scheduled journeys', 400, 'INVALID_JOURNEY_PATCH');
    }
    const nextDays = Math.trunc(Number(patch.lapsedDays));
    if (!Number.isFinite(nextDays) || nextDays < 7 || nextDays > 365) {
      throw new AppError('Win-back lapsedDays must be an integer between 7 and 365', 400, 'INVALID_WINBACK_DAYS');
    }
    const winbackKeys = ['WINBACK_14', 'WINBACK_30', 'WINBACK_60'] as const;
    const overrides = await Journey.find({ restaurantId, key: { $in: [...winbackKeys] } }).lean();
    const overrideMap = new Map(overrides.map((o) => [o.key, o]));
    const defaultByKey: Record<string, number> = { WINBACK_14: 30, WINBACK_30: 60, WINBACK_60: 90 };
    const values = winbackKeys.map((wk) => {
      if (wk === key) return nextDays;
      return overrideMap.get(wk)?.trigger?.lapsedDays ?? defaultByKey[wk];
    });
    if (!(values[0] < values[1] && values[1] < values[2])) {
      throw new AppError(
        `Win-back lapsedDays must be strictly increasing across stages (${values[0]}, ${values[1]}, ${values[2]})`,
        400,
        'INVALID_WINBACK_DAYS'
      );
    }
    doc.trigger = { kind: 'SCHEDULE', lapsedDays: nextDays };
    doc.markModified('trigger');
  }

  if (typeof patch.isEnabled === 'boolean') {
    doc.isEnabled = patch.isEnabled;
    if (patch.isEnabled) doc.disabledReason = undefined;
  }
  if (typeof patch.delayMinutes === 'number' && patch.delayMinutes >= 0) {
    doc.delayMinutes = patch.delayMinutes;
  }
  if (typeof patch.sendWindowHours === 'number' && patch.sendWindowHours >= 1) {
    doc.sendWindowHours = patch.sendWindowHours;
  }
  if (patch.conditions) {
    if (Array.isArray(patch.conditions.tiers)) doc.conditions.tiers = patch.conditions.tiers;
    if (Array.isArray(patch.conditions.segments)) doc.conditions.segments = patch.conditions.segments;
    if (patch.conditions.minBillINR !== undefined) {
      doc.conditions.minBillINR = patch.conditions.minBillINR === null ? undefined : patch.conditions.minBillINR;
    }
    if (Array.isArray(patch.conditions.branchIds)) {
      doc.conditions.branchIds = patch.conditions.branchIds.map(
        (id) => new mongoose.Types.ObjectId(id)
      );
    }
  }
  if (patch.rewardAttach) {
    doc.rewardAttach = {
      type: patch.rewardAttach.type,
      config: patch.rewardAttach.config || {},
    };
  }
  if (typeof patch.priority === 'number') doc.priority = patch.priority;
  if (typeof patch.holdoutPercent === 'number') {
    doc.holdoutPercent = Math.min(50, Math.max(0, patch.holdoutPercent));
  }
  if (typeof patch.attributionWindowDays === 'number') {
    doc.attributionWindowDays = Math.min(90, Math.max(1, patch.attributionWindowDays));
  }
  if (typeof patch.smsFallback === 'boolean') doc.smsFallback = patch.smsFallback;

  await doc.save();
  const def = BUILT_IN_JOURNEYS.find((j) => j.key === key)!;
  return mergeJourneyDoc(def, doc);
}

export async function previewJourney(restaurantId: string, key: string) {
  const def = BUILT_IN_JOURNEYS.find((j) => j.key === key);
  if (!def) throw new Error(`Unknown journey key: ${key}`);

  const doc = await Journey.findOne({ restaurantId, key }).lean<IJourney>();
  const merged = mergeJourneyDoc(def, doc as any);
  const settings = await getOrInitMessagingSettings(restaurantId);
  const templateRes = await resolveSendableTemplate(
    restaurantId,
    merged.templateKey,
    settings.defaultLanguage || 'en'
  );

  // Estimate eligible customer pool matching conditions & consent
  const purpose: ConsentPurpose = merged.category === 'UTILITY' ? 'LOYALTY_UPDATES' : 'MARKETING';
  const query: Record<string, any> = { restaurantId };
  if (merged.conditions.tiers.length > 0) query.tier = { $in: merged.conditions.tiers };
  if (merged.conditions.segments.length > 0) query.segment = { $in: merged.conditions.segments };

  if (merged.trigger.kind === 'SCHEDULE' && merged.trigger.lapsedDays) {
    const startCutoff = new Date(Date.now() - merged.trigger.lapsedDays * 24 * 60 * 60 * 1000);
    const endCutoff = new Date(startCutoff.getTime() - 24 * 60 * 60 * 1000);
    query.lastVisitDate = { $lte: startCutoff, $gte: endCutoff };
  }

  const candidates = decryptCustomerList(
    await Customer.find(query)
      .select(withEncryptedPhoneSelect('_id phone phoneHash smsOptIn whatsappOptIn consentState tier segment'))
      .limit(500)
      .lean<ICustomer[]>()
  );

  let eligibleCount = 0;
  for (const c of candidates) {
    const res = await checkCustomerCanSend({
      restaurantId,
      customer: c,
      channel: 'WHATSAPP',
      purpose,
      settings,
    });
    if (res.allowed) eligibleCount++;
  }

  const checklist = [
    {
      key: 'killSwitch',
      label: 'Server JOURNEYS_ENABLED kill switch is enabled',
      ok: isJourneysKillSwitchEnabled(),
    },
    {
      key: 'messagingEnabled',
      label: 'Restaurant messaging is enabled and not paused',
      ok: Boolean(settings.messagingEnabled && !settings.messagingPaused),
    },
    {
      key: 'journeyEnabled',
      label: 'Journey is toggled on',
      ok: Boolean(merged.isEnabled),
    },
    {
      key: 'approvedTemplate',
      label: `Template ${merged.templateKey} has an APPROVED language`,
      ok: Boolean(templateRes),
    },
  ];

  return {
    journey: merged,
    estimatedEligiblePool: eligibleCount,
    scannedCandidates: candidates.length,
    readiness: checklist,
    readyToSend: checklist.every((c) => c.ok),
  };
}

/**
 * Matches an incoming loyalty domain event against enabled built-in journeys
 * for the restaurant and enqueues idempotent JourneyEnrollment records.
 */
export async function dispatchLoyaltyEventToJourneys(event: LoyaltyDomainEvent): Promise<{
  enrolledCount: number;
  enrollmentIds: string[];
}> {
  if (!isJourneysKillSwitchEnabled()) {
    return { enrolledCount: 0, enrollmentIds: [] };
  }

  const restaurantId = (event as any).restaurantId as string;
  if (!restaurantId) return { enrolledCount: 0, enrollmentIds: [] };

  const settings = await getOrInitMessagingSettings(restaurantId);
  if (!settings.messagingEnabled || settings.messagingPaused) {
    return { enrolledCount: 0, enrollmentIds: [] };
  }

  // Determine target customerId for this event
  let customerId: string | undefined = (event as any).customerId;
  if (event.type === 'REFERRAL_REWARDED') {
    customerId = event.referrerId;
  }
  if (!customerId) return { enrolledCount: 0, enrollmentIds: [] };

  // Find candidate built-in journeys for this event type
  const matchingDefs = BUILT_IN_JOURNEYS.filter(
    (d) => d.trigger.kind === 'EVENT' && d.trigger.event === event.type
  );
  if (matchingDefs.length === 0) return { enrolledCount: 0, enrollmentIds: [] };

  // Filter BIRTHDAY milestone specifically
  let isBirthdayMilestone = false;
  if (event.type === 'MILESTONE_GRANTED') {
    isBirthdayMilestone = event.occurrenceKey.startsWith('birthday:');
    if (!isBirthdayMilestone && event.milestoneId) {
      const m = await LoyaltyMilestone.findOne({
        _id: event.milestoneId,
        restaurantId,
      })
        .select('trigger.type')
        .lean();
      if ((m as any)?.trigger?.type === 'BIRTHDAY') {
        isBirthdayMilestone = true;
      }
    }
  }

  const overrides = await Journey.find({
    restaurantId,
    key: { $in: matchingDefs.map((d) => d.key) },
    isEnabled: true,
  });
  const overrideMap = new Map(overrides.map((o) => [o.key, o]));

  const enrollmentIds: string[] = [];
  const now = new Date();

  for (const def of matchingDefs) {
    if (def.key === 'BIRTHDAY' && !isBirthdayMilestone) continue;
    const jDoc = overrideMap.get(def.key);
    if (!jDoc || !jDoc.isEnabled) continue;

    const occurrenceKey = buildOccurrenceKey(def.key, {
      ...(event as any),
      at: now,
    });

    const delayMs = (jDoc.delayMinutes ?? def.delayMinutes) * 60_000;
    const scheduledFor = new Date(now.getTime() + delayMs);

    try {
      const enrollment = await JourneyEnrollment.create({
        restaurantId,
        journeyId: jDoc._id,
        journeyKey: def.key,
        customerId,
        occurrenceKey,
        triggerEventId: `${event.type}:${now.getTime()}`,
        triggerPayload: event as Record<string, any>,
        status: 'SCHEDULED',
        scheduledFor,
      });

      const idStr = enrollment._id.toString();
      enrollmentIds.push(idStr);
      await enqueueJourneySendJob(idStr, delayMs);
    } catch (err: any) {
      if (err?.code === 11000) {
        // Already enrolled for this occurrence — idempotent no-op
        continue;
      }
      console.error('[Messaging] Failed to enroll journey', def.key, err?.message);
    }
  }

  return { enrolledCount: enrollmentIds.length, enrollmentIds };
}

function buildUnsubscribeLink(
  settings: IMessagingSettings,
  restaurantId: string,
  customerId: string,
  purposes: ConsentPurpose[]
): { url: string; token: string } {
  const token = signUnsubscribeToken({ restaurantId, customerId, purposes });
  const base =
    settings.unsubscribeBaseUrl ||
    process.env.CUSTOMER_WEB_URL ||
    process.env.FRONTEND_URL ||
    'https://order.bhojantech.in';
  const normalizedBase = base.replace(/\/+$/, '');
  return {
    token,
    url: `${normalizedBase}/unsubscribe?token=${encodeURIComponent(token)}`,
  };
}

async function attachJourneyReward(params: {
  enrollment: IJourneyEnrollment;
  journey: JourneyDefinition;
  customer: ICustomer;
  now: Date;
}): Promise<IJourneyEnrollment['rewardRef']> {
  const { enrollment, journey, customer, now } = params;
  if (enrollment.rewardRef?.type && enrollment.rewardRef.type !== 'NONE') {
    return enrollment.rewardRef;
  }

  let rType = journey.rewardAttach?.type || 'NONE';
  let cfg = journey.rewardAttach?.config || {};
  const restaurantId = enrollment.restaurantId.toString();
  const customerId = customer._id.toString();
  const enrollmentId = enrollment._id.toString();

  if (rType === 'BY_SEGMENT') {
    const { CustomerMetrics } = await import('../../models/CustomerMetrics');
    const metrics = await CustomerMetrics.findOne({ restaurantId, customerId: customer._id })
      .select('rfm.segment')
      .lean();
    const segName = metrics?.rfm?.segment || customer.segment || 'default';
    const segMap = (cfg.segmentMap || {}) as Record<string, { type?: string; config?: Record<string, any> }>;
    const matched = segMap[segName] || segMap.default || cfg.default;
    if (!matched || !matched.type || matched.type === 'NONE') {
      return { type: 'NONE' };
    }
    rType = matched.type as JourneyRewardAttachType;
    cfg = matched.config || {};
  }

  if (rType === 'NONE') {
    return { type: 'NONE' };
  }

  if (rType === 'COUPON_UNIQUE') {
    const couponId = cfg.couponId;
    if (!couponId) return { type: 'NONE' };

    // Idempotent check first
    const alreadyAssigned = await CouponCode.findOne({
      restaurantId,
      couponId,
      assignedCustomerId: customerId,
      status: 'AVAILABLE',
    });
    const codeDoc =
      alreadyAssigned ||
      (await CouponCode.findOneAndUpdate(
        { restaurantId, couponId, status: 'AVAILABLE', assignedCustomerId: null },
        { $set: { assignedCustomerId: customer._id } },
        { new: true }
      ));

    if (!codeDoc) return { type: 'NONE' };
    const rewardRef: IJourneyEnrollment['rewardRef'] = {
      type: 'COUPON_UNIQUE',
      couponId: new mongoose.Types.ObjectId(couponId),
      couponCodeId: codeDoc._id as mongoose.Types.ObjectId,
      couponCode: codeDoc.code,
    };
    await JourneyEnrollment.updateOne({ _id: enrollment._id }, { $set: { rewardRef } });
    return rewardRef;
  }

  if (rType === 'VOUCHER') {
    const idempotencyKey = `journeyvoucher:${enrollmentId}`;
    const existing = await RewardVoucher.findOne({ restaurantId, idempotencyKey });
    if (existing) {
      const rewardRef: IJourneyEnrollment['rewardRef'] = {
        type: 'VOUCHER',
        voucherId: existing._id as mongoose.Types.ObjectId,
        voucherCode: existing.code,
      };
      await JourneyEnrollment.updateOne({ _id: enrollment._id }, { $set: { rewardRef } });
      return rewardRef;
    }

    const code = await generateUniqueVoucherCode(restaurantId);
    const validityDays = Number(cfg.voucherValidityDays || 14);
    const expiresAt = new Date(now.getTime() + validityDays * 24 * 60 * 60 * 1000);
    const fallbackName = String(cfg.name || `${journey.name} Gift`);
    const templateSnapshot = await resolveTemplateSnapshot(
      restaurantId,
      {
        name: fallbackName,
        kind: cfg.kind === 'PERCENT' || cfg.kind === 'FREE_ITEM' ? cfg.kind : 'FLAT',
        value: Number(cfg.value ?? 50),
        maxDiscountINR: cfg.maxDiscountINR ? Number(cfg.maxDiscountINR) : undefined,
        freeItem: cfg.freeItem,
        applicability: cfg.applicability || { categoryIds: [], menuItemIds: [] },
        conditions: cfg.conditions || {},
      } as any,
      fallbackName
    );

    const voucher = await RewardVoucher.create({
      restaurantId,
      customerId,
      source: 'JOURNEY',
      code,
      status: 'ISSUED',
      templateSnapshot,
      costPoints: 0,
      issuedAt: now,
      expiresAt,
      idempotencyKey,
    });

    await publishLoyaltyEvent({
      type: 'VOUCHER_ISSUED',
      restaurantId,
      customerId,
      voucherId: voucher._id.toString(),
      code: voucher.code,
      source: 'JOURNEY',
      expiresAt: expiresAt.toISOString(),
    });

    const rewardRef: IJourneyEnrollment['rewardRef'] = {
      type: 'VOUCHER',
      voucherId: voucher._id as mongoose.Types.ObjectId,
      voucherCode: voucher.code,
    };
    await JourneyEnrollment.updateOne({ _id: enrollment._id }, { $set: { rewardRef } });
    return rewardRef;
  }

  if (rType === 'BONUS_POINTS') {
    const points = Math.max(1, Math.floor(Number(cfg.points || 0)));
    if (!points) return { type: 'NONE' };
    const idempotencyKey = `journeybonus:${enrollmentId}`;
    await adjust({
      restaurantId,
      customerId,
      points,
      reason: `Journey bonus: ${journey.name}`,
      actorUserId: customerId,
      idempotencyKey,
    });
    const rewardRef: IJourneyEnrollment['rewardRef'] = {
      type: 'BONUS_POINTS',
      points,
    };
    await JourneyEnrollment.updateOne({ _id: enrollment._id }, { $set: { rewardRef } });
    return rewardRef;
  }

  return { type: 'NONE' };
}

function matchesConditions(
  journey: JourneyDefinition,
  customer: ICustomer,
  payload: Record<string, any> = {}
): boolean {
  if (journey.conditions.tiers.length > 0 && !journey.conditions.tiers.includes(customer.tier)) {
    return false;
  }
  if (journey.conditions.segments.length > 0 && !journey.conditions.segments.includes(customer.segment)) {
    return false;
  }
  if (
    journey.conditions.minBillINR != null &&
    Number(payload.amountINR || payload.billAmountINR || 0) < journey.conditions.minBillINR
  ) {
    return false;
  }
  if (journey.conditions.branchIds.length > 0 && payload.branchId) {
    if (!journey.conditions.branchIds.includes(String(payload.branchId))) {
      return false;
    }
  }
  return true;
}

async function getDailyCountAndMonthlySpend(restaurantId: string, now: Date) {
  const { start, end } = getISTDayRange(getISTDateISO(now));
  const istStr = getISTDateISO(now);
  const monthPrefix = istStr.slice(0, 7); // YYYY-MM
  const monthStart = new Date(`${monthPrefix}-01T00:00:00+05:30`);

  const [dailyCount, monthlyAgg] = await Promise.all([
    MessageLog.countDocuments({
      restaurantId,
      source: { $in: ['JOURNEY', 'CAMPAIGN'] },
      status: { $in: ['QUEUED', 'SENT', 'DELIVERED', 'READ'] },
      createdAt: { $gte: start, $lte: end },
    }),
    MessageLog.aggregate([
      {
        $match: {
          restaurantId: new mongoose.Types.ObjectId(restaurantId),
          status: { $in: ['QUEUED', 'SENT', 'DELIVERED', 'READ'] },
          createdAt: { $gte: monthStart },
        },
      },
      { $group: { _id: null, totalCost: { $sum: '$estimatedCostINR' } } },
    ]),
  ]);

  return {
    dailyCount,
    monthlySpendINR: monthlyAgg[0]?.totalCost || 0,
  };
}

export async function checkAndHandleFailureSpike(
  restaurantId: string,
  journeyKey?: string,
  journeyId?: string
): Promise<boolean> {
  const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000);
  const query: Record<string, any> = {
    restaurantId,
    createdAt: { $gte: oneHourAgo },
  };
  if (journeyKey) query.journeyKey = journeyKey;

  const recent = await MessageLog.find(query)
    .sort({ createdAt: -1 })
    .limit(20)
    .select('status')
    .lean();

  if (recent.length < 10) return false;
  const failed = recent.filter((r) => r.status === 'FAILED').length;
  if (failed / recent.length <= 0.5) return false;

  if (journeyKey) {
    await Journey.updateOne(
      { restaurantId, key: journeyKey },
      {
        $set: {
          isEnabled: false,
          disabledReason: `Auto-disabled after ${failed}/${recent.length} delivery failures in 1 hour`,
        },
      }
    );
  }

  const existingOpen = await LoyaltyIncident.findOne({
    restaurantId,
    kind: 'MESSAGING_FAILURE_SPIKE',
    status: 'OPEN',
    ...(journeyId ? { journeyId } : {}),
  });
  if (!existingOpen) {
    await LoyaltyIncident.create({
      restaurantId,
      kind: 'MESSAGING_FAILURE_SPIKE',
      ...(journeyId ? { journeyId } : {}),
      shortfallPoints: 0,
      shortfallINR: 0,
      status: 'OPEN',
      notes: `Messaging failure spike detected${journeyKey ? ` on journey ${journeyKey}` : ''}: ${failed}/${recent.length} failed in the last hour.`,
    });
  }

  return true;
}

export async function handlePermanentBounceTracking(
  restaurantId: string,
  phone: string,
  channel: ConsentChannel
) {
  const phoneHash = computePhoneHash(phone);
  if (!phoneHash) return;

  const recentLogs = await MessageLog.find({
    restaurantId,
    phoneHash,
    channel,
    status: { $in: ['FAILED', 'SENT', 'DELIVERED', 'READ'] },
  })
    .sort({ createdAt: -1 })
    .limit(2)
    .select('status errorCode')
    .lean();

  if (recentLogs.length >= 2) {
    const bothPermanentBounce = recentLogs.every((l) => {
      if (l.status !== 'FAILED') return false;
      const mapped = mapMessagingError(l.errorCode, '');
      return mapped.shouldTripBounceSuppression;
    });

    if (bothPermanentBounce) {
      await suppressPhone({
        restaurantId,
        phoneHash,
        channel,
        reason: 'BOUNCED',
        note: 'Suppressed after 2 consecutive permanent bounce failures',
      });
    }
  }
}

export async function processJourneySend(
  enrollmentId: string,
  opts?: { attemptNumber?: number; maxAttempts?: number; now?: Date }
): Promise<{
  status: string;
  reasonCode?: string;
  rescheduledDelayMs?: number;
  messageLogId?: string;
}> {
  const now = opts?.now || new Date();
  const attemptNumber = opts?.attemptNumber ?? 1;
  const maxAttempts = opts?.maxAttempts ?? 3;

  const enrollment = await JourneyEnrollment.findById(enrollmentId);
  if (!enrollment) return { status: 'NOT_FOUND' };
  if (enrollment.status !== 'SCHEDULED') {
    return { status: enrollment.status, reasonCode: enrollment.reasonCode };
  }

  const restaurantId = enrollment.restaurantId.toString();
  const def = BUILT_IN_JOURNEYS.find((j) => j.key === enrollment.journeyKey);
  if (!def) {
    await JourneyEnrollment.updateOne(
      { _id: enrollment._id },
      { $set: { status: 'SKIPPED', reasonCode: 'UNKNOWN_JOURNEY' } }
    );
    return { status: 'SKIPPED', reasonCode: 'UNKNOWN_JOURNEY' };
  }

  const jOverride = await Journey.findOne({ _id: enrollment.journeyId, restaurantId });
  const journey = mergeJourneyDoc(def, jOverride);

  // 1. Kill switch
  if (!isJourneysKillSwitchEnabled()) {
    await JourneyEnrollment.updateOne(
      { _id: enrollment._id },
      { $set: { status: 'SKIPPED', reasonCode: 'KILL_SWITCH_OFF' } }
    );
    return { status: 'SKIPPED', reasonCode: 'KILL_SWITCH_OFF' };
  }

  // 2. Settings + journey enabled checks
  const settings = await getOrInitMessagingSettings(restaurantId);
  if (!settings.messagingEnabled || settings.messagingPaused || !journey.isEnabled) {
    const code = !settings.messagingEnabled
      ? 'MESSAGING_DISABLED'
      : settings.messagingPaused
        ? 'MESSAGING_PAUSED'
        : 'JOURNEY_DISABLED';
    await JourneyEnrollment.updateOne(
      { _id: enrollment._id },
      { $set: { status: 'SKIPPED', reasonCode: code } }
    );
    return { status: 'SKIPPED', reasonCode: code };
  }

  // 3. Send window
  if (!isWithinSendWindow(enrollment.createdAt, journey.sendWindowHours, now)) {
    await JourneyEnrollment.updateOne(
      { _id: enrollment._id },
      { $set: { status: 'SKIPPED', reasonCode: 'EXPIRED_SEND_WINDOW' } }
    );
    return { status: 'SKIPPED', reasonCode: 'EXPIRED_SEND_WINDOW' };
  }

  // 4. Customer + Conditions
  const customer = decryptCustomerRecord(
    await Customer.findOne({
      _id: enrollment.customerId,
      restaurantId,
    })
  );
  if (!customer || !customer.phone) {
    await JourneyEnrollment.updateOne(
      { _id: enrollment._id },
      { $set: { status: 'SKIPPED', reasonCode: 'CUSTOMER_OR_PHONE_MISSING' } }
    );
    return { status: 'SKIPPED', reasonCode: 'CUSTOMER_OR_PHONE_MISSING' };
  }

  if (!matchesConditions(journey, customer, enrollment.triggerPayload || {})) {
    await JourneyEnrollment.updateOne(
      { _id: enrollment._id },
      { $set: { status: 'SKIPPED', reasonCode: 'CONDITIONS_NOT_MET' } }
    );
    return { status: 'SKIPPED', reasonCode: 'CONDITIONS_NOT_MET' };
  }

  // 4b. Context freshness guards (prevent stale delayed messages)
  const tPayload = enrollment.triggerPayload || {};
  if (journey.key === 'POINTS_EXPIRING' && (customer.loyaltyPoints || 0) <= 0) {
    await JourneyEnrollment.updateOne(
      { _id: enrollment._id },
      { $set: { status: 'SKIPPED', reasonCode: 'POINTS_ALREADY_REDEEMED' } }
    );
    return { status: 'SKIPPED', reasonCode: 'POINTS_ALREADY_REDEEMED' };
  }
  if (journey.key === 'WALLET_BONUS_EXPIRING' && tPayload.lotId) {
    const activeLot = await WalletBonusLot.findOne({
      _id: tPayload.lotId,
      restaurantId,
      status: 'ACTIVE',
      remainingPaise: { $gt: 0 },
    })
      .select('_id')
      .lean();
    if (!activeLot) {
      await JourneyEnrollment.updateOne(
        { _id: enrollment._id },
        { $set: { status: 'SKIPPED', reasonCode: 'BONUS_LOT_CONSUMED' } }
      );
      return { status: 'SKIPPED', reasonCode: 'BONUS_LOT_CONSUMED' };
    }
  }
  if (journey.key === 'VOUCHER_EXPIRING' && tPayload.voucherId) {
    const activeVoucher = await RewardVoucher.findOne({
      _id: tPayload.voucherId,
      restaurantId,
      status: 'ISSUED',
    })
      .select('_id')
      .lean();
    if (!activeVoucher) {
      await JourneyEnrollment.updateOne(
        { _id: enrollment._id },
        { $set: { status: 'SKIPPED', reasonCode: 'VOUCHER_NO_LONGER_ACTIVE' } }
      );
      return { status: 'SKIPPED', reasonCode: 'VOUCHER_NO_LONGER_ACTIVE' };
    }
  }
  if (journey.key.startsWith('WINBACK_')) {
    const baselineVisitMs = tPayload.lastVisitAt
      ? new Date(tPayload.lastVisitAt).getTime()
      : enrollment.createdAt.getTime();
    const hasVisitSince =
      customer.lastVisitDate && new Date(customer.lastVisitDate).getTime() > baselineVisitMs;
    const recentOrder = await Order.exists({
      restaurantId,
      createdAt: { $gt: enrollment.createdAt },
      customerPhone: customer.phone,
      status: { $ne: 'CANCELLED' },
    });
    if (hasVisitSince || recentOrder) {
      await JourneyEnrollment.updateOne(
        { _id: enrollment._id },
        { $set: { status: 'SKIPPED', reasonCode: 'CUSTOMER_ORDERED_SINCE' } }
      );
      return { status: 'SKIPPED', reasonCode: 'CUSTOMER_ORDERED_SINCE' };
    }
  }
  if (journey.key === 'TIER_UPGRADED' && tPayload.to && customer.tier !== tPayload.to) {
    await JourneyEnrollment.updateOne(
      { _id: enrollment._id },
      { $set: { status: 'SKIPPED', reasonCode: 'TIER_CHANGED' } }
    );
    return { status: 'SKIPPED', reasonCode: 'TIER_CHANGED' };
  }

  // 5. Consent & Suppression check
  const purpose: ConsentPurpose = journey.category === 'UTILITY' ? 'LOYALTY_UPDATES' : 'MARKETING';
  const consentRes = await checkCustomerCanSend({
    restaurantId,
    customer,
    channel: 'WHATSAPP',
    purpose,
    settings,
  });
  if (!consentRes.allowed) {
    await JourneyEnrollment.updateOne(
      { _id: enrollment._id },
      { $set: { status: 'SUPPRESSED', reasonCode: consentRes.reasonCode } }
    );
    return { status: 'SUPPRESSED', reasonCode: consentRes.reasonCode };
  }

  // 6. Marketing Holdout
  if (journey.category === 'MARKETING') {
    const holdoutPct = journey.holdoutPercent ?? settings.defaultHoldoutPercent ?? 10;
    if (isInHoldout(customer._id.toString(), journey.key, holdoutPct)) {
      await JourneyEnrollment.updateOne(
        { _id: enrollment._id },
        { $set: { status: 'HOLDOUT', reasonCode: 'HOLDOUT_GROUP' } }
      );
      return { status: 'HOLDOUT', reasonCode: 'HOLDOUT_GROUP' };
    }
  }

  // 7. Quiet Hours (IST) -> reschedule if within sendWindow, else SKIP
  if (isInQuietHoursIST(now, settings.quietHours)) {
    const nextEnd = nextQuietHoursEndUTC(now, settings.quietHours);
    if (!isWithinSendWindow(enrollment.createdAt, journey.sendWindowHours, nextEnd)) {
      await JourneyEnrollment.updateOne(
        { _id: enrollment._id },
        { $set: { status: 'SKIPPED', reasonCode: 'QUIET_HOURS_EXPIRED' } }
      );
      return { status: 'SKIPPED', reasonCode: 'QUIET_HOURS_EXPIRED' };
    }
    const delayMs = Math.max(60_000, nextEnd.getTime() - now.getTime());
    await JourneyEnrollment.updateOne(
      { _id: enrollment._id },
      { $set: { scheduledFor: nextEnd, reasonCode: 'QUIET_HOURS_RESCHEDULED' } }
    );
    return { status: 'RESCHEDULED', reasonCode: 'QUIET_HOURS_RESCHEDULED', rescheduledDelayMs: delayMs };
  }

  // 8. Frequency Cap
  const sevenDaysAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
  const recentCustomerLogs = await MessageLog.find({
    restaurantId,
    customerId: customer._id,
    source: { $in: ['JOURNEY', 'CAMPAIGN'] },
    status: { $in: ['QUEUED', 'SENT', 'DELIVERED', 'READ'] },
    createdAt: { $gte: sevenDaysAgo },
  })
    .sort({ createdAt: -1 })
    .select('category createdAt')
    .lean();

  const freqRes = checkFrequencyCap({
    category: journey.category,
    recentSends: recentCustomerLogs.map((l) => ({
      category: l.category,
      at: l.createdAt,
    })),
    frequencyCap: settings.frequencyCap,
    now,
  });
  if (!freqRes.allowed) {
    await JourneyEnrollment.updateOne(
      { _id: enrollment._id },
      { $set: { status: 'SKIPPED', reasonCode: freqRes.reasonCode } }
    );
    return { status: 'SKIPPED', reasonCode: freqRes.reasonCode };
  }

  // 9. Priority arbitration if competing SCHEDULED enrollments are ready now for this customer
  const competing = await JourneyEnrollment.find({
    restaurantId,
    customerId: customer._id,
    status: 'SCHEDULED',
    scheduledFor: { $lte: now },
  }).populate('journeyId', 'priority');

  if (competing.length > 1) {
    const sorted = arbitratePriority(
      competing.map((c) => ({
        id: c._id.toString(),
        priority: (c.journeyId as any)?.priority ?? 50,
      }))
    );
    if (sorted[0].id !== enrollment._id.toString()) {
      await JourneyEnrollment.updateOne(
        { _id: enrollment._id },
        { $set: { status: 'SKIPPED', reasonCode: 'PRIORITY_ARBITRATED' } }
      );
      return { status: 'SKIPPED', reasonCode: 'PRIORITY_ARBITRATED' };
    }
  }

  // 10. Daily Send Cap & Monthly Budget
  const { dailyCount, monthlySpendINR } = await getDailyCountAndMonthlySpend(restaurantId, now);
  if (dailyCount >= (settings.dailySendCapPerRestaurant ?? 500)) {
    await JourneyEnrollment.updateOne(
      { _id: enrollment._id },
      { $set: { status: 'SKIPPED', reasonCode: 'DAILY_CAP_REACHED' } }
    );
    return { status: 'SKIPPED', reasonCode: 'DAILY_CAP_REACHED' };
  }

  const unitCost =
    journey.category === 'MARKETING'
      ? Number(settings.costRatesINR?.MARKETING || 0)
      : Number(settings.costRatesINR?.UTILITY || 0);

  if (
    settings.monthlyBudgetINR != null &&
    monthlySpendINR + unitCost > settings.monthlyBudgetINR
  ) {
    if (settings.autoPauseOnBudget) {
      await MessagingSettings.updateOne(
        { restaurantId },
        { $set: { messagingPaused: true } }
      );
      const openBudgetInc = await LoyaltyIncident.findOne({
        restaurantId,
        kind: 'MESSAGING_BUDGET_AUTO_PAUSE',
        status: 'OPEN',
      });
      if (!openBudgetInc) {
        await LoyaltyIncident.create({
          restaurantId,
          kind: 'MESSAGING_BUDGET_AUTO_PAUSE',
          shortfallPoints: 0,
          shortfallINR: Number((monthlySpendINR + unitCost - settings.monthlyBudgetINR).toFixed(2)),
          status: 'OPEN',
          notes: `Monthly messaging budget limit (₹${settings.monthlyBudgetINR}) reached; messaging auto-paused.`,
        });
      }
    }
    await JourneyEnrollment.updateOne(
      { _id: enrollment._id },
      { $set: { status: 'SKIPPED', reasonCode: 'BUDGET_EXCEEDED' } }
    );
    return { status: 'SKIPPED', reasonCode: 'BUDGET_EXCEEDED' };
  }

  // 11. Template resolution
  const customerLang = resolveCustomerLanguage(customer.preferredLanguage, settings.defaultLanguage);
  const resolvedTpl = await resolveSendableTemplate(restaurantId, journey.templateKey, customerLang);
  if (!resolvedTpl) {
    await JourneyEnrollment.updateOne(
      { _id: enrollment._id },
      { $set: { status: 'SKIPPED', reasonCode: 'TEMPLATE_NOT_APPROVED' } }
    );
    return { status: 'SKIPPED', reasonCode: 'TEMPLATE_NOT_APPROVED' };
  }

  // 12. Idempotent reward attachment
  const rewardRef = await attachJourneyReward({ enrollment, journey, customer, now });

  // 13. Build template context & render variables
  const [restaurant, lsProgram] = await Promise.all([
    Restaurant.findById(restaurantId).select('name').lean(),
    LoyaltySettings.findOne({ restaurantId }).select('programName').lean(),
  ]);
  const restaurantName = restaurant?.name || 'Restaurant';
  const programName = normalizeProgramName(lsProgram?.programName);
  const unsub = buildUnsubscribeLink(settings, restaurantId, customer._id.toString(), [
    'MARKETING',
    'LOYALTY_UPDATES',
  ]);

  const payload = enrollment.triggerPayload || {};
  const expiryRaw = payload.soonestExpiry || payload.expiresAt;
  const expiryDateStr = expiryRaw ? getISTDateISO(new Date(expiryRaw)) : getISTDateISO(now);
  const firstName = sanitizeTemplateVar(customer.name?.split(' ')[0] || 'Guest') || 'Guest';

  const varContext: Record<string, unknown> = {
    firstName,
    restaurantName,
    programName,
    points: payload.points ?? rewardRef?.points ?? customer.loyaltyPoints ?? 0,
    newBalance: payload.newBalance ?? customer.loyaltyPoints ?? 0,
    expiryDate: expiryDateStr,
    rewardName:
      rewardRef?.couponCode ||
      rewardRef?.voucherCode ||
      payload.programName ||
      journey.name ||
      'Special Reward',
    voucherCode: rewardRef?.voucherCode || rewardRef?.couponCode || payload.code || 'REWARD',
    couponCode: rewardRef?.couponCode || rewardRef?.voucherCode || payload.code || 'OFFER',
    code: rewardRef?.voucherCode || rewardRef?.couponCode || payload.code || 'REWARD',
    voucherName: payload.voucherName || rewardRef?.voucherCode || journey.name || 'Special Reward',
    offerText: payload.offerText || journey.name || 'Special Offer',
    tier: payload.to || customer.tier || 'MEMBER',
    amount: payload.amountPaise ? Math.round(payload.amountPaise / 100) : payload.amountINR ?? 0,
    link: unsub.url,
  };

  let bodyParams: string[];
  try {
    bodyParams = renderTemplateVariables(resolvedTpl.langEntry.variables, varContext);
  } catch (err: any) {
    await JourneyEnrollment.updateOne(
      { _id: enrollment._id },
      { $set: { status: 'FAILED', reasonCode: 'TEMPLATE_VAR_RENDER_ERROR' } }
    );
    return { status: 'FAILED', reasonCode: 'TEMPLATE_VAR_RENDER_ERROR' };
  }

  const hasUrlButton = (resolvedTpl.langEntry.buttons || []).some((b) => b.type === 'URL');
  const correlationId = `jrn_${enrollment._id.toString()}_${crypto.randomBytes(3).toString('hex')}`;
  const phoneHash = customer.phoneHash || computePhoneHash(customer.phone);

  const msgLog = await MessageLog.create({
    restaurantId,
    customerId: customer._id,
    phoneMasked: maskPhoneNumber(customer.phone),
    phoneHash,
    source: 'JOURNEY',
    refId: correlationId,
    enrollmentId: enrollment._id,
    journeyKey: journey.key,
    templateKey: journey.templateKey,
    metaTemplateName: resolvedTpl.langEntry.metaTemplateName,
    language: resolvedTpl.langEntry.lang,
    category: resolvedTpl.template.category,
    channel: 'WHATSAPP',
    status: 'QUEUED',
    estimatedCostINR: unitCost,
    queuedAt: now,
  });

  const sender = getWhatsAppSender();
  const sendRes = await sender.sendTemplate({
    restaurantId,
    branchId: payload.branchId,
    phone: customer.phone,
    templateName: resolvedTpl.langEntry.metaTemplateName,
    languageCode: resolvedTpl.langEntry.lang,
    bodyParams,
    ...(hasUrlButton ? { buttonUrlParam: encodeURIComponent(unsub.token) } : {}),
    correlationId,
  });

  if (sendRes.success) {
    await Promise.all([
      MessageLog.updateOne(
        { _id: msgLog._id },
        {
          $set: {
            status: 'SENT',
            sentAt: now,
            ...(sendRes.metaMessageId ? { metaMessageId: sendRes.metaMessageId } : {}),
          },
        }
      ),
      JourneyEnrollment.updateOne(
        { _id: enrollment._id },
        {
          $set: {
            status: 'SENT',
            sentAt: now,
            messageLogId: msgLog._id,
            reasonCode: 'SENT',
          },
        }
      ),
    ]);
    return { status: 'SENT', messageLogId: msgLog._id.toString() };
  }

  const mapped = mapMessagingError(sendRes.errorCode, sendRes.errorMessage);
  await MessageLog.updateOne(
    { _id: msgLog._id },
    {
      $set: {
        status: 'FAILED',
        errorCode: mapped.normalizedCode,
        errorMessage: mapped.userFriendlyReason,
        failedAt: now,
      },
    }
  );

  if (mapped.shouldTripBounceSuppression) {
    await handlePermanentBounceTracking(restaurantId, customer.phone, 'WHATSAPP');
  }

  const isFinalFailure = mapped.category === 'PERMANENT' || attemptNumber >= maxAttempts;

  if (!isFinalFailure) {
    // Allow BullMQ retry on transient upstream error
    throw new Error(`Transient WhatsApp send error (${mapped.normalizedCode}): ${sendRes.errorMessage || 'retry'}`);
  }

  // Optional SMS fallback only on permanent failure & explicit SMS consent
  if (journey.smsFallback) {
    const smsConsent = await checkCustomerCanSend({
      restaurantId,
      customer,
      channel: 'SMS',
      purpose,
      settings,
    });
    if (smsConsent.allowed) {
      const smsMsg = sanitizeTemplateVar(
        `${restaurantName}: ${resolvedTpl.langEntry.bodyPreview.replace(/\{\{\d+\}\}/g, (m) => {
          const idx = Number(m.replace(/\D/g, '')) - 1;
          return bodyParams[idx] ?? '';
        })}`,
        320
      );
      const smsLog = await MessageLog.create({
        restaurantId,
        customerId: customer._id,
        phoneMasked: maskPhoneNumber(customer.phone),
        phoneHash,
        source: 'JOURNEY',
        refId: `${correlationId}_sms`,
        enrollmentId: enrollment._id,
        journeyKey: journey.key,
        templateKey: journey.templateKey,
        language: resolvedTpl.langEntry.lang,
        category: resolvedTpl.template.category,
        channel: 'SMS',
        status: 'QUEUED',
        estimatedCostINR: 0,
        queuedAt: now,
      });
      const ls = await LoyaltySettings.findOne({ restaurantId }).select('msg91AuthKey msg91SenderId').lean();
      const smsRes = ls?.msg91AuthKey
        ? await sendBulkSMS([customer.phone], smsMsg, {
            authKey: ls.msg91AuthKey,
            senderId: ls.msg91SenderId,
            language: resolvedTpl.langEntry.lang.toUpperCase() as 'EN' | 'HI',
          })
        : { sent: 0, failed: 1, error: 'MSG91_NOT_CONFIGURED' };
      if (smsRes.sent > 0) {
        await Promise.all([
          MessageLog.updateOne({ _id: smsLog._id }, { $set: { status: 'SENT', sentAt: now } }),
          JourneyEnrollment.updateOne(
            { _id: enrollment._id },
            { $set: { status: 'SENT', sentAt: now, messageLogId: smsLog._id, reasonCode: 'SENT_SMS_FALLBACK' } }
          ),
        ]);
        return { status: 'SENT', reasonCode: 'SENT_SMS_FALLBACK', messageLogId: smsLog._id.toString() };
      } else {
        await MessageLog.updateOne(
          { _id: smsLog._id },
          { $set: { status: 'FAILED', errorCode: 'SMS_FAILED', errorMessage: 'SMS fallback failed', failedAt: now } }
        );
      }
    }
  }

  await JourneyEnrollment.updateOne(
    { _id: enrollment._id },
    {
      $set: {
        status: 'FAILED',
        reasonCode: mapped.normalizedCode,
        messageLogId: msgLog._id,
      },
    }
  );
  await checkAndHandleFailureSpike(restaurantId, journey.key, journeyOverrideId(jOverride));
  return { status: 'FAILED', reasonCode: mapped.normalizedCode, messageLogId: msgLog._id.toString() };
}

function journeyOverrideId(doc: IJourney | null): string | undefined {
  return doc?._id?.toString();
}

/**
 * Daily scheduled win-back job (10:30 IST). Finds restaurants with win-back journeys
 * enabled and enrolls customers whose lastVisitAt falls into the lapsed bucket.
 */
export async function runWinbackCron(now: Date = new Date()): Promise<{ enrolled: number }> {
  if (!isJourneysKillSwitchEnabled()) return { enrolled: 0 };

  const enabledJourneys = await Journey.find({
    key: { $in: ['WINBACK_14', 'WINBACK_30', 'WINBACK_60'] },
    isEnabled: true,
  });

  let enrolled = 0;

  for (const jDoc of enabledJourneys) {
    const restaurantId = jDoc.restaurantId.toString();
    const settings = await getOrInitMessagingSettings(restaurantId);
    if (!settings.messagingEnabled || settings.messagingPaused) continue;

    const lapsedDays = jDoc.trigger?.lapsedDays || (jDoc.key === 'WINBACK_60' ? 90 : jDoc.key === 'WINBACK_30' ? 60 : 30);
    const upperCutoff = new Date(now.getTime() - lapsedDays * 24 * 60 * 60 * 1000);
    const lowerCutoff = new Date(upperCutoff.getTime() - 24 * 60 * 60 * 1000);

    const cursor = Customer.find({
      restaurantId,
      lastVisitDate: { $lte: upperCutoff, $gte: lowerCutoff },
    })
      .select('_id lastVisitDate tier segment')
      .cursor({ batchSize: 200 });

    for await (const cust of cursor) {
      const occurrenceKey = buildOccurrenceKey(jDoc.key, {
        lastVisitDate: cust.lastVisitDate || upperCutoff,
        at: now,
      });
      try {
        const enr = await JourneyEnrollment.create({
          restaurantId,
          journeyId: jDoc._id,
          journeyKey: jDoc.key,
          customerId: cust._id,
          occurrenceKey,
          triggerPayload: { lastVisitAt: cust.lastVisitDate, lapsedDays },
          status: 'SCHEDULED',
          scheduledFor: now,
        });
        await enqueueJourneySendJob(enr._id.toString(), 0);
        enrolled++;
      } catch (err: any) {
        if (err?.code === 11000) continue;
        console.error('[Messaging] Winback enrollment error:', err?.message);
      }
    }
  }

  return { enrolled };
}

/**
 * Campaign individual recipient send processor — shares the same guard pipeline as journeys
 * (kill switch, restaurant enabled/paused, consent/suppression, holdout, quiet hours,
 * frequency cap, daily cap, monthly budget, approved WhatsApp template / SMS fallback).
 */
export async function processCampaignSendJob(
  data: CampaignSendJobData,
  opts?: { attemptNumber?: number; maxAttempts?: number; now?: Date }
): Promise<{
  status: string;
  reasonCode?: string;
  rescheduledDelayMs?: number;
  messageLogId?: string;
}> {
  const now = opts?.now || new Date();
  const attemptNumber = opts?.attemptNumber ?? 1;
  const maxAttempts = opts?.maxAttempts ?? 3;

  const recipient = await CampaignRecipient.findById(data.recipientId);
  if (!recipient) return { status: 'NOT_FOUND' };
  if (recipient.status && recipient.status !== 'SCHEDULED') {
    return { status: recipient.status };
  }

  const campaign = await Campaign.findById(data.campaignId);
  if (!campaign) return { status: 'NOT_FOUND' };

  const restaurantId = campaign.restaurantId.toString();

  if (!isJourneysKillSwitchEnabled()) {
    await CampaignRecipient.updateOne(
      { _id: recipient._id },
      { $set: { status: 'SKIPPED', reasonCode: 'KILL_SWITCH_OFF' } }
    );
    return { status: 'SKIPPED', reasonCode: 'KILL_SWITCH_OFF' };
  }

  const settings = await getOrInitMessagingSettings(restaurantId);
  if (!settings.messagingEnabled || settings.messagingPaused) {
    const code = !settings.messagingEnabled ? 'MESSAGING_DISABLED' : 'MESSAGING_PAUSED';
    await CampaignRecipient.updateOne(
      { _id: recipient._id },
      { $set: { status: 'SKIPPED', reasonCode: code } }
    );
    return { status: 'SKIPPED', reasonCode: code };
  }

  const customer = decryptCustomerRecord(
    await Customer.findOne({ _id: recipient.customerId, restaurantId })
  );
  if (!customer || !customer.phone) {
    await CampaignRecipient.updateOne(
      { _id: recipient._id },
      { $set: { status: 'SKIPPED', reasonCode: 'CUSTOMER_OR_PHONE_MISSING' } }
    );
    return { status: 'SKIPPED', reasonCode: 'CUSTOMER_OR_PHONE_MISSING' };
  }

  // Consent & Suppression
  const consentRes = await checkCustomerCanSend({
    restaurantId,
    customer,
    channel: data.channel,
    purpose: 'MARKETING',
    settings,
  });
  if (!consentRes.allowed) {
    await CampaignRecipient.updateOne(
      { _id: recipient._id },
      { $set: { status: 'SUPPRESSED', reasonCode: consentRes.reasonCode } }
    );
    return { status: 'SUPPRESSED', reasonCode: consentRes.reasonCode };
  }

  // Holdout
  const holdoutPct = campaign.holdoutPercent ?? settings.defaultHoldoutPercent ?? 10;
  if (
    holdoutPct > 0 &&
    isInHoldout(customer._id.toString(), `campaign:${campaign._id.toString()}`, holdoutPct)
  ) {
    await CampaignRecipient.updateOne(
      { _id: recipient._id },
      { $set: { status: 'HOLDOUT', isHoldout: true, reasonCode: 'HOLDOUT_GROUP' } }
    );
    return { status: 'HOLDOUT', reasonCode: 'HOLDOUT_GROUP' };
  }

  // Quiet Hours
  if (isInQuietHoursIST(now, settings.quietHours)) {
    const nextEnd = nextQuietHoursEndUTC(now, settings.quietHours);
    const delayMs = Math.max(60_000, nextEnd.getTime() - now.getTime());
    return { status: 'RESCHEDULED', reasonCode: 'QUIET_HOURS_RESCHEDULED', rescheduledDelayMs: delayMs };
  }

  // Frequency Cap
  const sevenDaysAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
  const recentLogs = await MessageLog.find({
    restaurantId,
    customerId: customer._id,
    source: { $in: ['JOURNEY', 'CAMPAIGN'] },
    status: { $in: ['QUEUED', 'SENT', 'DELIVERED', 'READ'] },
    createdAt: { $gte: sevenDaysAgo },
  })
    .sort({ createdAt: -1 })
    .select('category createdAt')
    .lean();

  const freqRes = checkFrequencyCap({
    category: 'MARKETING',
    recentSends: recentLogs.map((l) => ({
      category: l.category,
      at: l.createdAt,
    })),
    frequencyCap: settings.frequencyCap,
    now,
  });
  if (!freqRes.allowed) {
    await CampaignRecipient.updateOne(
      { _id: recipient._id },
      { $set: { status: 'SKIPPED', reasonCode: freqRes.reasonCode } }
    );
    return { status: 'SKIPPED', reasonCode: freqRes.reasonCode };
  }

  // Daily cap & budget
  const { dailyCount, monthlySpendINR } = await getDailyCountAndMonthlySpend(restaurantId, now);
  if (dailyCount >= (settings.dailySendCapPerRestaurant ?? 500)) {
    await CampaignRecipient.updateOne(
      { _id: recipient._id },
      { $set: { status: 'SKIPPED', reasonCode: 'DAILY_CAP_REACHED' } }
    );
    return { status: 'SKIPPED', reasonCode: 'DAILY_CAP_REACHED' };
  }

  const unitCost = data.channel === 'WHATSAPP' ? Number(settings.costRatesINR?.MARKETING || 0) : 0;
  if (settings.monthlyBudgetINR != null && monthlySpendINR + unitCost > settings.monthlyBudgetINR) {
    if (settings.autoPauseOnBudget) {
      await MessagingSettings.updateOne({ restaurantId }, { $set: { messagingPaused: true } });
    }
    await CampaignRecipient.updateOne(
      { _id: recipient._id },
      { $set: { status: 'SKIPPED', reasonCode: 'BUDGET_EXCEEDED' } }
    );
    return { status: 'SKIPPED', reasonCode: 'BUDGET_EXCEEDED' };
  }

  const phoneHash = customer.phoneHash || computePhoneHash(customer.phone);
  const correlationId = `cmp_${campaign._id.toString()}_${recipient._id.toString()}`;
  const [restaurant, lsProgram] = await Promise.all([
    Restaurant.findById(restaurantId).select('name').lean(),
    LoyaltySettings.findOne({ restaurantId }).select('programName').lean(),
  ]);
  const restaurantName = restaurant?.name || 'Restaurant';
  const programName = normalizeProgramName(lsProgram?.programName);
  const unsub = buildUnsubscribeLink(settings, restaurantId, customer._id.toString(), [
    'MARKETING',
    'LOYALTY_UPDATES',
  ]);
  const firstName = sanitizeTemplateVar(customer.name?.split(' ')[0] || 'Guest') || 'Guest';

  if (data.channel === 'SMS') {
    const bodyText = sanitizeTemplateVar(
      campaign.message || `${restaurantName}: ${campaign.name}`,
      320
    );
    const msgLog = await MessageLog.create({
      restaurantId,
      customerId: customer._id,
      phoneMasked: maskPhoneNumber(customer.phone),
      phoneHash,
      source: 'CAMPAIGN',
      refId: correlationId,
      campaignId: campaign._id,
      language: campaign.language || settings.defaultLanguage || 'en',
      category: 'MARKETING',
      channel: 'SMS',
      status: 'QUEUED',
      estimatedCostINR: 0,
      queuedAt: now,
    });
    const ls = await LoyaltySettings.findOne({ restaurantId }).select('msg91AuthKey msg91SenderId').lean();
    const smsRes = ls?.msg91AuthKey
      ? await sendBulkSMS([customer.phone], bodyText, {
          authKey: ls.msg91AuthKey,
          senderId: ls.msg91SenderId,
          language: (campaign.language || settings.defaultLanguage || 'en').toUpperCase() as 'EN' | 'HI',
        })
      : { sent: 0, failed: 1, error: 'MSG91_NOT_CONFIGURED' };
    if (smsRes.sent > 0) {
      await Promise.all([
        MessageLog.updateOne({ _id: msgLog._id }, { $set: { status: 'SENT', sentAt: now } }),
        CampaignRecipient.updateOne(
          { _id: recipient._id },
          { $set: { status: 'SENT', smsSent: true, sentAt: now, messageLogId: msgLog._id } }
        ),
        Campaign.updateOne({ _id: campaign._id }, { $inc: { totalSent: 1 } }),
      ]);
      return { status: 'SENT', messageLogId: msgLog._id.toString() };
    }
    await Promise.all([
      MessageLog.updateOne(
        { _id: msgLog._id },
        { $set: { status: 'FAILED', errorCode: 'SMS_FAILED', errorMessage: 'SMS delivery failed', failedAt: now } }
      ),
      CampaignRecipient.updateOne(
        { _id: recipient._id },
        { $set: { status: 'FAILED', reasonCode: 'SMS_FAILED', messageLogId: msgLog._id } }
      ),
      Campaign.updateOne({ _id: campaign._id }, { $inc: { totalFailed: 1 } }),
    ]);
    return { status: 'FAILED', reasonCode: 'SMS_FAILED', messageLogId: msgLog._id.toString() };
  }

  // WHATSAPP path MUST use an approved template
  const tplKey = campaign.templateKey || 'CAMPAIGN_GENERIC';
  const lang = campaign.language || resolveCustomerLanguage(customer.preferredLanguage, settings.defaultLanguage);
  const resolvedTpl = await resolveSendableTemplate(restaurantId, tplKey, lang);
  if (!resolvedTpl) {
    await CampaignRecipient.updateOne(
      { _id: recipient._id },
      { $set: { status: 'SKIPPED', reasonCode: 'TEMPLATE_NOT_APPROVED' } }
    );
    return { status: 'SKIPPED', reasonCode: 'TEMPLATE_NOT_APPROVED' };
  }

  const defaultExpiryStr = campaign.expiresAt
    ? new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium' }).format(
        new Date(campaign.expiresAt)
      )
    : 'Limited time';

  const varContext: Record<string, unknown> = {
    firstName,
    restaurantName,
    programName,
    offerText: campaign.variableMapping?.offerText || campaign.message || campaign.name,
    couponCode: campaign.variableMapping?.couponCode || 'OFFER',
    expiryDate: campaign.variableMapping?.expiryDate || defaultExpiryStr,
    link: unsub.url,
    ...(campaign.variableMapping || {}),
  };

  let bodyParams: string[];
  try {
    bodyParams = renderTemplateVariables(resolvedTpl.langEntry.variables, varContext);
  } catch {
    await CampaignRecipient.updateOne(
      { _id: recipient._id },
      { $set: { status: 'FAILED', reasonCode: 'TEMPLATE_VAR_RENDER_ERROR' } }
    );
    return { status: 'FAILED', reasonCode: 'TEMPLATE_VAR_RENDER_ERROR' };
  }

  const hasUrlButton = (resolvedTpl.langEntry.buttons || []).some((b) => b.type === 'URL');
  const msgLog = await MessageLog.create({
    restaurantId,
    customerId: customer._id,
    phoneMasked: maskPhoneNumber(customer.phone),
    phoneHash,
    source: 'CAMPAIGN',
    refId: correlationId,
    campaignId: campaign._id,
    templateKey: tplKey,
    metaTemplateName: resolvedTpl.langEntry.metaTemplateName,
    language: resolvedTpl.langEntry.lang,
    category: 'MARKETING',
    channel: 'WHATSAPP',
    status: 'QUEUED',
    estimatedCostINR: unitCost,
    queuedAt: now,
  });

  const sender = getWhatsAppSender();
  const sendRes = await sender.sendTemplate({
    restaurantId,
    phone: customer.phone,
    templateName: resolvedTpl.langEntry.metaTemplateName,
    languageCode: resolvedTpl.langEntry.lang,
    bodyParams,
    ...(hasUrlButton ? { buttonUrlParam: encodeURIComponent(unsub.token) } : {}),
    correlationId,
  });

  if (sendRes.success) {
    await Promise.all([
      MessageLog.updateOne(
        { _id: msgLog._id },
        {
          $set: {
            status: 'SENT',
            sentAt: now,
            ...(sendRes.metaMessageId ? { metaMessageId: sendRes.metaMessageId } : {}),
          },
        }
      ),
      CampaignRecipient.updateOne(
        { _id: recipient._id },
        { $set: { status: 'SENT', whatsappSent: true, sentAt: now, messageLogId: msgLog._id } }
      ),
      Campaign.updateOne({ _id: campaign._id }, { $inc: { totalSent: 1 } }),
    ]);
    return { status: 'SENT', messageLogId: msgLog._id.toString() };
  }

  const mapped = mapMessagingError(sendRes.errorCode, sendRes.errorMessage);
  await MessageLog.updateOne(
    { _id: msgLog._id },
    {
      $set: {
        status: 'FAILED',
        errorCode: mapped.normalizedCode,
        errorMessage: mapped.userFriendlyReason,
        failedAt: now,
      },
    }
  );
  if (mapped.shouldTripBounceSuppression) {
    await handlePermanentBounceTracking(restaurantId, customer.phone, 'WHATSAPP');
  }

  const isFinalFailure = mapped.category === 'PERMANENT' || attemptNumber >= maxAttempts;
  if (!isFinalFailure) {
    throw new Error(`Transient WhatsApp campaign error (${mapped.normalizedCode})`);
  }

  await Promise.all([
    CampaignRecipient.updateOne(
      { _id: recipient._id },
      { $set: { status: 'FAILED', reasonCode: mapped.normalizedCode, messageLogId: msgLog._id } }
    ),
    Campaign.updateOne({ _id: campaign._id }, { $inc: { totalFailed: 1 } }),
  ]);
  await checkAndHandleFailureSpike(restaurantId);

  return { status: 'FAILED', reasonCode: mapped.normalizedCode, messageLogId: msgLog._id.toString() };
}
