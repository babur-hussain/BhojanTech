import mongoose, { ClientSession } from 'mongoose';
import {
  ConsentChannel,
  ConsentPurpose,
  ConsentSource,
  ConsentStatus,
  CustomerConsent,
} from '../../models/CustomerConsent';
import { MessageSuppression, SuppressionReason } from '../../models/MessageSuppression';
import {
  DEFAULT_CONSENT_NOTICE_EN,
  DEFAULT_CONSENT_NOTICE_HI,
  IMessagingSettings,
  MessagingSettings,
} from '../../models/MessagingSettings';
import { computePhoneHash, Customer, ICustomer } from '../../models/Customer';
import { AppError } from '../../utils/AppError';
import { canSend, CanSendResult } from './rules';

export async function getOrInitMessagingSettings(
  restaurantId: string | mongoose.Types.ObjectId
): Promise<IMessagingSettings> {
  const existing = await MessagingSettings.findOne({ restaurantId });
  if (existing) return existing;

  return MessagingSettings.findOneAndUpdate(
    { restaurantId },
    {
      $setOnInsert: {
        restaurantId,
        messagingEnabled: false,
        messagingPaused: false,
        defaultLanguage: 'en',
        quietHours: { start: '21:00', end: '09:00' },
        frequencyCap: { maxMarketingPerWeek: 2, maxPromotionalAndUpdatesPerDay: 3, minGapHours: 24 },
        dailySendCapPerRestaurant: 500,
        monthlyBudgetINR: null,
        costRatesINR: { MARKETING: 0, UTILITY: 0 },
        autoPauseOnBudget: true,
        attributionWindowDays: 7,
        defaultHoldoutPercent: 10,
        optOutKeywords: ['STOP', 'UNSUBSCRIBE', 'STOP ALL', 'BAND', 'बंद'],
        optInKeywords: ['START', 'SUBSCRIBE'],
        legacyOptInTreatment: 'EXPLICIT_ONLY',
        legacyOptInAck: { confirmed: false },
        consentNotice: {
          version: 'v1',
          en: DEFAULT_CONSENT_NOTICE_EN,
          hi: DEFAULT_CONSENT_NOTICE_HI,
        },
      },
    },
    { new: true, upsert: true }
  ) as Promise<IMessagingSettings>;
}

export async function updateMessagingSettings(
  restaurantId: string,
  payload: Partial<IMessagingSettings> & { legacyOptInAckConfirmed?: boolean },
  actorUserId: string
): Promise<IMessagingSettings> {
  const current = await getOrInitMessagingSettings(restaurantId);

  const $set: Record<string, any> = {};
  if (typeof payload.messagingEnabled === 'boolean') $set.messagingEnabled = payload.messagingEnabled;
  if (typeof payload.messagingPaused === 'boolean') $set.messagingPaused = payload.messagingPaused;
  if (payload.defaultLanguage === 'en' || payload.defaultLanguage === 'hi') {
    $set.defaultLanguage = payload.defaultLanguage;
  }
  if (payload.quietHours) $set.quietHours = payload.quietHours;
  if (payload.frequencyCap) $set.frequencyCap = payload.frequencyCap;
  if (typeof payload.dailySendCapPerRestaurant === 'number') {
    $set.dailySendCapPerRestaurant = payload.dailySendCapPerRestaurant;
  }
  if (payload.monthlyBudgetINR !== undefined) $set.monthlyBudgetINR = payload.monthlyBudgetINR;
  if (payload.costRatesINR) $set.costRatesINR = payload.costRatesINR;
  if (typeof payload.autoPauseOnBudget === 'boolean') $set.autoPauseOnBudget = payload.autoPauseOnBudget;
  if (typeof payload.attributionWindowDays === 'number') {
    $set.attributionWindowDays = payload.attributionWindowDays;
  }
  if (typeof payload.defaultHoldoutPercent === 'number') {
    $set.defaultHoldoutPercent = payload.defaultHoldoutPercent;
  }
  if (Array.isArray(payload.optOutKeywords)) {
    $set.optOutKeywords = payload.optOutKeywords.map((k) => String(k).trim()).filter(Boolean);
  }
  if (Array.isArray(payload.optInKeywords)) {
    $set.optInKeywords = payload.optInKeywords.map((k) => String(k).trim()).filter(Boolean);
  }
  if (payload.consentNotice) {
    $set.consentNotice = {
      version: String(payload.consentNotice.version || current.consentNotice?.version || 'v1'),
      en: String(payload.consentNotice.en || current.consentNotice?.en || DEFAULT_CONSENT_NOTICE_EN),
      hi: String(payload.consentNotice.hi || current.consentNotice?.hi || DEFAULT_CONSENT_NOTICE_HI),
    };
  }
  if (payload.unsubscribeBaseUrl !== undefined) {
    $set.unsubscribeBaseUrl = payload.unsubscribeBaseUrl ? String(payload.unsubscribeBaseUrl).trim() : undefined;
  }

  if (payload.legacyOptInTreatment !== undefined) {
    if (payload.legacyOptInTreatment === 'TREAT_AS_CONSENT') {
      const ackOk = Boolean(payload.legacyOptInAckConfirmed || current.legacyOptInAck?.confirmed);
      if (!ackOk) {
        throw new AppError(
          'Switching to TREAT_AS_CONSENT requires confirming "I confirm these customers gave consent"',
          400,
          'LEGACY_CONSENT_ACK_REQUIRED'
        );
      }
      $set.legacyOptInTreatment = 'TREAT_AS_CONSENT';
      if (payload.legacyOptInAckConfirmed) {
        $set.legacyOptInAck = {
          confirmed: true,
          confirmedByUserId: actorUserId,
          confirmedAt: new Date(),
          statement: 'I confirm these customers gave consent',
        };
      }
    } else {
      $set.legacyOptInTreatment = 'EXPLICIT_ONLY';
    }
  }

  return MessagingSettings.findOneAndUpdate(
    { restaurantId },
    { $set },
    { new: true }
  ) as Promise<IMessagingSettings>;
}

/**
 * Writes an immutable CustomerConsent ledger entry and keeps Customer.consentState synced.
 */
export async function recordCustomerConsent(params: {
  restaurantId: string | mongoose.Types.ObjectId;
  customerId: string | mongoose.Types.ObjectId;
  channel: ConsentChannel;
  purpose: ConsentPurpose;
  status: ConsentStatus;
  source: ConsentSource;
  noticeVersion?: string;
  capturedByUserId?: string | mongoose.Types.ObjectId;
  note?: string;
  at?: Date;
  session?: ClientSession | null;
}) {
  const {
    restaurantId,
    customerId,
    channel,
    purpose,
    status,
    source,
    capturedByUserId,
    note,
    at = new Date(),
    session = null,
  } = params;

  let noticeVersion = params.noticeVersion;
  if (!noticeVersion) {
    const settings = await getOrInitMessagingSettings(restaurantId);
    noticeVersion = settings.consentNotice?.version || 'v1';
  }

  const [entry] = await CustomerConsent.create(
    [
      {
        restaurantId,
        customerId,
        channel,
        purpose,
        status,
        source,
        noticeVersion,
        ...(capturedByUserId ? { capturedByUserId } : {}),
        ...(note ? { note } : {}),
        at,
      },
    ],
    session ? { session } : undefined
  );

  const $set: Record<string, any> = {
    [`consentState.${channel}.${purpose}`]: status,
    [`consentState.${channel}.updatedAt`]: at,
  };
  if (purpose === 'MARKETING') {
    if (channel === 'WHATSAPP') $set.whatsappOptIn = status === 'GRANTED';
    if (channel === 'SMS') $set.smsOptIn = status === 'GRANTED';
  }

  await Customer.updateOne({ _id: customerId, restaurantId }, { $set }, session ? { session } : undefined);

  return entry;
}

export async function recordConsentChangesBatch(params: {
  restaurantId: string | mongoose.Types.ObjectId;
  customer: ICustomer;
  whatsappMarketing?: boolean;
  whatsappLoyaltyUpdates?: boolean;
  smsMarketing?: boolean;
  smsLoyaltyUpdates?: boolean;
  source: ConsentSource;
  capturedByUserId?: string | mongoose.Types.ObjectId;
  onlyOnChange?: boolean;
  session?: ClientSession | null;
}) {
  const {
    restaurantId,
    customer,
    whatsappMarketing,
    whatsappLoyaltyUpdates,
    smsMarketing,
    smsLoyaltyUpdates,
    source,
    capturedByUserId,
    onlyOnChange = true,
    session = null,
  } = params;

  const settings = await getOrInitMessagingSettings(restaurantId);
  const noticeVersion = settings.consentNotice?.version || 'v1';
  const cur = (customer as any).consentState || {};
  const ops: Array<{ channel: ConsentChannel; purpose: ConsentPurpose; next: boolean }> = [];

  if (typeof whatsappMarketing === 'boolean') {
    const prev = cur.WHATSAPP?.MARKETING;
    const nextStatus = whatsappMarketing ? 'GRANTED' : 'WITHDRAWN';
    if (!onlyOnChange || (prev ? prev !== nextStatus : whatsappMarketing)) {
      ops.push({ channel: 'WHATSAPP', purpose: 'MARKETING', next: whatsappMarketing });
    }
  }
  if (typeof whatsappLoyaltyUpdates === 'boolean') {
    const prev = cur.WHATSAPP?.LOYALTY_UPDATES;
    const nextStatus = whatsappLoyaltyUpdates ? 'GRANTED' : 'WITHDRAWN';
    if (!onlyOnChange || (prev ? prev !== nextStatus : whatsappLoyaltyUpdates)) {
      ops.push({ channel: 'WHATSAPP', purpose: 'LOYALTY_UPDATES', next: whatsappLoyaltyUpdates });
    }
  }
  if (typeof smsMarketing === 'boolean') {
    const prev = cur.SMS?.MARKETING;
    const nextStatus = smsMarketing ? 'GRANTED' : 'WITHDRAWN';
    if (!onlyOnChange || (prev ? prev !== nextStatus : smsMarketing)) {
      ops.push({ channel: 'SMS', purpose: 'MARKETING', next: smsMarketing });
    }
  }
  if (typeof smsLoyaltyUpdates === 'boolean') {
    const prev = cur.SMS?.LOYALTY_UPDATES;
    const nextStatus = smsLoyaltyUpdates ? 'GRANTED' : 'WITHDRAWN';
    if (!onlyOnChange || (prev ? prev !== nextStatus : smsLoyaltyUpdates)) {
      ops.push({ channel: 'SMS', purpose: 'LOYALTY_UPDATES', next: smsLoyaltyUpdates });
    }
  }

  for (const op of ops) {
    await recordCustomerConsent({
      restaurantId,
      customerId: customer._id,
      channel: op.channel,
      purpose: op.purpose,
      status: op.next ? 'GRANTED' : 'WITHDRAWN',
      source,
      noticeVersion,
      capturedByUserId,
      session,
    });
  }
}

export async function suppressPhone(params: {
  restaurantId: string | mongoose.Types.ObjectId;
  phone?: string;
  phoneHash?: string;
  channel: ConsentChannel;
  reason: SuppressionReason;
  note?: string;
  at?: Date;
}) {
  const hash = params.phoneHash || computePhoneHash(String(params.phone || ''));
  if (!hash) return null;

  return MessageSuppression.findOneAndUpdate(
    { restaurantId: params.restaurantId, phoneHash: hash, channel: params.channel },
    {
      $set: {
        reason: params.reason,
        ...(params.note ? { note: params.note } : {}),
        at: params.at || new Date(),
      },
    },
    { upsert: true, new: true }
  );
}

export async function unsuppressPhone(params: {
  restaurantId: string | mongoose.Types.ObjectId;
  phone?: string;
  phoneHash?: string;
  channel: ConsentChannel;
}): Promise<boolean> {
  const hash = params.phoneHash || computePhoneHash(String(params.phone || ''));
  if (!hash) return false;
  const res = await MessageSuppression.deleteOne({
    restaurantId: params.restaurantId,
    phoneHash: hash,
    channel: params.channel,
  });
  return (res.deletedCount || 0) > 0;
}

export async function checkCustomerCanSend(params: {
  restaurantId: string | mongoose.Types.ObjectId;
  customer: Pick<ICustomer, '_id' | 'phoneHash' | 'phone' | 'smsOptIn' | 'whatsappOptIn' | 'consentState' | 'isAnonymized'>;
  channel: ConsentChannel;
  purpose: ConsentPurpose;
  settings?: IMessagingSettings;
}): Promise<CanSendResult> {
  if (
    params.customer.isAnonymized ||
    (typeof params.customer.phone === 'string' && params.customer.phone.startsWith('ANON_'))
  ) {
    return { allowed: false, reasonCode: 'SUPPRESSED_CHANNEL' };
  }
  const settings = params.settings || (await getOrInitMessagingSettings(params.restaurantId));
  const hash = params.customer.phoneHash || computePhoneHash(params.customer.phone || '');
  const suppressedDoc = hash
    ? await MessageSuppression.exists({
        restaurantId: params.restaurantId,
        phoneHash: hash,
        channel: params.channel,
      })
    : null;

  return canSend({
    purpose: params.purpose,
    channel: params.channel,
    consentState: params.customer.consentState,
    legacyFlags: {
      smsOptIn: params.customer.smsOptIn,
      whatsappOptIn: params.customer.whatsappOptIn,
    },
    legacyMode: settings.legacyOptInTreatment || 'EXPLICIT_ONLY',
    suppressed: Boolean(suppressedDoc),
  });
}
