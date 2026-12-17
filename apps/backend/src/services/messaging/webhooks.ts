import { MessageLog, MessageDeliveryStatus } from '../../models/MessageLog';
import { CampaignRecipient } from '../../models/CampaignRecipient';
import { computePhoneHash, Customer } from '../../models/Customer';
import { ConsentPurpose } from '../../models/CustomerConsent';
import { MessageSuppression } from '../../models/MessageSuppression';
import { Order } from '../../models/Order';
import { getOrInitMessagingSettings, recordCustomerConsent, suppressPhone } from './consent';
import { mapMessagingError } from './rules';
import { checkAndHandleFailureSpike } from './journeys';
import { getWhatsAppSender } from './sender';

const STATUS_RANK: Record<MessageDeliveryStatus, number> = {
  QUEUED: 0,
  SENT: 1,
  DELIVERED: 2,
  READ: 3,
  FAILED: 4,
};

function normalizeWebhookStatus(raw?: string, eventName?: string): MessageDeliveryStatus | null {
  const s = String(raw || '').trim().toUpperCase();
  if (s === 'QUEUED' || s === 'SENT' || s === 'DELIVERED' || s === 'READ' || s === 'FAILED') {
    return s;
  }
  const ev = String(eventName || '').toLowerCase();
  if (ev.includes('read')) return 'READ';
  if (ev.includes('deliver')) return 'DELIVERED';
  if (ev.includes('fail')) return 'FAILED';
  if (ev.includes('sent')) return 'SENT';
  return null;
}

export async function updateMessageLogFromWebhook(payload: {
  event?: string;
  messageId?: string;
  metaMessageId?: string;
  correlationId?: string;
  status?: string;
  errorCode?: string | number;
  errorMessage?: string;
  timestamp?: string | number;
}): Promise<{ updated: boolean; messageLogId?: string; status?: MessageDeliveryStatus }> {
  const metaId = payload.metaMessageId || payload.messageId;
  const refId = payload.correlationId;
  if (!metaId && !refId) return { updated: false };

  const nextStatus = normalizeWebhookStatus(payload.status, payload.event);
  if (!nextStatus) return { updated: false };

  const orConds: any[] = [];
  if (metaId) orConds.push({ metaMessageId: String(metaId) });
  if (refId) orConds.push({ refId: String(refId) });

  const msgLog = await MessageLog.findOne({ $or: orConds });
  if (!msgLog) return { updated: false };

  // Monotonic progression & idempotency guard
  const curRank = STATUS_RANK[msgLog.status] ?? 0;
  const nextRank = STATUS_RANK[nextStatus] ?? 0;
  if (msgLog.status === nextStatus) {
    return { updated: false, messageLogId: msgLog._id.toString(), status: msgLog.status };
  }
  if (msgLog.status === 'FAILED' && nextStatus !== 'DELIVERED' && nextStatus !== 'READ') {
    return { updated: false, messageLogId: msgLog._id.toString(), status: msgLog.status };
  }
  if (nextStatus !== 'FAILED' && nextRank <= curRank) {
    return { updated: false, messageLogId: msgLog._id.toString(), status: msgLog.status };
  }

  const at = payload.timestamp ? new Date(payload.timestamp) : new Date();
  const validAt = Number.isNaN(at.getTime()) ? new Date() : at;
  const $set: Record<string, any> = { status: nextStatus };

  if (nextStatus === 'SENT') $set.sentAt = msgLog.sentAt || validAt;
  if (nextStatus === 'DELIVERED') $set.deliveredAt = validAt;
  if (nextStatus === 'READ') $set.readAt = validAt;
  if (nextStatus === 'FAILED') {
    const errCodeStr = payload.errorCode != null ? String(payload.errorCode) : undefined;
    const mapped = mapMessagingError(errCodeStr, payload.errorMessage);
    $set.failedAt = validAt;
    $set.errorCode = mapped.normalizedCode;
    $set.errorMessage = mapped.userFriendlyReason;
  }

  await MessageLog.updateOne({ _id: msgLog._id }, { $set });

  // Mirror status on CampaignRecipient if linked
  if (msgLog.campaignId && msgLog.customerId && (nextStatus === 'DELIVERED' || nextStatus === 'READ' || nextStatus === 'FAILED')) {
    await CampaignRecipient.updateOne(
      { campaignId: msgLog.campaignId, customerId: msgLog.customerId },
      {
        $set: {
          status: nextStatus,
          ...(nextStatus === 'FAILED' && $set.errorCode ? { reasonCode: $set.errorCode } : {}),
        },
      }
    );
  }

  if (nextStatus === 'FAILED') {
    const errCodeStr = payload.errorCode != null ? String(payload.errorCode) : undefined;
    const mapped = mapMessagingError(errCodeStr, payload.errorMessage);
    const restaurantId = msgLog.restaurantId.toString();

    if (mapped.shouldTripBounceSuppression && msgLog.phoneHash) {
      const recentLogs = await MessageLog.find({
        restaurantId,
        phoneHash: msgLog.phoneHash,
        channel: msgLog.channel,
        status: { $in: ['FAILED', 'SENT', 'DELIVERED', 'READ'] },
      })
        .sort({ createdAt: -1 })
        .limit(2)
        .select('status errorCode')
        .lean();

      if (
        recentLogs.length >= 2 &&
        recentLogs.every(
          (l) => l.status === 'FAILED' && mapMessagingError(l.errorCode, '').shouldTripBounceSuppression
        )
      ) {
        await suppressPhone({
          restaurantId,
          phoneHash: msgLog.phoneHash,
          channel: msgLog.channel,
          reason: 'BOUNCED',
          note: 'Suppressed after 2 consecutive permanent webhook failures',
        });
      }
    }

    await checkAndHandleFailureSpike(restaurantId, msgLog.journeyKey);
  }

  return { updated: true, messageLogId: msgLog._id.toString(), status: nextStatus };
}

export async function handleInboundWhatsAppMessage(payload: {
  from: string;
  text?: string;
  buttonPayload?: string;
  restaurantId?: string;
  messageId?: string;
  timestamp?: string | number;
}): Promise<{
  action: 'OPT_OUT' | 'OPT_OUT_ALL' | 'OPT_IN' | 'IGNORED';
  affectedCustomers: number;
}> {
  const rawFrom = String(payload.from || '').trim();
  const phoneHash = computePhoneHash(rawFrom);
  if (!rawFrom || !phoneHash) {
    return { action: 'IGNORED', affectedCustomers: 0 };
  }

  const rawText = String(payload.text || payload.buttonPayload || '').trim();
  const upper = rawText.toUpperCase();
  if (!upper) return { action: 'IGNORED', affectedCustomers: 0 };

  // Find matching customers across restaurants (or specific restaurantId)
  const customerFilter: Record<string, any> = { phoneHash };
  if (payload.restaurantId) customerFilter.restaurantId = payload.restaurantId;
  const customers = await Customer.find(customerFilter);

  const restaurantIds = Array.from(
    new Set([
      ...customers.map((c) => c.restaurantId.toString()),
      ...(payload.restaurantId ? [payload.restaurantId] : []),
    ])
  );

  let actionTaken: 'OPT_OUT' | 'OPT_OUT_ALL' | 'OPT_IN' | 'IGNORED' = 'IGNORED';

  for (const rid of restaurantIds) {
    const settings = await getOrInitMessagingSettings(rid);
    const outKeywords = (settings.optOutKeywords || ['STOP', 'UNSUBSCRIBE', 'STOP ALL', 'BAND', 'बंद']).map((k) =>
      k.trim().toUpperCase()
    );
    const inKeywords = (settings.optInKeywords || ['START', 'SUBSCRIBE']).map((k) =>
      k.trim().toUpperCase()
    );

    const isStopAll = upper === 'STOP ALL' || upper === 'STOPALL';
    const isOptOut = isStopAll || outKeywords.includes(upper);
    const isOptIn = !isOptOut && inKeywords.includes(upper);

    if (!isOptOut && !isOptIn) continue;

    const ridCustomers = customers.filter((c) => c.restaurantId.toString() === rid);

    if (isOptOut) {
      actionTaken = isStopAll ? 'OPT_OUT_ALL' : 'OPT_OUT';
      await suppressPhone({
        restaurantId: rid,
        phoneHash,
        channel: 'WHATSAPP',
        reason: 'OPT_OUT',
        note: `Inbound WhatsApp keyword: ${rawText}`,
      });

      const purposesToWithdraw: ConsentPurpose[] = ['MARKETING', 'LOYALTY_UPDATES'];
      if (isStopAll) {
        // Check if customer has any active in-progress orders; if not, also withdraw TRANSACTIONAL
        const custIds = ridCustomers.map((c) => c._id);
        const hasOpenOrder =
          custIds.length > 0
            ? await Order.exists({
                restaurantId: rid,
                customerId: { $in: custIds },
                status: { $in: ['OPEN', 'KOT_SENT', 'PREPARING', 'READY', 'SERVED'] },
              })
            : null;
        if (!hasOpenOrder) {
          purposesToWithdraw.push('TRANSACTIONAL');
        }
      }

      for (const cust of ridCustomers) {
        for (const purpose of purposesToWithdraw) {
          await recordCustomerConsent({
            restaurantId: rid,
            customerId: cust._id.toString(),
            channel: 'WHATSAPP',
            purpose,
            status: 'WITHDRAWN',
            source: 'WHATSAPP_REPLY',
            noticeVersion: settings.consentNotice?.version || 'v1',
            note: `Inbound keyword: ${rawText}`,
          });
        }
      }

      await getWhatsAppSender()
        .sendTextConfirmation?.({
          restaurantId: rid,
          phone: rawFrom,
          message:
            'You have been unsubscribed from promotional & loyalty WhatsApp messages. Reply START anytime to re-subscribe.',
          correlationId: `optout_${rid}_${Date.now()}`,
        })
        .catch(() => {});
    } else if (isOptIn) {
      actionTaken = 'OPT_IN';
      await MessageSuppression.deleteOne({
        restaurantId: rid,
        phoneHash,
        channel: 'WHATSAPP',
        reason: 'OPT_OUT',
      });

      for (const cust of ridCustomers) {
        for (const purpose of ['MARKETING', 'LOYALTY_UPDATES'] as ConsentPurpose[]) {
          await recordCustomerConsent({
            restaurantId: rid,
            customerId: cust._id.toString(),
            channel: 'WHATSAPP',
            purpose,
            status: 'GRANTED',
            source: 'WHATSAPP_REPLY',
            noticeVersion: settings.consentNotice?.version || 'v1',
            note: `Inbound keyword: ${rawText}`,
          });
        }
      }

      await getWhatsAppSender()
        .sendTextConfirmation?.({
          restaurantId: rid,
          phone: rawFrom,
          message:
            'You are now subscribed to loyalty updates and offers on WhatsApp. Reply STOP anytime to unsubscribe.',
          correlationId: `optin_${rid}_${Date.now()}`,
        })
        .catch(() => {});
    }
  }

  return { action: actionTaken, affectedCustomers: customers.length };
}
