import crypto from 'crypto';
import type { ConsentChannel, ConsentPurpose } from '../../models/CustomerConsent';
import type { LegacyOptInTreatment, SupportedLanguage } from '../../models/MessagingSettings';
import type { ITemplateVariable, TemplateCategory } from '../../models/MessageTemplate';
import { getISTDateISO, getISTDateParts } from '../../utils/istDate';
import { AppError } from '../../utils/AppError';

export interface CanSendInput {
  purpose: ConsentPurpose;
  channel: ConsentChannel;
  consentState?: Record<string, any> | null;
  legacyFlags?: { smsOptIn?: boolean; whatsappOptIn?: boolean } | null;
  legacyMode: LegacyOptInTreatment;
  suppressed: boolean;
}

export interface CanSendResult {
  allowed: boolean;
  reasonCode:
    | 'ALLOWED'
    | 'ALLOWED_LEGACY'
    | 'SUPPRESSED_CHANNEL'
    | 'CONSENT_WITHDRAWN'
    | 'NO_CONSENT'
    | 'TRANSACTIONAL_WITHDRAWN';
}

/**
 * Pure consent + suppression policy check shared by journeys and campaigns.
 * Suppression always beats consent.
 * In EXPLICIT_ONLY mode, MARKETING and LOYALTY_UPDATES require an explicit GRANTED consent record.
 */
export function canSend(input: CanSendInput): CanSendResult {
  const { purpose, channel, consentState, legacyFlags, legacyMode, suppressed } = input;

  if (suppressed) {
    return { allowed: false, reasonCode: 'SUPPRESSED_CHANNEL' };
  }

  const channelState = consentState?.[channel];
  const explicitStatus = channelState?.[purpose];

  if (purpose === 'TRANSACTIONAL') {
    if (explicitStatus === 'WITHDRAWN') {
      return { allowed: false, reasonCode: 'TRANSACTIONAL_WITHDRAWN' };
    }
    return { allowed: true, reasonCode: 'ALLOWED' };
  }

  if (explicitStatus === 'GRANTED') {
    return { allowed: true, reasonCode: 'ALLOWED' };
  }

  if (explicitStatus === 'WITHDRAWN') {
    return { allowed: false, reasonCode: 'CONSENT_WITHDRAWN' };
  }

  if (legacyMode === 'TREAT_AS_CONSENT') {
    const flag = channel === 'WHATSAPP' ? Boolean(legacyFlags?.whatsappOptIn) : Boolean(legacyFlags?.smsOptIn);
    if (flag) {
      return { allowed: true, reasonCode: 'ALLOWED_LEGACY' };
    }
  }

  return { allowed: false, reasonCode: 'NO_CONSENT' };
}

function parseMinutes(hhmm: string | undefined, fallbackMinutes: number): number {
  if (!hhmm) return fallbackMinutes;
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
  if (!m) return fallbackMinutes;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h < 0 || h > 23 || min < 0 || min > 59) return fallbackMinutes;
  return h * 60 + min;
}

/**
 * Pure IST quiet-hours check supporting midnight-crossing windows (e.g. 21:00 -> 09:00 IST).
 * End boundary is exclusive (at exact end minute, quiet hours have ended).
 */
export function isInQuietHoursIST(
  date: Date,
  quietHours: { start?: string; end?: string }
): boolean {
  const startMin = parseMinutes(quietHours?.start, 21 * 60);
  const endMin = parseMinutes(quietHours?.end, 9 * 60);
  if (startMin === endMin) return false;

  const parts = getISTDateParts(date);
  const curMin = parts.hours * 60 + parts.minutes;

  if (startMin < endMin) {
    return curMin >= startMin && curMin < endMin;
  }
  return curMin >= startMin || curMin < endMin;
}

/**
 * Computes the next UTC Date when IST quiet hours end after `date`.
 * If `date` is NOT in quiet hours, returns `date`.
 */
export function nextQuietHoursEndUTC(
  date: Date,
  quietHours: { start?: string; end?: string }
): Date {
  if (!isInQuietHoursIST(date, quietHours)) return date;

  const startMin = parseMinutes(quietHours?.start, 21 * 60);
  const endMin = parseMinutes(quietHours?.end, 9 * 60);
  const parts = getISTDateParts(date);
  const curMin = parts.hours * 60 + parts.minutes;

  const endHour = Math.floor(endMin / 60);
  const endMinute = endMin % 60;
  const todayIST = getISTDateISO(date);
  const targetDayUTC = new Date(`${todayIST}T${String(endHour).padStart(2, '0')}:${String(endMinute).padStart(2, '0')}:00.000+05:30`);

  // If crossing midnight and currently at evening >= startMin (before 00:00), end is tomorrow IST
  if (startMin > endMin && curMin >= startMin) {
    return new Date(targetDayUTC.getTime() + 24 * 60 * 60 * 1000);
  }
  return targetDayUTC;
}

export function isWithinSendWindow(
  scheduledFor: Date,
  sendWindowHours: number,
  now: Date
): boolean {
  const maxAgeMs = Math.max(1, sendWindowHours) * 3600_000;
  return now.getTime() - scheduledFor.getTime() <= maxAgeMs;
}

/**
 * Deterministic MARKETING holdout bucket in [0, 99] from hash(customerId:journeyId).
 */
export function isInHoldout(
  customerId: string,
  journeyId: string,
  holdoutPercent: number
): boolean {
  const pct = Math.max(0, Math.min(100, Number(holdoutPercent || 0)));
  if (pct <= 0) return false;
  if (pct >= 100) return true;

  const digest = crypto
    .createHash('sha256')
    .update(`${customerId}:${journeyId}`)
    .digest();
  const bucket = digest.readUInt32BE(0) % 100;
  return bucket < pct;
}

export interface FrequencyCapConfig {
  maxMarketingPerWeek: number;
  maxPromotionalAndUpdatesPerDay: number;
  minGapHours: number;
}

export interface RecentSendRecord {
  category: TemplateCategory;
  at: Date;
}

export function checkFrequencyCap(params: {
  category: TemplateCategory;
  recentSends: RecentSendRecord[];
  frequencyCap: FrequencyCapConfig;
  now: Date;
}): { allowed: boolean; reasonCode: 'ALLOWED' | 'CAP_MIN_GAP' | 'CAP_DAILY_REACHED' | 'CAP_WEEKLY_MARKETING_REACHED' } {
  const { category, recentSends, frequencyCap, now } = params;
  const nowMs = now.getTime();
  const gapMs = Math.max(0, frequencyCap.minGapHours) * 3600_000;
  const dayMs = 24 * 3600_000;
  const weekMs = 7 * dayMs;

  if (gapMs > 0) {
    const tooRecent = recentSends.some((s) => nowMs - s.at.getTime() < gapMs);
    if (tooRecent) {
      return { allowed: false, reasonCode: 'CAP_MIN_GAP' };
    }
  }

  const last24hCount = recentSends.filter((s) => nowMs - s.at.getTime() < dayMs).length;
  if (last24hCount >= frequencyCap.maxPromotionalAndUpdatesPerDay) {
    return { allowed: false, reasonCode: 'CAP_DAILY_REACHED' };
  }

  if (category === 'MARKETING') {
    const last7dMarketing = recentSends.filter(
      (s) => s.category === 'MARKETING' && nowMs - s.at.getTime() < weekMs
    ).length;
    if (last7dMarketing >= frequencyCap.maxMarketingPerWeek) {
      return { allowed: false, reasonCode: 'CAP_WEEKLY_MARKETING_REACHED' };
    }
  }

  return { allowed: true, reasonCode: 'ALLOWED' };
}

export function arbitratePriority<T extends { priority: number }>(items: T[]): T[] {
  return [...items].sort((a, b) => (b.priority || 0) - (a.priority || 0));
}

export function resolveCustomerLanguage(
  customerPreferred?: string | null,
  restaurantDefault?: string | null
): SupportedLanguage {
  if (customerPreferred === 'hi' || customerPreferred === 'en') return customerPreferred;
  if (restaurantDefault === 'hi' || restaurantDefault === 'en') return restaurantDefault;
  return 'en';
}

/**
 * Meta Cloud API variable hygiene:
 * - No newlines or tabs
 * - Collapse 4+ consecutive spaces to single space
 * - Trim and enforce max length (default 1024 chars per Meta limit)
 */
export function sanitizeTemplateVar(value: unknown, maxLen = 1024): string {
  const str = String(value ?? '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/ {4,}/g, ' ')
    .trim();
  return str.slice(0, maxLen).trim();
}

export function renderTemplateVariables(
  variables: ITemplateVariable[],
  context: Record<string, unknown>
): string[] {
  const sorted = [...(variables || [])].sort((a, b) => a.index - b.index);
  return sorted.map((v) => {
    const raw = context[v.source];
    const clean = sanitizeTemplateVar(raw);
    if (!clean) {
      throw new AppError(
        `Template variable #${v.index} (${v.source}) cannot be empty`,
        400,
        'EMPTY_TEMPLATE_VARIABLE'
      );
    }
    return clean;
  });
}

export function buildOccurrenceKey(
  journeyKey: string,
  event: Record<string, any>
): string {
  const dStr = getISTDateISO(new Date(event?.at || Date.now()));
  switch (journeyKey) {
    case 'WELCOME':
      return `welcome:${event.customerId || 'cust'}`;
    case 'POINTS_EARNED':
      return `points:${event.orderId || event.eventId || dStr}`;
    case 'POINTS_EXPIRING':
      return `points_exp:${event.soonestExpiry || dStr}`;
    case 'VOUCHER_EXPIRING':
      return `voucher_exp:${event.voucherId || event.code || dStr}`;
    case 'STAMP_CARD_COMPLETED':
      return `stamp_done:${event.cardId || event.programId || dStr}`;
    case 'TIER_UPGRADED':
      return `tier_up:${event.to || 'TIER'}:${dStr}`;
    case 'BIRTHDAY':
      return `birthday:${event.occurrenceKey || dStr.slice(0, 4)}`;
    case 'WALLET_BONUS_EXPIRING':
      return `wbonus_exp:${event.lotId || dStr}`;
    case 'WALLET_TOPUP_CONFIRMED':
      return `wtopup:${event.topupId || dStr}`;
    case 'REFERRAL_REWARDED':
      return `ref:${event.refereeId || dStr}`;
    default:
      if (journeyKey.startsWith('WINBACK_') && event.lastVisitDate) {
        const lastStr = getISTDateISO(new Date(event.lastVisitDate));
        return `winback:${journeyKey}:${lastStr}`;
      }
      return `${journeyKey}:${event.orderId || event.eventId || dStr}`;
  }
}

export interface MappedMessagingError {
  category: 'TRANSIENT' | 'PERMANENT' | 'UNKNOWN';
  normalizedCode: string;
  shouldTripBounceSuppression: boolean;
  userFriendlyReason: string;
}

/**
 * Error-code mapping table for Meta Cloud API / LoomiFlow failures.
 * Note: Verify numeric Meta codes against current Meta WhatsApp Cloud API documentation before relying on exact numbers in production.
 */
export const META_ERROR_CODE_MAP: Record<string, Omit<MappedMessagingError, 'normalizedCode'>> = {
  // Invalid / unreachable number
  '131026': {
    category: 'PERMANENT',
    shouldTripBounceSuppression: true,
    userFriendlyReason: 'Recipient phone number is not registered on WhatsApp or is undeliverable.',
  },
  '131000': {
    category: 'TRANSIENT',
    shouldTripBounceSuppression: false,
    userFriendlyReason: 'Temporary WhatsApp upstream error.',
  },
  // Template not found / rejected / parameter mismatch
  '132000': {
    category: 'PERMANENT',
    shouldTripBounceSuppression: false,
    userFriendlyReason: 'Template parameter count mismatch with Meta template definition.',
  },
  '132001': {
    category: 'PERMANENT',
    shouldTripBounceSuppression: false,
    userFriendlyReason: 'Template does not exist or is not approved in the target language.',
  },
  '132012': {
    category: 'PERMANENT',
    shouldTripBounceSuppression: false,
    userFriendlyReason: 'Template parameter format mismatch (e.g. newline/tab/length limit).',
  },
  // Outside 24h customer care window for non-template sends
  '131047': {
    category: 'PERMANENT',
    shouldTripBounceSuppression: false,
    userFriendlyReason: 'Re-engagement message sent outside 24h window without approved template.',
  },
  // Rate limits
  '130429': {
    category: 'TRANSIENT',
    shouldTripBounceSuppression: false,
    userFriendlyReason: 'Meta Cloud API throughput limit reached; retrying automatically.',
  },
  '131056': {
    category: 'TRANSIENT',
    shouldTripBounceSuppression: false,
    userFriendlyReason: 'Pair rate limit (too many messages to same recipient quickly); retrying.',
  },
  // Engagement / ecosystem health limits
  '131049': {
    category: 'PERMANENT',
    shouldTripBounceSuppression: false,
    userFriendlyReason: 'Meta healthy ecosystem cap blocked this marketing message.',
  },
  CIRCUIT_OPEN: {
    category: 'TRANSIENT',
    shouldTripBounceSuppression: false,
    userFriendlyReason: 'LoomiFlow circuit breaker is open; retrying automatically.',
  },
  HTTP_5XX: {
    category: 'TRANSIENT',
    shouldTripBounceSuppression: false,
    userFriendlyReason: 'Upstream gateway returned 5xx; retrying automatically.',
  },
  INVALID_NUMBER: {
    category: 'PERMANENT',
    shouldTripBounceSuppression: true,
    userFriendlyReason: 'Phone number format is invalid or unreachable.',
  },
};

export function mapMessagingError(
  rawCode?: string | null,
  rawMessage?: string | null
): MappedMessagingError {
  const code = String(rawCode || '').trim();
  const msg = String(rawMessage || '').toLowerCase();

  if (code && META_ERROR_CODE_MAP[code]) {
    return { normalizedCode: code, ...META_ERROR_CODE_MAP[code] };
  }

  if (msg.includes('circuit open')) {
    return { normalizedCode: 'CIRCUIT_OPEN', ...META_ERROR_CODE_MAP.CIRCUIT_OPEN };
  }
  if (msg.includes('rate limit') || msg.includes('429') || msg.includes('too many')) {
    return { normalizedCode: '130429', ...META_ERROR_CODE_MAP['130429'] };
  }
  if (msg.includes('502') || msg.includes('503') || msg.includes('504') || msg.includes('500') || msg.includes('timeout')) {
    return { normalizedCode: 'HTTP_5XX', ...META_ERROR_CODE_MAP.HTTP_5XX };
  }
  if (msg.includes('not on whatsapp') || msg.includes('undeliverable') || msg.includes('invalid number')) {
    return { normalizedCode: '131026', ...META_ERROR_CODE_MAP['131026'] };
  }
  if (msg.includes('template') && (msg.includes('not found') || msg.includes('param'))) {
    return { normalizedCode: '132001', ...META_ERROR_CODE_MAP['132001'] };
  }

  return {
    normalizedCode: code || 'UNKNOWN_ERROR',
    category: 'UNKNOWN',
    shouldTripBounceSuppression: false,
    userFriendlyReason: rawMessage || 'Unknown delivery failure',
  };
}
