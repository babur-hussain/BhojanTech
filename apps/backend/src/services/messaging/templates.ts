import {
  IMessageTemplateLanguage,
  MessageTemplate,
  TemplateCategory,
  TemplateStatus,
} from '../../models/MessageTemplate';
import { SupportedLanguage } from '../../models/MessagingSettings';
import { fetchLoomiFlowTemplates, findActiveLoomiFlowIntegration } from '../whatsappService';
import { AppError } from '../../utils/AppError';
import { renderTemplateVariables } from './rules';

export interface PlatformTemplateDefault {
  key: string;
  name: string;
  category: TemplateCategory;
  languages: IMessageTemplateLanguage[];
}

/**
 * Built-in template library in code (zero DB migration needed).
 * UTILITY templates strictly contain informational account notices without promotional copy.
 * MARKETING templates carry explicit opt-out button / footer support.
 */
export const PLATFORM_DEFAULT_TEMPLATES: PlatformTemplateDefault[] = [
  {
    key: 'WELCOME',
    name: 'Welcome & Rewards Introduction',
    category: 'MARKETING',
    languages: [
      {
        lang: 'en',
        metaTemplateName: 'bhojantech_welcome_en',
        bodyPreview:
          'Welcome to {{1}}, {{2}}! Your rewards profile is ready. Check your balance and special offers here: {{3}}',
        variables: [
          { index: 1, source: 'restaurantName' },
          { index: 2, source: 'firstName' },
          { index: 3, source: 'link' },
        ],
        buttons: [
          { type: 'URL', text: 'Unsubscribe', urlTemplate: '{{1}}' },
        ],
        status: 'DRAFT',
      },
      {
        lang: 'hi',
        metaTemplateName: 'bhojantech_welcome_hi',
        bodyPreview:
          '{{1}} में आपका स्वागत है, {{2}}! आपका रिवॉर्ड्स प्रोफ़ाइल तैयार है। बैलेंस और ऑफ़र देखें: {{3}}',
        variables: [
          { index: 1, source: 'restaurantName' },
          { index: 2, source: 'firstName' },
          { index: 3, source: 'link' },
        ],
        buttons: [{ type: 'URL', text: 'सदस्यता समाप्त करें', urlTemplate: '{{1}}' }],
        status: 'DRAFT',
      },
    ],
  },
  {
    key: 'POINTS_EARNED',
    name: 'Points Earned Confirmation',
    category: 'UTILITY',
    languages: [
      {
        lang: 'en',
        metaTemplateName: 'bhojantech_points_earned_en',
        bodyPreview:
          'Hi {{1}}, {{2}} loyalty points were added to your account at {{3}}. Current balance: {{4}} points.',
        variables: [
          { index: 1, source: 'firstName' },
          { index: 2, source: 'points' },
          { index: 3, source: 'restaurantName' },
          { index: 4, source: 'newBalance' },
        ],
        buttons: [],
        status: 'DRAFT',
      },
      {
        lang: 'hi',
        metaTemplateName: 'bhojantech_points_earned_hi',
        bodyPreview:
          'नमस्ते {{1}}, {{3}} पर आपके खाते में {{2}} लॉयल्टी पॉइंट्स जोड़े गए हैं। वर्तमान बैलेंस: {{4}} पॉइंट्स।',
        variables: [
          { index: 1, source: 'firstName' },
          { index: 2, source: 'points' },
          { index: 3, source: 'restaurantName' },
          { index: 4, source: 'newBalance' },
        ],
        buttons: [],
        status: 'DRAFT',
      },
    ],
  },
  {
    key: 'POINTS_EXPIRING',
    name: 'Points Expiring Notice',
    category: 'UTILITY',
    languages: [
      {
        lang: 'en',
        metaTemplateName: 'bhojantech_points_expiring_en',
        bodyPreview:
          'Hi {{1}}, {{2}} loyalty points in your {{3}} account are scheduled to expire on {{4}}.',
        variables: [
          { index: 1, source: 'firstName' },
          { index: 2, source: 'points' },
          { index: 3, source: 'restaurantName' },
          { index: 4, source: 'expiryDate' },
        ],
        buttons: [],
        status: 'DRAFT',
      },
      {
        lang: 'hi',
        metaTemplateName: 'bhojantech_points_expiring_hi',
        bodyPreview:
          'नमस्ते {{1}}, आपके {{3}} खाते के {{2}} लॉयल्टी पॉइंट्स {{4}} को समाप्त होने वाले हैं।',
        variables: [
          { index: 1, source: 'firstName' },
          { index: 2, source: 'points' },
          { index: 3, source: 'restaurantName' },
          { index: 4, source: 'expiryDate' },
        ],
        buttons: [],
        status: 'DRAFT',
      },
    ],
  },
  {
    key: 'VOUCHER_EXPIRING',
    name: 'Voucher Expiring Notice',
    category: 'UTILITY',
    languages: [
      {
        lang: 'en',
        metaTemplateName: 'bhojantech_voucher_expiring_en',
        bodyPreview:
          'Hi {{1}}, your voucher "{{2}}" ({{3}}) at {{4}} expires on {{5}}.',
        variables: [
          { index: 1, source: 'firstName' },
          { index: 2, source: 'voucherName' },
          { index: 3, source: 'code' },
          { index: 4, source: 'restaurantName' },
          { index: 5, source: 'expiryDate' },
        ],
        buttons: [],
        status: 'DRAFT',
      },
      {
        lang: 'hi',
        metaTemplateName: 'bhojantech_voucher_expiring_hi',
        bodyPreview:
          'नमस्ते {{1}}, {{4}} पर आपका वाउचर "{{2}}" ({{3}}) {{5}} को समाप्त हो जाएगा।',
        variables: [
          { index: 1, source: 'firstName' },
          { index: 2, source: 'voucherName' },
          { index: 3, source: 'code' },
          { index: 4, source: 'restaurantName' },
          { index: 5, source: 'expiryDate' },
        ],
        buttons: [],
        status: 'DRAFT',
      },
    ],
  },
  {
    key: 'STAMP_CARD_COMPLETED',
    name: 'Stamp Card Completed Notice',
    category: 'UTILITY',
    languages: [
      {
        lang: 'en',
        metaTemplateName: 'bhojantech_stamp_completed_en',
        bodyPreview:
          'Hi {{1}}, you completed your stamp card at {{2}}. Voucher code {{3}} is now active in your account.',
        variables: [
          { index: 1, source: 'firstName' },
          { index: 2, source: 'restaurantName' },
          { index: 3, source: 'code' },
        ],
        buttons: [],
        status: 'DRAFT',
      },
      {
        lang: 'hi',
        metaTemplateName: 'bhojantech_stamp_completed_hi',
        bodyPreview:
          'नमस्ते {{1}}, आपने {{2}} पर अपना स्टैम्प कार्ड पूरा कर लिया है। वाउचर कोड {{3}} आपके खाते में सक्रिय है।',
        variables: [
          { index: 1, source: 'firstName' },
          { index: 2, source: 'restaurantName' },
          { index: 3, source: 'code' },
        ],
        buttons: [],
        status: 'DRAFT',
      },
    ],
  },
  {
    key: 'TIER_UPGRADED',
    name: 'Tier Upgrade Notice',
    category: 'UTILITY',
    languages: [
      {
        lang: 'en',
        metaTemplateName: 'bhojantech_tier_upgraded_en',
        bodyPreview:
          'Hi {{1}}, your loyalty tier at {{2}} has been updated to {{3}}.',
        variables: [
          { index: 1, source: 'firstName' },
          { index: 2, source: 'restaurantName' },
          { index: 3, source: 'tier' },
        ],
        buttons: [],
        status: 'DRAFT',
      },
      {
        lang: 'hi',
        metaTemplateName: 'bhojantech_tier_upgraded_hi',
        bodyPreview:
          'नमस्ते {{1}}, {{2}} में आपका लॉयल्टी टियर अब {{3}} हो गया है।',
        variables: [
          { index: 1, source: 'firstName' },
          { index: 2, source: 'restaurantName' },
          { index: 3, source: 'tier' },
        ],
        buttons: [],
        status: 'DRAFT',
      },
    ],
  },
  {
    key: 'BIRTHDAY_OFFER',
    name: 'Birthday Celebration Offer',
    category: 'MARKETING',
    languages: [
      {
        lang: 'en',
        metaTemplateName: 'bhojantech_birthday_offer_en',
        bodyPreview:
          'Happy Birthday {{1}}! Celebrate with {{2}} — enjoy reward {{3}} on your next visit. Opt out: {{4}}',
        variables: [
          { index: 1, source: 'firstName' },
          { index: 2, source: 'restaurantName' },
          { index: 3, source: 'voucherName' },
          { index: 4, source: 'link' },
        ],
        buttons: [{ type: 'URL', text: 'Unsubscribe', urlTemplate: '{{1}}' }],
        status: 'DRAFT',
      },
      {
        lang: 'hi',
        metaTemplateName: 'bhojantech_birthday_offer_hi',
        bodyPreview:
          'जन्मदिन मुबारक {{1}}! {{2}} के साथ जश्न मनाएं — अपनी अगली विज़िट पर {{3}} का आनंद लें। सदस्यता रोकें: {{4}}',
        variables: [
          { index: 1, source: 'firstName' },
          { index: 2, source: 'restaurantName' },
          { index: 3, source: 'voucherName' },
          { index: 4, source: 'link' },
        ],
        buttons: [{ type: 'URL', text: 'सदस्यता समाप्त करें', urlTemplate: '{{1}}' }],
        status: 'DRAFT',
      },
    ],
  },
  {
    key: 'WINBACK',
    name: 'Customer Win-Back Offer',
    category: 'MARKETING',
    languages: [
      {
        lang: 'en',
        metaTemplateName: 'bhojantech_winback_en',
        bodyPreview:
          'Hi {{1}}, we miss you at {{2}}! Use code {{3}} for {{4}} on your next order. Manage preferences: {{5}}',
        variables: [
          { index: 1, source: 'firstName' },
          { index: 2, source: 'restaurantName' },
          { index: 3, source: 'code' },
          { index: 4, source: 'voucherName' },
          { index: 5, source: 'link' },
        ],
        buttons: [{ type: 'URL', text: 'Unsubscribe', urlTemplate: '{{1}}' }],
        status: 'DRAFT',
      },
      {
        lang: 'hi',
        metaTemplateName: 'bhojantech_winback_hi',
        bodyPreview:
          'नमस्ते {{1}}, {{2}} में हमें आपकी याद आ रही है! अगले ऑर्डर पर {{4}} के लिए कोड {{3}} उपयोग करें। प्राथमिकताएं: {{5}}',
        variables: [
          { index: 1, source: 'firstName' },
          { index: 2, source: 'restaurantName' },
          { index: 3, source: 'code' },
          { index: 4, source: 'voucherName' },
          { index: 5, source: 'link' },
        ],
        buttons: [{ type: 'URL', text: 'सदस्यता समाप्त करें', urlTemplate: '{{1}}' }],
        status: 'DRAFT',
      },
    ],
  },
  {
    key: 'WALLET_BONUS_EXPIRING',
    name: 'Wallet Bonus Expiring Notice',
    category: 'UTILITY',
    languages: [
      {
        lang: 'en',
        metaTemplateName: 'bhojantech_wallet_bonus_expiring_en',
        bodyPreview:
          'Hi {{1}}, bonus wallet credit of Rs {{2}} at {{3}} expires on {{4}}.',
        variables: [
          { index: 1, source: 'firstName' },
          { index: 2, source: 'amount' },
          { index: 3, source: 'restaurantName' },
          { index: 4, source: 'expiryDate' },
        ],
        buttons: [],
        status: 'DRAFT',
      },
      {
        lang: 'hi',
        metaTemplateName: 'bhojantech_wallet_bonus_expiring_hi',
        bodyPreview:
          'नमस्ते {{1}}, {{3}} वॉलेट में ₹{{2}} का बोनस क्रेडिट {{4}} को समाप्त हो रहा है।',
        variables: [
          { index: 1, source: 'firstName' },
          { index: 2, source: 'amount' },
          { index: 3, source: 'restaurantName' },
          { index: 4, source: 'expiryDate' },
        ],
        buttons: [],
        status: 'DRAFT',
      },
    ],
  },
  {
    key: 'WALLET_TOPUP_CONFIRMED',
    name: 'Wallet Top-Up Confirmation',
    category: 'UTILITY',
    languages: [
      {
        lang: 'en',
        metaTemplateName: 'bhojantech_wallet_topup_en',
        bodyPreview:
          'Hi {{1}}, Rs {{2}} top-up to your {{3}} wallet is confirmed. Available balance: Rs {{4}}.',
        variables: [
          { index: 1, source: 'firstName' },
          { index: 2, source: 'amount' },
          { index: 3, source: 'restaurantName' },
          { index: 4, source: 'newBalance' },
        ],
        buttons: [],
        status: 'DRAFT',
      },
      {
        lang: 'hi',
        metaTemplateName: 'bhojantech_wallet_topup_hi',
        bodyPreview:
          'नमस्ते {{1}}, आपके {{3}} वॉलेट में ₹{{2}} का टॉप-अप सफल रहा। उपलब्ध बैलेंस: ₹{{4}}।',
        variables: [
          { index: 1, source: 'firstName' },
          { index: 2, source: 'amount' },
          { index: 3, source: 'restaurantName' },
          { index: 4, source: 'newBalance' },
        ],
        buttons: [],
        status: 'DRAFT',
      },
    ],
  },
  {
    key: 'REFERRAL_REWARDED',
    name: 'Referral Reward Credited',
    category: 'UTILITY',
    languages: [
      {
        lang: 'en',
        metaTemplateName: 'bhojantech_referral_rewarded_en',
        bodyPreview:
          'Hi {{1}}, {{2}} referral bonus points were credited to your {{3}} account.',
        variables: [
          { index: 1, source: 'firstName' },
          { index: 2, source: 'points' },
          { index: 3, source: 'restaurantName' },
        ],
        buttons: [],
        status: 'DRAFT',
      },
      {
        lang: 'hi',
        metaTemplateName: 'bhojantech_referral_rewarded_hi',
        bodyPreview:
          'नमस्ते {{1}}, आपके {{3}} खाते में {{2}} रेफ़रल बोनस पॉइंट्स क्रेडिट किए गए हैं।',
        variables: [
          { index: 1, source: 'firstName' },
          { index: 2, source: 'points' },
          { index: 3, source: 'restaurantName' },
        ],
        buttons: [],
        status: 'DRAFT',
      },
    ],
  },
  {
    key: 'CAMPAIGN_GENERIC',
    name: 'Promotional Campaign Template',
    category: 'MARKETING',
    languages: [
      {
        lang: 'en',
        metaTemplateName: 'bhojantech_campaign_offer_en',
        bodyPreview:
          'Hi {{1}}, {{2}} has an offer for you: {{3}} (valid until {{4}}). Manage preferences: {{5}}',
        variables: [
          { index: 1, source: 'firstName' },
          { index: 2, source: 'restaurantName' },
          { index: 3, source: 'offerText' },
          { index: 4, source: 'expiryDate' },
          { index: 5, source: 'link' },
        ],
        buttons: [{ type: 'URL', text: 'Unsubscribe', urlTemplate: '{{1}}' }],
        status: 'DRAFT',
      },
      {
        lang: 'hi',
        metaTemplateName: 'bhojantech_campaign_offer_hi',
        bodyPreview:
          'नमस्ते {{1}}, {{2}} की ओर से आपके लिए ऑफ़र: {{3}} ({{4}} तक मान्य)। प्राथमिकताएं: {{5}}',
        variables: [
          { index: 1, source: 'firstName' },
          { index: 2, source: 'restaurantName' },
          { index: 3, source: 'offerText' },
          { index: 4, source: 'expiryDate' },
          { index: 5, source: 'link' },
        ],
        buttons: [{ type: 'URL', text: 'सदस्यता समाप्त करें', urlTemplate: '{{1}}' }],
        status: 'DRAFT',
      },
    ],
  },
];

export const SAMPLE_TEMPLATE_CONTEXT: Record<string, string> = {
  firstName: 'Aarav',
  restaurantName: 'Spice Villa',
  points: '150',
  newBalance: '450',
  expiryDate: '31 Dec 2026',
  voucherName: 'Complimentary Dessert',
  code: 'SV2026AB',
  tier: 'GOLD',
  amount: '500',
  offerText: '20% off weekend dinner',
  programName: 'Loyalty Club',
  link: `${(process.env.CUSTOMER_WEB_URL || process.env.CUSTOMER_APP_URL || 'https://order.example.com').replace(/\/+$/, '')}/unsubscribe?token=preview`,
};

function mergeTemplateWithDefault(
  def: PlatformTemplateDefault | undefined,
  override: any | undefined
): PlatformTemplateDefault {
  if (!override && def) {
    return JSON.parse(JSON.stringify(def));
  }
  if (!def && override) {
    return {
      key: override.key,
      name: override.name,
      category: override.category,
      languages: override.languages || [],
    };
  }
  const mergedLangs: IMessageTemplateLanguage[] = [];
  const defLangs = def!.languages || [];
  const ovLangs = override?.languages || [];
  const seen = new Set<string>();

  for (const dl of defLangs) {
    const ov = ovLangs.find((x: any) => x.lang === dl.lang);
    mergedLangs.push(ov ? { ...dl, ...ov } : { ...dl });
    seen.add(dl.lang);
  }
  for (const ol of ovLangs) {
    if (!seen.has(ol.lang)) mergedLangs.push(ol);
  }

  return {
    key: override.key || def!.key,
    name: override.name || def!.name,
    category: override.category || def!.category,
    languages: mergedLangs,
  };
}

export async function listTemplates(restaurantId: string): Promise<PlatformTemplateDefault[]> {
  const overrides = await MessageTemplate.find({ restaurantId }).lean();
  const ovMap = new Map(overrides.map((o) => [o.key, o]));
  const result: PlatformTemplateDefault[] = [];
  const seenKeys = new Set<string>();

  for (const def of PLATFORM_DEFAULT_TEMPLATES) {
    seenKeys.add(def.key);
    result.push(mergeTemplateWithDefault(def, ovMap.get(def.key)));
  }
  for (const ov of overrides) {
    if (!seenKeys.has(ov.key)) {
      result.push(mergeTemplateWithDefault(undefined, ov));
    }
  }
  return result;
}

export async function getMergedTemplate(
  restaurantId: string,
  key: string
): Promise<PlatformTemplateDefault | null> {
  const def = PLATFORM_DEFAULT_TEMPLATES.find((d) => d.key === key);
  const ov = await MessageTemplate.findOne({ restaurantId, key }).lean();
  if (!def && !ov) return null;
  return mergeTemplateWithDefault(def, ov || undefined);
}

export async function upsertTemplateLanguage(params: {
  restaurantId: string;
  key: string;
  name?: string;
  category?: TemplateCategory;
  languageEntry: IMessageTemplateLanguage;
}) {
  const { restaurantId, key, languageEntry } = params;
  const def = PLATFORM_DEFAULT_TEMPLATES.find((d) => d.key === key);
  const current = await getMergedTemplate(restaurantId, key);

  const templateName = params.name || current?.name || def?.name || key;
  const category = params.category || current?.category || def?.category || 'UTILITY';
  const existingLangs = current?.languages ? [...current.languages] : [];
  const idx = existingLangs.findIndex((l) => l.lang === languageEntry.lang);
  if (idx >= 0) {
    existingLangs[idx] = { ...existingLangs[idx], ...languageEntry };
  } else {
    existingLangs.push(languageEntry);
  }

  return MessageTemplate.findOneAndUpdate(
    { restaurantId, key },
    {
      $set: {
        name: templateName,
        category,
        languages: existingLangs,
      },
    },
    { upsert: true, new: true }
  );
}

export async function setTemplateLanguageStatus(params: {
  restaurantId: string;
  key: string;
  lang: SupportedLanguage;
  status: TemplateStatus;
  metaTemplateName?: string;
  rejectionReason?: string;
}) {
  const current = await getMergedTemplate(params.restaurantId, params.key);
  if (!current) throw new AppError('Template not found', 404, 'TEMPLATE_NOT_FOUND');

  const langEntry = current.languages.find((l) => l.lang === params.lang);
  if (!langEntry) throw new AppError('Template language not found', 404, 'TEMPLATE_LANG_NOT_FOUND');

  return upsertTemplateLanguage({
    restaurantId: params.restaurantId,
    key: params.key,
    name: current.name,
    category: current.category,
    languageEntry: {
      ...langEntry,
      status: params.status,
      ...(params.metaTemplateName ? { metaTemplateName: params.metaTemplateName.trim() } : {}),
      ...(params.rejectionReason !== undefined ? { rejectionReason: params.rejectionReason } : {}),
      lastSyncedAt: new Date(),
    },
  });
}

export async function exportTemplateForMeta(
  restaurantId: string,
  key: string,
  lang: SupportedLanguage
) {
  const tpl = await getMergedTemplate(restaurantId, key);
  if (!tpl) throw new AppError('Template not found', 404, 'TEMPLATE_NOT_FOUND');

  const langEntry = tpl.languages.find((l) => l.lang === lang);
  if (!langEntry) throw new AppError('Template language not found', 404, 'TEMPLATE_LANG_NOT_FOUND');

  const sampleValues = renderTemplateVariables(langEntry.variables || [], SAMPLE_TEMPLATE_CONTEXT);
  const metaJson = {
    name: langEntry.metaTemplateName,
    category: tpl.category,
    language: lang === 'hi' ? 'hi' : 'en',
    components: [
      {
        type: 'BODY',
        text: langEntry.bodyPreview,
        example: { body_text: [sampleValues] },
      },
      ...(langEntry.buttons || []).map((b) => ({
        type: 'BUTTONS',
        buttons: [
          b.type === 'URL'
            ? {
                type: 'URL',
                text: b.text,
                url:
                  b.urlTemplate ||
                  `${(process.env.CUSTOMER_WEB_URL || process.env.CUSTOMER_APP_URL || 'https://order.example.com').replace(/\/+$/, '')}/unsubscribe?token={{1}}`,
                example: [SAMPLE_TEMPLATE_CONTEXT.link],
              }
            : { type: 'QUICK_REPLY', text: b.text },
        ],
      })),
    ],
  };

  const copyText = [
    `Template Name: ${langEntry.metaTemplateName}`,
    `Category: ${tpl.category}`,
    `Language: ${lang}`,
    `Body:\n${langEntry.bodyPreview}`,
    `Sample Variables:\n${sampleValues.map((v, i) => `  {{${i + 1}}} = ${v}`).join('\n')}`,
    ...(langEntry.buttons?.length
      ? [`Buttons:\n${langEntry.buttons.map((b) => `  [${b.type}] ${b.text} ${b.urlTemplate || ''}`).join('\n')}`]
      : []),
  ].join('\n\n');

  return { json: metaJson, copyText };
}

function normalizeRemoteTemplateStatus(raw: string | undefined): TemplateStatus {
  const s = String(raw || '').toUpperCase();
  if (s === 'APPROVED') return 'APPROVED';
  if (s === 'REJECTED') return 'REJECTED';
  if (s === 'PAUSED') return 'PAUSED';
  if (s === 'PENDING' || s === 'IN_APPEAL' || s === 'SUBMITTED') return 'SUBMITTED';
  return 'DRAFT';
}

export async function syncTemplatesFromLoomiFlow(restaurantId: string): Promise<{
  syncedCount: number;
  remoteTotal: number;
}> {
  const integration = await findActiveLoomiFlowIntegration(restaurantId);
  if (!integration?.apiKey || !integration?.apiSecret) {
    throw new AppError(
      'Active LoomiFlow integration with API key/secret is required to sync templates',
      400,
      'LOOMIFLOW_NOT_CONFIGURED'
    );
  }

  const remoteRes = await fetchLoomiFlowTemplates(integration.apiKey, integration.apiSecret);
  const remoteList: any[] = Array.isArray(remoteRes)
    ? remoteRes
    : Array.isArray(remoteRes?.templates)
      ? remoteRes.templates
      : Array.isArray(remoteRes?.data)
        ? remoteRes.data
        : [];

  const remoteMap = new Map<string, any>();
  for (const rt of remoteList) {
    const rName = String(rt.name || rt.templateName || '').trim();
    const rLang = String(rt.language || rt.languageCode || 'en').slice(0, 2).toLowerCase();
    if (rName) {
      remoteMap.set(`${rName}:${rLang}`, rt);
      remoteMap.set(rName, rt);
    }
  }

  const allLocal = await listTemplates(restaurantId);
  let syncedCount = 0;

  for (const tpl of allLocal) {
    for (const langEntry of tpl.languages) {
      const match =
        remoteMap.get(`${langEntry.metaTemplateName}:${langEntry.lang}`) ||
        remoteMap.get(langEntry.metaTemplateName);
      if (!match) continue;
      const nextStatus = normalizeRemoteTemplateStatus(match.status);
      await upsertTemplateLanguage({
        restaurantId,
        key: tpl.key,
        name: tpl.name,
        category: tpl.category,
        languageEntry: {
          ...langEntry,
          status: nextStatus,
          rejectionReason: match.rejected_reason || match.rejectionReason || undefined,
          lastSyncedAt: new Date(),
        },
      });
      syncedCount++;
    }
  }

  return { syncedCount, remoteTotal: remoteList.length };
}

/**
 * Resolves an APPROVED template-language pair for sending. Falls back to 'en' if requested
 * language is not approved, and returns null if neither is APPROVED.
 */
export async function resolveSendableTemplate(
  restaurantId: string,
  templateKey: string,
  preferredLang: SupportedLanguage
): Promise<{
  template: PlatformTemplateDefault;
  langEntry: IMessageTemplateLanguage;
} | null> {
  const tpl = await getMergedTemplate(restaurantId, templateKey);
  if (!tpl) return null;

  const exact = tpl.languages.find((l) => l.lang === preferredLang && l.status === 'APPROVED');
  if (exact) return { template: tpl, langEntry: exact };

  if (preferredLang !== 'en') {
    const fallback = tpl.languages.find((l) => l.lang === 'en' && l.status === 'APPROVED');
    if (fallback) return { template: tpl, langEntry: fallback };
  }

  return null;
}
