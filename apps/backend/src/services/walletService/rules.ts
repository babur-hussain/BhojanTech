import crypto from 'crypto';
import type { IWalletSettings } from '../../models/WalletSettings';

// 31 unambiguous uppercase characters (excludes 0, O, 1, I, L)
export const GIFT_CARD_CHARSET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

export function getMinorScale(doc?: { minorScale?: number | null } | null): 1 | 100 | 1000 {
  return doc?.minorScale === 1 || doc?.minorScale === 1000 ? doc.minorScale : 100;
}

export function toMinorUnits(amount: number, minorScale = 100): number {
  if (!Number.isFinite(amount)) {
    throw new Error('Amount must be a finite number');
  }
  const scale = minorScale === 1 || minorScale === 1000 ? minorScale : 100;
  return Math.round(amount * scale);
}

export function fromMinorUnits(units: number, minorScale = 100): number {
  if (!Number.isFinite(units)) return 0;
  const scale = minorScale === 1 || minorScale === 1000 ? minorScale : 100;
  const dec = scale === 1 ? 0 : scale === 1000 ? 3 : 2;
  return +(Math.round(units) / scale).toFixed(dec);
}

export function inrToPaise(inr: number): number {
  return toMinorUnits(inr, 100);
}

export function paiseToInr(paise: number): number {
  return fromMinorUnits(paise, 100);
}

export function computeCheckChar(payload15: string): string {
  const len = GIFT_CARD_CHARSET.length;
  let sum = 0;
  for (let i = 0; i < payload15.length; i++) {
    const idx = GIFT_CARD_CHARSET.indexOf(payload15[i]);
    if (idx < 0) {
      throw new Error('Invalid character in gift card payload');
    }
    const weight = i % 2 === 0 ? 3 : 7;
    sum += (idx + i + 1) * weight;
  }
  return GIFT_CARD_CHARSET[sum % len];
}

export function generateGiftCardCode(): { raw: string; formatted: string; last4: string } {
  let payload = '';
  for (let i = 0; i < 15; i++) {
    const idx = crypto.randomInt(0, GIFT_CARD_CHARSET.length);
    payload += GIFT_CARD_CHARSET[idx];
  }
  const raw = payload + computeCheckChar(payload);
  return {
    raw,
    formatted: formatGiftCardCode(raw),
    last4: raw.slice(-4),
  };
}

export function formatGiftCardCode(raw16: string): string {
  const clean = normalizeGiftCardCode(raw16);
  return clean.replace(/(.{4})(?=.)/g, '$1-');
}

export function normalizeGiftCardCode(input: string): string {
  return String(input || '')
    .toUpperCase()
    .replace(/[\s-]+/g, '')
    .trim();
}

export function verifyGiftCardCodeSyntax(input: string): boolean {
  const norm = normalizeGiftCardCode(input);
  if (norm.length !== 16) return false;
  for (const ch of norm) {
    if (!GIFT_CARD_CHARSET.includes(ch)) return false;
  }
  const payload = norm.slice(0, 15);
  return computeCheckChar(payload) === norm[15];
}

export function computeGiftCardCodeHash(normalizedOrRawCode: string, secret: string): string {
  const normalized = normalizeGiftCardCode(normalizedOrRawCode);
  return crypto.createHmac('sha256', secret).update(normalized).digest('hex');
}

export function computePlanBonusPaise(params: {
  amountPaise: number;
  plan?: { bonusPaise?: number | null; bonusPercent?: number | null } | null;
}): number {
  const { amountPaise, plan } = params;
  if (!plan || amountPaise <= 0) return 0;
  if (typeof plan.bonusPaise === 'number' && plan.bonusPaise > 0) {
    return Math.round(plan.bonusPaise);
  }
  if (typeof plan.bonusPercent === 'number' && plan.bonusPercent > 0) {
    return Math.round((amountPaise * plan.bonusPercent) / 100);
  }
  return 0;
}

export function validateTopupConstraints(params: {
  amountPaise: number;
  bonusPaise: number;
  currentBalancePaise: number;
  todayCustomerTopupPaise: number;
  todayCounterActorPaise?: number;
  isCounter: boolean;
  isCustomAmount: boolean;
  minorScale?: 1 | 100 | 1000;
  settings: Pick<
    IWalletSettings,
    | 'walletEnabled'
    | 'minTopupINR'
    | 'maxTopupPerTransactionINR'
    | 'maxTopupPerDayINR'
    | 'maxWalletBalanceINR'
    | 'allowCustomTopupAmount'
    | 'maxCounterTopupPerDayINR'
  >;
}): { ok: true } | { ok: false; error: string; code: string } {
  const {
    amountPaise,
    bonusPaise,
    currentBalancePaise,
    todayCustomerTopupPaise,
    todayCounterActorPaise = 0,
    isCounter,
    isCustomAmount,
    minorScale = 100,
    settings,
  } = params;

  if (!settings.walletEnabled) {
    return { ok: false, error: 'Store wallet is currently disabled', code: 'WALLET_DISABLED' };
  }
  if (!Number.isInteger(amountPaise) || amountPaise <= 0) {
    return { ok: false, error: 'Top-up amount must be positive', code: 'INVALID_AMOUNT' };
  }
  if (isCustomAmount && settings.allowCustomTopupAmount === false) {
    return { ok: false, error: 'Custom top-up amounts are disabled; please select a plan', code: 'CUSTOM_TOPUP_DISABLED' };
  }

  const minPaise = toMinorUnits(settings.minTopupINR || 100, minorScale);
  const maxTxPaise = toMinorUnits(settings.maxTopupPerTransactionINR || 10000, minorScale);
  const maxDayPaise = toMinorUnits(settings.maxTopupPerDayINR || 20000, minorScale);
  const maxBalPaise = toMinorUnits(settings.maxWalletBalanceINR || 20000, minorScale);
  const dec = minorScale === 1 ? 0 : minorScale === 1000 ? 3 : 2;

  if (amountPaise < minPaise) {
    return { ok: false, error: `Minimum top-up amount is ${fromMinorUnits(minPaise, minorScale).toFixed(dec)}`, code: 'BELOW_MIN_TOPUP' };
  }
  if (amountPaise > maxTxPaise) {
    return { ok: false, error: `Maximum top-up per transaction is ${fromMinorUnits(maxTxPaise, minorScale).toFixed(dec)}`, code: 'EXCEEDS_MAX_TX_TOPUP' };
  }
  if (todayCustomerTopupPaise + amountPaise > maxDayPaise) {
    return {
      ok: false,
      error: `Daily top-up limit of ${fromMinorUnits(maxDayPaise, minorScale).toFixed(dec)} exceeded`,
      code: 'EXCEEDS_DAILY_TOPUP_LIMIT',
    };
  }
  if (currentBalancePaise + amountPaise + bonusPaise > maxBalPaise) {
    return {
      ok: false,
      error: `Wallet balance cannot exceed maximum limit of ${fromMinorUnits(maxBalPaise, minorScale).toFixed(dec)}`,
      code: 'EXCEEDS_MAX_WALLET_BALANCE',
    };
  }
  if (isCounter) {
    const maxCounterPaise = toMinorUnits(settings.maxCounterTopupPerDayINR || 50000, minorScale);
    if (todayCounterActorPaise + amountPaise > maxCounterPaise) {
      return {
        ok: false,
        error: `Daily cashier counter top-up limit of ${fromMinorUnits(maxCounterPaise, minorScale).toFixed(dec)} exceeded`,
        code: 'EXCEEDS_COUNTER_DAILY_LIMIT',
      };
    }
  }

  return { ok: true };
}

export interface BonusLotLike {
  _id: any;
  remainingPaise: number;
  expiresAt?: Date | string | null;
  earnedAt: Date | string;
}

export function sortWalletBonusLotsFIFO<T extends BonusLotLike>(lots: T[], now: Date): T[] {
  return lots
    .filter((l) => l.remainingPaise > 0 && (!l.expiresAt || new Date(l.expiresAt) > now))
    .slice()
    .sort((a, b) => {
      const aExp = a.expiresAt ? new Date(a.expiresAt).getTime() : Number.POSITIVE_INFINITY;
      const bExp = b.expiresAt ? new Date(b.expiresAt).getTime() : Number.POSITIVE_INFINITY;
      if (aExp !== bExp) return aExp - bExp;
      const aEarn = new Date(a.earnedAt).getTime();
      const bEarn = new Date(b.earnedAt).getTime();
      if (aEarn !== bEarn) return aEarn - bEarn;
      return String(a._id).localeCompare(String(b._id));
    });
}

export interface PlannedSpendResult {
  deltas: { paid: number; gift: number; bonus: number };
  consumed: Array<{ bucket: 'BONUS' | 'GIFT' | 'PAID'; lotId?: string; paise: number }>;
  lotUpdates: Array<{ lotId: string; deductPaise: number; newRemainingPaise: number; exhausted: boolean }>;
  newBalances: { paid: number; gift: number; bonus: number; total: number };
}

/**
 * Pure FIFO bucket spend allocation:
 * 1) BONUS (soonest-expiry bonus lots first, non-expiring bonus lots last)
 * 2) GIFT
 * 3) PAID
 */
export function planWalletSpend(params: {
  amountPaise: number;
  paidPaise: number;
  giftPaise: number;
  bonusPaise: number;
  heldPaise?: number;
  activeLots: BonusLotLike[];
  now: Date;
}): { ok: true; plan: PlannedSpendResult } | { ok: false; error: string; code: string } {
  const { amountPaise, paidPaise, giftPaise, bonusPaise, heldPaise = 0, activeLots, now } = params;

  if (!Number.isInteger(amountPaise) || amountPaise <= 0) {
    return { ok: false, error: 'Spend amount must be positive', code: 'INVALID_AMOUNT' };
  }

  const totalPaise = paidPaise + giftPaise + bonusPaise;
  const availablePaise = Math.max(0, totalPaise - heldPaise);
  if (amountPaise > availablePaise) {
    return { ok: false, error: 'Insufficient available wallet balance', code: 'INSUFFICIENT_WALLET_BALANCE' };
  }

  let remainingNeed = amountPaise;
  let bonusSpent = 0;
  let giftSpent = 0;
  let paidSpent = 0;
  const consumed: PlannedSpendResult['consumed'] = [];
  const lotUpdates: PlannedSpendResult['lotUpdates'] = [];

  // 1. Bonus bucket (soonest expiry lots first; bounded by wallet.bonusPaise & sum of valid lots)
  if (bonusPaise > 0 && remainingNeed > 0) {
    let bonusBudget = Math.min(bonusPaise, remainingNeed);
    const orderedLots = sortWalletBonusLotsFIFO(activeLots, now);
    for (const lot of orderedLots) {
      if (bonusBudget <= 0) break;
      const take = Math.min(lot.remainingPaise, bonusBudget);
      if (take > 0) {
        bonusBudget -= take;
        bonusSpent += take;
        remainingNeed -= take;
        const newRem = lot.remainingPaise - take;
        consumed.push({ bucket: 'BONUS', lotId: String(lot._id), paise: take });
        lotUpdates.push({
          lotId: String(lot._id),
          deductPaise: take,
          newRemainingPaise: newRem,
          exhausted: newRem === 0,
        });
      }
    }
    // Defensive fallback if denormalised bonusPaise > active lots (flagged by reconciliation later)
    if (remainingNeed > 0 && bonusSpent < Math.min(bonusPaise, amountPaise)) {
      const extraBonus = Math.min(bonusPaise - bonusSpent, remainingNeed);
      if (extraBonus > 0) {
        bonusSpent += extraBonus;
        remainingNeed -= extraBonus;
        consumed.push({ bucket: 'BONUS', paise: extraBonus });
      }
    }
  }

  // 2. Gift bucket
  if (giftPaise > 0 && remainingNeed > 0) {
    giftSpent = Math.min(giftPaise, remainingNeed);
    remainingNeed -= giftSpent;
    consumed.push({ bucket: 'GIFT', paise: giftSpent });
  }

  // 3. Paid bucket
  if (paidPaise > 0 && remainingNeed > 0) {
    paidSpent = Math.min(paidPaise, remainingNeed);
    remainingNeed -= paidSpent;
    consumed.push({ bucket: 'PAID', paise: paidSpent });
  }

  if (remainingNeed > 0) {
    return { ok: false, error: 'Insufficient wallet bucket funds', code: 'INSUFFICIENT_WALLET_BALANCE' };
  }

  const newPaid = paidPaise - paidSpent;
  const newGift = giftPaise - giftSpent;
  const newBonus = bonusPaise - bonusSpent;

  return {
    ok: true,
    plan: {
      deltas: {
        paid: -paidSpent,
        gift: -giftSpent,
        bonus: -bonusSpent,
      },
      consumed,
      lotUpdates,
      newBalances: {
        paid: newPaid,
        gift: newGift,
        bonus: newBonus,
        total: newPaid + newGift + newBonus,
      },
    },
  };
}

export function buildTopupPlanSummaryText(
  plan: { amountPaise: number; bonusPaise?: number | null; bonusPercent?: number | null; bonusExpiryDays?: number | null },
  defaultBonusExpiryDays?: number | null,
  currencySymbol = ''
): string {
  const amtInr = paiseToInr(plan.amountPaise);
  const bonus = computePlanBonusPaise({ amountPaise: plan.amountPaise, plan });
  const bonusInr = paiseToInr(bonus);
  const expDays = plan.bonusExpiryDays ?? defaultBonusExpiryDays ?? null;
  const expText = expDays ? `valid ${expDays} days` : 'no expiry';
  const sym = currencySymbol;
  if (bonus > 0) {
    return `Add ${sym}${amtInr.toLocaleString()}, get ${sym}${bonusInr.toLocaleString()} bonus ${expText}`;
  }
  return `Add ${sym}${amtInr.toLocaleString()}`;
}
