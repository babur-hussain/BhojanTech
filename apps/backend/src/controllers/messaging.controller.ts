import { Response } from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import { AuthRequest } from '../middleware/auth.middleware';
import { User } from '../models/User';
import { Customer } from '../models/Customer';
import { CustomerConsent } from '../models/CustomerConsent';
import { MessageSuppression } from '../models/MessageSuppression';
import { MessageLog } from '../models/MessageLog';
import { JourneyEnrollment } from '../models/JourneyEnrollment';
import { LoyaltyIncident } from '../models/LoyaltyIncident';
import { getISTDateISO } from '../utils/istDate';
import { maskPhoneNumber, sanitizeSpreadsheetCell } from '../utils/security';
import { AppError } from '../utils/AppError';
import { resolveBranchActivityRefs, resolveScopedBranchFilter } from '../utils/branchScope';
import {
  BUILT_IN_JOURNEYS,
  exportTemplateForMeta,
  getOrInitMessagingSettings,
  getWhatsAppSender,
  isJourneysKillSwitchEnabled,
  listMergedJourneys,
  listTemplates,
  previewJourney,
  renderTemplateVariables,
  resolveSendableTemplate,
  setTemplateLanguageStatus,
  syncTemplatesFromLoomiFlow,
  updateJourney,
  updateMessagingSettings,
  upsertTemplateLanguage,
} from '../services/messaging';

const settingsUpdateSchema = z.object({
  messagingEnabled: z.boolean().optional(),
  messagingPaused: z.boolean().optional(),
  defaultLanguage: z.enum(['en', 'hi']).optional(),
  quietHours: z
    .object({
      start: z.string().regex(/^\d{2}:\d{2}$/, 'quietHours.start must be HH:mm'),
      end: z.string().regex(/^\d{2}:\d{2}$/, 'quietHours.end must be HH:mm'),
    })
    .optional(),
  frequencyCap: z
    .object({
      maxMarketingPerWeek: z.number().int().min(0).max(50),
      maxPromotionalAndUpdatesPerDay: z.number().int().min(0).max(50),
      minGapHours: z.number().min(0).max(168),
    })
    .optional(),
  dailySendCapPerRestaurant: z.number().int().min(1).max(100000).optional(),
  monthlyBudgetINR: z.number().min(0).nullable().optional(),
  costRatesINR: z
    .object({
      MARKETING: z.number().min(0),
      UTILITY: z.number().min(0),
    })
    .optional(),
  autoPauseOnBudget: z.boolean().optional(),
  attributionWindowDays: z.number().int().min(1).max(90).optional(),
  defaultHoldoutPercent: z.number().min(0).max(50).optional(),
  optOutKeywords: z.array(z.string().min(1).max(40)).optional(),
  optInKeywords: z.array(z.string().min(1).max(40)).optional(),
  legacyOptInTreatment: z.enum(['EXPLICIT_ONLY', 'TREAT_AS_CONSENT']).optional(),
  legacyOptInAckConfirmed: z.boolean().optional(),
  consentNotice: z
    .object({
      version: z.string().min(1).max(32),
      en: z.string().min(5).max(1000),
      hi: z.string().min(5).max(1000),
    })
    .optional(),
  unsubscribeBaseUrl: z.string().url().optional().or(z.literal('')).or(z.null()),
});

export const getSettings = async (req: AuthRequest, res: Response) => {
  try {
    const restaurantId = req.user!.restaurantId!.toString();
    const settings = await getOrInitMessagingSettings(restaurantId);
    res.json({
      settings,
      killSwitchEnabled: isJourneysKillSwitchEnabled(),
    });
  } catch (err: any) {
    res.status(500).json({ error: 'Failed to process messaging request' });
  }
};

export const putSettings = async (req: AuthRequest, res: Response) => {
  try {
    const parsed = settingsUpdateSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Invalid messaging settings payload',
        issues: parsed.error.issues,
      });
    }

    const restaurantId = req.user!.restaurantId!.toString();
    const payload: any = { ...parsed.data };
    if (payload.unsubscribeBaseUrl === '' || payload.unsubscribeBaseUrl === null) {
      payload.unsubscribeBaseUrl = undefined;
    }

    const updated = await updateMessagingSettings(
      restaurantId,
      payload,
      req.user!.userId.toString()
    );
    res.json({
      settings: updated,
      killSwitchEnabled: isJourneysKillSwitchEnabled(),
    });
  } catch (err: any) {
    res.status(err.statusCode || 500).json({ error: err.message });
  }
};

export const getTemplates = async (req: AuthRequest, res: Response) => {
  try {
    const restaurantId = req.user!.restaurantId!.toString();
    const templates = await listTemplates(restaurantId);
    res.json({ templates });
  } catch (err: any) {
    res.status(500).json({ error: 'Failed to process messaging request' });
  }
};

export const putTemplate = async (req: AuthRequest, res: Response) => {
  try {
    const restaurantId = req.user!.restaurantId!.toString();
    const { key } = req.params;
    const { name, category, languageEntry } = req.body;
    if (!languageEntry?.lang || !languageEntry?.metaTemplateName) {
      return res.status(400).json({ error: 'languageEntry with lang and metaTemplateName is required' });
    }
    const updated = await upsertTemplateLanguage({
      restaurantId,
      key,
      name,
      category,
      languageEntry,
    });
    res.json({ template: updated });
  } catch (err: any) {
    res.status(err.statusCode || 500).json({ error: err.message });
  }
};

export const getTemplateExportForMeta = async (req: AuthRequest, res: Response) => {
  try {
    const restaurantId = req.user!.restaurantId!.toString();
    const { key } = req.params;
    const lang = req.query.lang === 'hi' ? 'hi' : 'en';
    const data = await exportTemplateForMeta(restaurantId, key, lang);
    res.json(data);
  } catch (err: any) {
    res.status(err.statusCode || 500).json({ error: err.message });
  }
};

export const postSyncTemplates = async (req: AuthRequest, res: Response) => {
  try {
    const restaurantId = req.user!.restaurantId!.toString();
    const result = await syncTemplatesFromLoomiFlow(restaurantId);
    const templates = await listTemplates(restaurantId);
    res.json({ ...result, templates });
  } catch (err: any) {
    res.status(err.statusCode || 500).json({ error: err.message });
  }
};

export const postMarkTemplateSubmitted = async (req: AuthRequest, res: Response) => {
  try {
    const restaurantId = req.user!.restaurantId!.toString();
    const { key } = req.params;
    const lang = req.body?.lang === 'hi' ? 'hi' : 'en';
    const metaTemplateName = req.body?.metaTemplateName
      ? String(req.body.metaTemplateName).trim()
      : undefined;

    const updated = await setTemplateLanguageStatus({
      restaurantId,
      key,
      lang,
      status: 'SUBMITTED',
      metaTemplateName,
    });
    res.json({ template: updated });
  } catch (err: any) {
    res.status(err.statusCode || 500).json({ error: err.message });
  }
};

export const postMarkTemplateApproved = async (req: AuthRequest, res: Response) => {
  try {
    const restaurantId = req.user!.restaurantId!.toString();
    const { key } = req.params;
    const lang = req.body?.lang === 'hi' ? 'hi' : 'en';
    const metaTemplateName = req.body?.metaTemplateName
      ? String(req.body.metaTemplateName).trim()
      : undefined;

    const updated = await setTemplateLanguageStatus({
      restaurantId,
      key,
      lang,
      status: 'APPROVED',
      metaTemplateName,
    });
    res.json({ template: updated });
  } catch (err: any) {
    res.status(err.statusCode || 500).json({ error: err.message });
  }
};

export const getJourneys = async (req: AuthRequest, res: Response) => {
  try {
    const restaurantId = req.user!.restaurantId!.toString();
    const journeys = await listMergedJourneys(restaurantId);
    res.json({
      journeys,
      killSwitchEnabled: isJourneysKillSwitchEnabled(),
    });
  } catch (err: any) {
    res.status(500).json({ error: 'Failed to process messaging request' });
  }
};

export const putJourney = async (req: AuthRequest, res: Response) => {
  try {
    const restaurantId = req.user!.restaurantId!.toString();
    const { key } = req.params;
    if (!BUILT_IN_JOURNEYS.some((j) => j.key === key)) {
      return res.status(404).json({ error: `Unknown journey: ${key}` });
    }
    const updated = await updateJourney(restaurantId, key, req.body || {});
    res.json({ journey: updated });
  } catch (err: any) {
    res.status(err.statusCode || 500).json({ error: err.message });
  }
};

export const getJourneyPreview = async (req: AuthRequest, res: Response) => {
  try {
    const restaurantId = req.user!.restaurantId!.toString();
    const { key } = req.params;
    if (!BUILT_IN_JOURNEYS.some((j) => j.key === key)) {
      return res.status(404).json({ error: `Unknown journey: ${key}` });
    }
    const preview = await previewJourney(restaurantId, key);
    res.json(preview);
  } catch (err: any) {
    res.status(err.statusCode || 500).json({ error: err.message });
  }
};

/**
 * POST /api/messaging/test-send
 * Rate limited to 5/hour per user; sends ONLY to the acting authenticated user's verified phoneNumber.
 */
export const postTestSend = async (req: AuthRequest, res: Response) => {
  try {
    const restaurantId = req.user!.restaurantId!.toString();
    const templateKey = String(req.body?.templateKey || 'WELCOME').trim();
    const lang = req.body?.lang === 'hi' ? 'hi' : 'en';

    const user = await User.findOne({ _id: req.user!.userId, restaurantId }).select('phoneNumber name').lean();
    if (!user?.phoneNumber) {
      return res.status(400).json({
        error: 'Your user profile must have a verified phoneNumber configured to receive test sends',
      });
    }

    const resolved = await resolveSendableTemplate(restaurantId, templateKey, lang);
    if (!resolved) {
      return res.status(400).json({
        error: `Template "${templateKey}" is not APPROVED for ${lang} or fallback en`,
        code: 'TEMPLATE_NOT_APPROVED',
      });
    }

    const sampleContext = {
      firstName: user.name?.split(' ')[0] || 'Tester',
      restaurantName: 'BhojanTech Test',
      points: 120,
      newBalance: 450,
      expiryDate: getISTDateISO(new Date(Date.now() + 7 * 86400_000)),
      rewardName: 'Free Dessert',
      voucherCode: 'TESTVOUCH',
      couponCode: 'TESTCOUP',
      tier: 'GOLD',
      amount: 500,
      link: 'https://order.bhojantech.in/unsubscribe?token=test',
    };

    const bodyParams = renderTemplateVariables(resolved.langEntry.variables, sampleContext);
    const hasUrlButton = (resolved.langEntry.buttons || []).some((b) => b.type === 'URL');
    const correlationId = `test_${req.user!.userId}_${Date.now()}`;

    const log = await MessageLog.create({
      restaurantId,
      phoneMasked: maskPhoneNumber(user.phoneNumber),
      source: 'TEST',
      refId: correlationId,
      templateKey,
      metaTemplateName: resolved.langEntry.metaTemplateName,
      language: resolved.langEntry.lang,
      category: resolved.template.category,
      channel: 'WHATSAPP',
      status: 'QUEUED',
      estimatedCostINR: 0,
      queuedAt: new Date(),
    });

    const sendRes = await getWhatsAppSender().sendTemplate({
      restaurantId,
      phone: user.phoneNumber,
      templateName: resolved.langEntry.metaTemplateName,
      languageCode: resolved.langEntry.lang,
      bodyParams,
      ...(hasUrlButton ? { buttonUrlParam: 'test' } : {}),
      correlationId,
    });

    if (sendRes.success) {
      await MessageLog.updateOne(
        { _id: log._id },
        { $set: { status: 'SENT', sentAt: new Date(), ...(sendRes.metaMessageId ? { metaMessageId: sendRes.metaMessageId } : {}) } }
      );
      return res.json({
        success: true,
        sentTo: maskPhoneNumber(user.phoneNumber),
        messageLogId: log._id.toString(),
      });
    }

    await MessageLog.updateOne(
      { _id: log._id },
      { $set: { status: 'FAILED', errorCode: sendRes.errorCode || 'TEST_FAILED', errorMessage: sendRes.errorMessage, failedAt: new Date() } }
    );
    return res.status(502).json({
      success: false,
      error: sendRes.errorMessage || 'Test send failed',
      errorCode: sendRes.errorCode,
    });
  } catch (err: any) {
    res.status(err.statusCode || 500).json({ error: err.message });
  }
};

export const getMessageLogs = async (req: AuthRequest, res: Response) => {
  try {
    const scope = await resolveScopedBranchFilter(req);
    const refs = await resolveBranchActivityRefs(scope);
    const restaurantId = scope.restaurantId;
    const { status, channel, journeyKey, source, from, to, format, limit: rawLimit = 50, page = 1 } = req.query;

    const filter: Record<string, any> = { restaurantId };
    if (refs) filter.customerId = { $in: refs.customerIds };
    if (status) filter.status = status;
    if (channel) filter.channel = channel;
    if (journeyKey) filter.journeyKey = journeyKey;
    if (source) filter.source = source;
    if (from || to) {
      filter.createdAt = {};
      if (from) filter.createdAt.$gte = new Date(String(from));
      if (to) filter.createdAt.$lte = new Date(String(to));
    }

    const limit = Math.min(200, Math.max(1, Number(rawLimit) || 50));
    const skip = (Math.max(1, Number(page) || 1) - 1) * limit;

    if (format === 'csv') {
      const rows = await MessageLog.find(filter).sort({ createdAt: -1 }).limit(1000).lean();
      const header = 'createdAt,source,journeyKey,templateKey,channel,language,category,status,phoneMasked,errorCode,estimatedCostINR\n';
      const lines = rows.map((r) =>
        [
          r.createdAt?.toISOString() || '',
          r.source || '',
          r.journeyKey || '',
          r.templateKey || '',
          r.channel || '',
          r.language || '',
          r.category || '',
          r.status || '',
          r.phoneMasked || '',
          r.errorCode || '',
          r.estimatedCostINR ?? 0,
        ]
          .map((v) => `"${sanitizeSpreadsheetCell(v).replace(/"/g, '""')}"`)
          .join(',')
      );
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="message-logs.csv"');
      return res.send(header + lines.join('\n'));
    }

    const [logs, total] = await Promise.all([
      MessageLog.find(filter)
        .populate('customerId', 'name tier segment')
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      MessageLog.countDocuments(filter),
    ]);

    res.json({ logs, total, page: Number(page) || 1, limit });
  } catch (err: any) {
    if (err instanceof AppError) return res.status(err.statusCode).json({ error: err.message });
    res.status(500).json({ error: 'Failed to process messaging request' });
  }
};

export const getEnrollments = async (req: AuthRequest, res: Response) => {
  try {
    const restaurantId = req.user!.restaurantId!.toString();
    const { journeyKey, status, limit: rawLimit = 50, page = 1 } = req.query;
    const filter: Record<string, any> = { restaurantId };
    if (journeyKey) filter.journeyKey = journeyKey;
    if (status) filter.status = status;

    const limit = Math.min(200, Math.max(1, Number(rawLimit) || 50));
    const skip = (Math.max(1, Number(page) || 1) - 1) * limit;

    const [enrollments, total] = await Promise.all([
      JourneyEnrollment.find(filter)
        .populate('customerId', 'name tier segment')
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      JourneyEnrollment.countDocuments(filter),
    ]);

    res.json({ enrollments, total, page: Number(page) || 1, limit });
  } catch (err: any) {
    res.status(500).json({ error: 'Failed to process messaging request' });
  }
};

export const getMessagingOverview = async (req: AuthRequest, res: Response) => {
  try {
    const scope = await resolveScopedBranchFilter(req);
    const refs = await resolveBranchActivityRefs(scope);
    const restaurantId = scope.restaurantId;
    const rangeDays = req.query.range === '7d' ? 7 : req.query.range === '90d' ? 90 : 30;
    const since = new Date(Date.now() - rangeDays * 24 * 60 * 60 * 1000);
    const ridObj = scope.rid;

    const msgMatch: Record<string, any> = { restaurantId: ridObj, createdAt: { $gte: since } };
    const enrollMatch: Record<string, any> = { restaurantId: ridObj, createdAt: { $gte: since } };
    if (refs) {
      msgMatch.customerId = { $in: refs.customerIds };
      enrollMatch.$or = [
        { 'converted.orderId': { $in: refs.orderIds } },
        { customerId: { $in: refs.customerIds } },
      ];
    }

    const [settings, logStatusAgg, journeyPerfAgg, openIncidents, suppressionCounts] =
      await Promise.all([
        getOrInitMessagingSettings(restaurantId),
        MessageLog.aggregate([
          { $match: msgMatch },
          {
            $group: {
              _id: '$status',
              count: { $sum: 1 },
              costINR: { $sum: '$estimatedCostINR' },
            },
          },
        ]),
        JourneyEnrollment.aggregate([
          { $match: enrollMatch },
          {
            $group: {
              _id: { journeyKey: '$journeyKey', status: '$status' },
              count: { $sum: 1 },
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
        ]),
        LoyaltyIncident.countDocuments({
          restaurantId,
          status: 'OPEN',
          kind: { $in: ['MESSAGING_FAILURE_SPIKE', 'MESSAGING_BUDGET_AUTO_PAUSE'] },
        }),
        MessageSuppression.aggregate([
          { $match: { restaurantId: ridObj } },
          { $group: { _id: '$reason', count: { $sum: 1 } } },
        ]),
      ]);

    const statusCounts: Record<string, number> = {
      QUEUED: 0,
      SENT: 0,
      DELIVERED: 0,
      READ: 0,
      FAILED: 0,
    };
    let totalCostINR = 0;
    for (const row of logStatusAgg) {
      statusCounts[row._id] = row.count;
      totalCostINR += Number(row.costINR || 0);
    }

    const totalAttempted =
      statusCounts.SENT + statusCounts.DELIVERED + statusCounts.READ + statusCounts.FAILED;
    const deliveredOrRead = statusCounts.DELIVERED + statusCounts.READ;
    const deliveryRatePercent =
      totalAttempted > 0 ? Number(((deliveredOrRead / totalAttempted) * 100).toFixed(1)) : 0;

    // Group journey performance & calculate uplift (only when >= 30 conversions)
    const perJourneyMap = new Map<
      string,
      {
        journeyKey: string;
        sent: number;
        holdout: number;
        suppressed: number;
        sentConverted: number;
        holdoutConverted: number;
        revenueINR: number;
      }
    >();

    for (const r of journeyPerfAgg) {
      const jk = r._id.journeyKey;
      const st = r._id.status;
      const cur = perJourneyMap.get(jk) || {
        journeyKey: jk,
        sent: 0,
        holdout: 0,
        suppressed: 0,
        sentConverted: 0,
        holdoutConverted: 0,
        revenueINR: 0,
      };
      if (st === 'SENT') {
        cur.sent += r.count;
        cur.sentConverted += r.converted;
        cur.revenueINR += r.revenueINR;
      } else if (st === 'HOLDOUT') {
        cur.holdout += r.count;
        cur.holdoutConverted += r.converted;
      } else if (st === 'SUPPRESSED') {
        cur.suppressed += r.count;
      }
      perJourneyMap.set(jk, cur);
    }

    const perJourney = Array.from(perJourneyMap.values()).map((j) => {
      const totalConversions = j.sentConverted + j.holdoutConverted;
      const sentRate = j.sent > 0 ? j.sentConverted / j.sent : 0;
      const holdoutRate = j.holdout > 0 ? j.holdoutConverted / j.holdout : 0;
      const upliftPercent =
        totalConversions >= 30 && j.holdout > 0
          ? Number(((sentRate - holdoutRate) * 100).toFixed(2))
          : null;
      return { ...j, totalConversions, upliftPercent };
    });

    res.json({
      rangeDays,
      killSwitchEnabled: isJourneysKillSwitchEnabled(),
      messagingEnabled: settings.messagingEnabled,
      messagingPaused: settings.messagingPaused,
      statusCounts,
      deliveryRatePercent,
      totalCostINR: Number(totalCostINR.toFixed(2)),
      monthlyBudgetINR: settings.monthlyBudgetINR,
      openIncidents,
      suppressionCounts,
      perJourney,
    });
  } catch (err: any) {
    if (err instanceof AppError) return res.status(err.statusCode).json({ error: err.message });
    res.status(500).json({ error: 'Failed to process messaging request' });
  }
};

export const getConsentAndSuppressions = async (req: AuthRequest, res: Response) => {
  try {
    const scope = await resolveScopedBranchFilter(req);
    const refs = await resolveBranchActivityRefs(scope);
    const restaurantId = scope.restaurantId;
    const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 50));

    const consentFilter: Record<string, any> = { restaurantId };
    const custBase: Record<string, any> = { restaurantId };
    if (refs) {
      consentFilter.customerId = { $in: refs.customerIds };
      custBase._id = { $in: refs.customerIds };
    }

    const [recentConsents, suppressions, marketingGrantedCount, loyaltyGrantedCount] =
      await Promise.all([
        CustomerConsent.find(consentFilter)
          .populate('customerId', 'name tier')
          .sort({ at: -1 })
          .limit(limit)
          .lean(),
        MessageSuppression.find({ restaurantId }).sort({ at: -1 }).limit(limit).lean(),
        Customer.countDocuments({
          ...custBase,
          'consentState.WHATSAPP.MARKETING': 'GRANTED',
        }),
        Customer.countDocuments({
          ...custBase,
          'consentState.WHATSAPP.LOYALTY_UPDATES': 'GRANTED',
        }),
      ]);

    res.json({
      recentConsents,
      suppressions,
      stats: { marketingGrantedCount, loyaltyGrantedCount, suppressedCount: suppressions.length },
    });
  } catch (err: any) {
    if (err instanceof AppError) return res.status(err.statusCode).json({ error: err.message });
    res.status(500).json({ error: 'Failed to process messaging request' });
  }
};

export const deleteSuppression = async (req: AuthRequest, res: Response) => {
  try {
    const restaurantId = req.user!.restaurantId!.toString();
    const { id } = req.params;
    const deleted = await MessageSuppression.findOneAndDelete({ _id: id, restaurantId });
    if (!deleted) return res.status(404).json({ error: 'Suppression record not found' });
    res.json({ removed: true });
  } catch (err: any) {
    res.status(500).json({ error: 'Failed to process messaging request' });
  }
};

export const postPauseToggle = async (req: AuthRequest, res: Response) => {
  try {
    const restaurantId = req.user!.restaurantId!.toString();
    const paused = Boolean(req.body?.paused);
    const updated = await updateMessagingSettings(
      restaurantId,
      { messagingPaused: paused },
      req.user!.userId.toString()
    );
    res.json({ messagingPaused: updated.messagingPaused });
  } catch (err: any) {
    res.status(500).json({ error: 'Failed to process messaging request' });
  }
};
