import { Response } from 'express';
import mongoose from 'mongoose';
import { AuthRequest } from '../middleware/auth.middleware';
import { Campaign } from '../models/Campaign';
import { CampaignRecipient } from '../models/CampaignRecipient';
import { Customer, CustomerSegment, CustomerTier, decryptCustomerList, withEncryptedPhoneSelect } from '../models/Customer';
import { MessageLog } from '../models/MessageLog';
import {
  checkCustomerCanSend,
  enqueueCampaignSendJob,
  getOrInitMessagingSettings,
  isJourneysKillSwitchEnabled,
  processCampaignSendJob,
  resolveSendableTemplate,
} from '../services/messaging';

function buildAudienceQuery(restaurantId: any, target: {
  segment?: CustomerSegment | 'ALL';
  tier?: CustomerTier | 'ALL';
  tag?: string;
}) {
  const query: Record<string, any> = { restaurantId };
  if (target.segment && target.segment !== 'ALL') query.segment = target.segment;
  if (target.tier && target.tier !== 'ALL') query.tier = target.tier;
  if (target.tag) query.tags = target.tag;
  return query;
}

export const listCampaigns = async (req: AuthRequest, res: Response) => {
  try {
    const restaurantId = req.user!.restaurantId;
    const campaigns = await Campaign.find({ restaurantId })
      .sort({ createdAt: -1 })
      .limit(50)
      .lean();
    res.json({ campaigns });
  } catch (err) {
    console.error('[listCampaigns] Error:', err);
    res.status(500).json({ error: 'Failed to load campaigns' });
  }
};

export const createCampaign = async (req: AuthRequest, res: Response) => {
  try {
    const restaurantId = req.user!.restaurantId;
    const {
      name,
      offerType,
      offerValue,
      freeItemName,
      expiresAt,
      channel,
      templateKey,
      language,
      variableMapping,
      message,
      targetSegment,
      holdoutPercent,
    } = req.body;

    if (!name) {
      return res.status(400).json({ error: 'Campaign name is required' });
    }

    const effectiveChannel =
      channel === 'SMS' || channel === 'WHATSAPP' || channel === 'BOTH'
        ? channel
        : 'WHATSAPP';

    if (effectiveChannel === 'SMS' && !message) {
      return res.status(400).json({ error: 'SMS campaigns require a message body (DLT template text)' });
    }

    const settings = await getOrInitMessagingSettings(restaurantId as any);

    const parsedOfferValue = Number(offerValue || 0);
    if (!Number.isFinite(parsedOfferValue) || parsedOfferValue < 0) {
      return res.status(400).json({ error: 'offerValue must be a non-negative number' });
    }

    const campaign = await Campaign.create({
      restaurantId,
      name: String(name).trim().slice(0, 120),
      offerType: offerType || 'FLAT_DISCOUNT',
      offerValue: parsedOfferValue,
      ...(freeItemName ? { freeItemName: String(freeItemName) } : {}),
      expiresAt: expiresAt ? new Date(expiresAt) : new Date(Date.now() + 14 * 24 * 60 * 60 * 1000),
      channel: effectiveChannel,
      templateKey: templateKey || (effectiveChannel !== 'SMS' ? 'CAMPAIGN_GENERIC' : undefined),
      language: language === 'hi' ? 'hi' : settings.defaultLanguage || 'en',
      variableMapping: variableMapping || {},
      message: message ? String(message) : '',
      targetSegment: targetSegment || 'ALL',
      holdoutPercent:
        typeof holdoutPercent === 'number'
          ? Math.min(50, Math.max(0, holdoutPercent))
          : settings.defaultHoldoutPercent ?? 10,
      status: 'DRAFT',
      createdBy: req.user!.userId,
    });

    res.status(201).json({ campaign });
  } catch (err) {
    console.error('[createCampaign] Error:', err);
    res.status(500).json({ error: 'Failed to create campaign' });
  }
};

export const previewCampaignAudience = async (req: AuthRequest, res: Response) => {
  try {
    const restaurantId = req.user!.restaurantId as any;
    const { segment, tier, tag, channel, templateKey, language } = req.query;

    const query = buildAudienceQuery(restaurantId, {
      segment: typeof segment === 'string' ? (segment as CustomerSegment | 'ALL') : undefined,
      tier: typeof tier === 'string' ? (tier as CustomerTier | 'ALL') : undefined,
      tag: typeof tag === 'string' ? tag : undefined,
    });

    const customers = decryptCustomerList(
      await Customer.find(query)
        .select(withEncryptedPhoneSelect('_id phone phoneHash smsOptIn whatsappOptIn consentState preferredLanguage'))
        .lean()
    );

    const settings = await getOrInitMessagingSettings(restaurantId);
    const ch = channel === 'SMS' ? 'SMS' : 'WHATSAPP';

    let eligible = 0;
    const ineligibleReasons: Record<string, number> = {};

    for (const c of customers) {
      if (!c.phone) {
        ineligibleReasons.NO_PHONE = (ineligibleReasons.NO_PHONE || 0) + 1;
        continue;
      }
      const check = await checkCustomerCanSend({
        restaurantId,
        customer: c as any,
        channel: ch,
        purpose: 'MARKETING',
        settings,
      });
      if (check.allowed) {
        eligible++;
      } else {
        ineligibleReasons[check.reasonCode] = (ineligibleReasons[check.reasonCode] || 0) + 1;
      }
    }

    const tplCheck =
      ch === 'WHATSAPP'
        ? await resolveSendableTemplate(
            restaurantId.toString(),
            String(templateKey || 'CAMPAIGN_GENERIC'),
            (language === 'hi' ? 'hi' : settings.defaultLanguage || 'en') as 'en' | 'hi'
          )
        : null;

    res.json({
      count: eligible,
      totalMatching: customers.length,
      eligible,
      ineligible: customers.length - eligible,
      ineligibleReasons,
      templateApproved: ch === 'SMS' ? true : Boolean(tplCheck),
      killSwitchEnabled: isJourneysKillSwitchEnabled(),
      messagingEnabled: Boolean(settings.messagingEnabled && !settings.messagingPaused),
    });
  } catch (err) {
    console.error('[previewCampaignAudience] Error:', err);
    res.status(500).json({ error: 'Failed to preview campaign audience' });
  }
};

export const sendCampaign = async (req: AuthRequest, res: Response) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ error: 'Invalid campaign ID' });
    }
    const restaurantId = req.user!.restaurantId as any;
    const campaign = await Campaign.findOne({ _id: req.params.id, restaurantId });
    if (!campaign) return res.status(404).json({ error: 'Campaign not found' });
    if (campaign.status === 'SENT' || campaign.status === 'COMPLETED') {
      return res.status(400).json({ error: 'Campaign has already been queued or sent' });
    }

    if (!isJourneysKillSwitchEnabled()) {
      return res.status(400).json({
        error: 'Messaging is currently disabled by server kill switch (JOURNEYS_ENABLED=false)',
        code: 'KILL_SWITCH_OFF',
      });
    }

    const settings = await getOrInitMessagingSettings(restaurantId);
    if (!settings.messagingEnabled || settings.messagingPaused) {
      return res.status(400).json({
        error: settings.messagingPaused
          ? 'Restaurant messaging is currently paused'
          : 'Enable messaging in Marketing -> Consent & Compliance before sending campaigns',
        code: settings.messagingPaused ? 'MESSAGING_PAUSED' : 'MESSAGING_DISABLED',
      });
    }

    const sendChannel: 'WHATSAPP' | 'SMS' =
      campaign.channel === 'SMS' ? 'SMS' : 'WHATSAPP';

    if (sendChannel === 'WHATSAPP') {
      const tplKey = campaign.templateKey || 'CAMPAIGN_GENERIC';
      const resolvedTpl = await resolveSendableTemplate(
        restaurantId.toString(),
        tplKey,
        (campaign.language || settings.defaultLanguage || 'en') as 'en' | 'hi'
      );
      if (!resolvedTpl) {
        return res.status(400).json({
          error: `WhatsApp template "${tplKey}" must have an APPROVED language entry before sending`,
          code: 'TEMPLATE_NOT_APPROVED',
        });
      }
    }

    const query = buildAudienceQuery(restaurantId, {
      segment: campaign.targetSegment,
    });

    const customers = decryptCustomerList(
      await Customer.find(query)
        .select(withEncryptedPhoneSelect('_id phone phoneHash smsOptIn whatsappOptIn consentState preferredLanguage'))
        .lean()
    );

    let eligibleCount = 0;
    const ineligibleReasons: Record<string, number> = {};
    const recipientsToCreate: any[] = [];

    for (const cust of customers) {
      if (!cust.phone) {
        ineligibleReasons.NO_PHONE = (ineligibleReasons.NO_PHONE || 0) + 1;
        continue;
      }
      const check = await checkCustomerCanSend({
        restaurantId,
        customer: cust as any,
        channel: sendChannel,
        purpose: 'MARKETING',
        settings,
      });
      if (!check.allowed) {
        ineligibleReasons[check.reasonCode] = (ineligibleReasons[check.reasonCode] || 0) + 1;
        continue;
      }
      eligibleCount++;
      recipientsToCreate.push({
        campaignId: campaign._id,
        customerId: cust._id,
        restaurantId,
        phone: cust.phone,
        channel: sendChannel,
        status: 'SCHEDULED',
      });
    }

    if (recipientsToCreate.length === 0) {
      return res.status(400).json({
        error: 'No eligible customers with valid opt-in consent matched this audience',
        eligibilitySummary: {
          totalMatching: customers.length,
          eligible: 0,
          ineligibleReasons,
        },
      });
    }

    await Campaign.updateOne(
      { _id: campaign._id },
      {
        $set: {
          status: 'SENT',
          sentAt: new Date(),
          totalRecipients: eligibleCount,
          eligibilitySummary: {
            totalSegment: customers.length,
            eligible: eligibleCount,
            noConsent: ineligibleReasons.NO_CONSENT || 0,
            suppressed: ineligibleReasons.SUPPRESSED || 0,
            capped: 0,
            noTemplate: 0,
            holdout: 0,
          },
        },
      }
    );

    const createdRecipients = await CampaignRecipient.insertMany(recipientsToCreate, { ordered: false }).catch(
      async () => CampaignRecipient.find({ campaignId: campaign._id })
    );

    let queuedCount = 0;
    for (const r of createdRecipients) {
      const jobData = {
        campaignId: campaign._id.toString(),
        recipientId: r._id.toString(),
        channel: sendChannel,
        purpose: 'MARKETING' as const,
      };
      const enqueued = await enqueueCampaignSendJob(jobData);
      if (enqueued) {
        queuedCount++;
      } else {
        // Fallback when BullMQ/Redis queue is disabled (local/test mode)
        await processCampaignSendJob(jobData).catch(() => {});
      }
    }

    const updated = await Campaign.findOne({ _id: campaign._id, restaurantId });

    res.json({
      campaign: updated || campaign,
      totalTargeted: eligibleCount,
      queuedCount,
      eligibilitySummary: {
        totalMatching: customers.length,
        eligible: eligibleCount,
        ineligibleReasons,
      },
    });
  } catch (err) {
    console.error('[sendCampaign] Error:', err);
    res.status(500).json({ error: 'Failed to send campaign' });
  }
};

export const getCampaignStats = async (req: AuthRequest, res: Response) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ error: 'Invalid campaign ID' });
    }
    const restaurantId = req.user!.restaurantId;
    const campaign = await Campaign.findOne({ _id: req.params.id, restaurantId });
    if (!campaign) return res.status(404).json({ error: 'Campaign not found' });

    const recipients = await CampaignRecipient.find({ campaignId: campaign._id })
      .populate('customerId', 'name tier segment')
      .limit(200)
      .lean();

    const statusAgg = await CampaignRecipient.aggregate([
      { $match: { campaignId: campaign._id } },
      {
        $group: {
          _id: '$status',
          count: { $sum: 1 },
          converted: {
            $sum: {
              $cond: [
                {
                  $and: [
                    { $eq: ['$responded', true] },
                    { $eq: [{ $ifNull: ['$reversedAt', null] }, null] },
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
                    { $eq: ['$responded', true] },
                    { $eq: [{ $ifNull: ['$reversedAt', null] }, null] },
                  ],
                },
                { $ifNull: ['$revenueFromOrder', 0] },
                0,
              ],
            },
          },
        },
      },
    ]);

    const logAgg = await MessageLog.aggregate([
      { $match: { campaignId: campaign._id } },
      { $group: { _id: '$status', count: { $sum: 1 } } },
    ]);

    let sentGroupCount = 0;
    let sentConverted = 0;
    let holdoutGroupCount = 0;
    let holdoutConverted = 0;

    for (const row of statusAgg) {
      if (row._id === 'SENT' || row._id === 'DELIVERED' || row._id === 'READ') {
        sentGroupCount += row.count;
        sentConverted += row.converted;
      } else if (row._id === 'HOLDOUT') {
        holdoutGroupCount += row.count;
        holdoutConverted += row.converted;
      }
    }

    const totalConversions = sentConverted + holdoutConverted;
    const sentRate = sentGroupCount > 0 ? sentConverted / sentGroupCount : 0;
    const holdoutRate = holdoutGroupCount > 0 ? holdoutConverted / holdoutGroupCount : 0;
    const upliftPercent =
      totalConversions >= 30 && holdoutGroupCount > 0
        ? Number(((sentRate - holdoutRate) * 100).toFixed(2))
        : null;

    res.json({
      campaign,
      recipients,
      deliveryBreakdown: statusAgg,
      messageLogStatus: logAgg,
      holdoutComparison: {
        sentGroupCount,
        sentConverted,
        holdoutGroupCount,
        holdoutConverted,
        totalConversions,
        upliftPercent,
        minConversionsForUplift: 30,
      },
    });
  } catch (err) {
    console.error('[getCampaignStats] Error:', err);
    res.status(500).json({ error: 'Failed to load campaign stats' });
  }
};
