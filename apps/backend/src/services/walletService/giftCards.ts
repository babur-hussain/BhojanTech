import mongoose, { ClientSession } from 'mongoose';
import { razorpay } from '../../config/razorpay';
import { createStripeCheckoutSession, toStripeUnitAmount } from '../paymentGateway';
import { redis } from '../../config/redis';
import { AppError } from '../../utils/AppError';
import { isKillSwitchActive } from '../../utils/killSwitches';
import { giftCardRedeemDuration } from '../../utils/metrics';
import { runInTransaction } from '../../utils/transaction';
import { resolveOutletContext } from '../../utils/outletContext';
import { formatCurrencyAmount } from '@restaurant/types';
import {
  decryptTransientSecret,
  encryptTransientSecret,
  getGiftCardHmacSecret,
} from '../../utils/security';
import { GiftCard, IGiftCard } from '../../models/GiftCard';
import { LoyaltyIncident } from '../../models/LoyaltyIncident';
import { AuditLog } from '../../models/AuditLog';
import { Wallet } from '../../models/Wallet';
import { publishLoyaltyEvent } from '../loyaltyEngine/events';
import {
  applyBucketCredit,
  computeWalletBalances,
  getOrCreateWallet,
  getOrInitWalletSettings,
} from './core';
import {
  computeGiftCardCodeHash,
  formatGiftCardCode,
  fromMinorUnits,
  generateGiftCardCode,
  getMinorScale,
  inrToPaise,
  normalizeGiftCardCode,
  paiseToInr,
  toMinorUnits,
  verifyGiftCardCodeSyntax,
} from './rules';

function sanitizeGcReturnBase(url?: string): string {
  const fallback = (process.env.CUSTOMER_WEB_URL || process.env.FRONTEND_URL || 'https://bhojantech.lfvs.in').replace(/\/+$/, '');
  if (!url) return fallback;
  try {
    const parsed = new URL(url);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return `${parsed.protocol}//${parsed.host}`;
    }
  } catch { /* ignore */ }
  return fallback;
}

const REVEAL_TTL_SECONDS = 10 * 60; // 10 minutes
const FAIL_LIMIT = 5;
const FAIL_WINDOW_SECONDS = 60 * 60; // 1 hour lock

// In-memory fallback for transient reveal cache and lockout counters when Redis is unavailable
const fallbackRevealCache = new Map<string, { enc: string; expAt: number }>();
const fallbackFailCounts = new Map<string, { count: number; expAt: number }>();

function revealRedisKey(restaurantId: string, giftCardId: string): string {
  return `gc:reveal:${restaurantId}:${giftCardId}`;
}

async function storeEncryptedReveal(
  restaurantId: string,
  giftCardId: string,
  rawCode: string
): Promise<boolean> {
  const formatted = formatGiftCardCode(rawCode);
  const enc = encryptTransientSecret(formatted);
  const key = revealRedisKey(restaurantId, giftCardId);
  if (redis.status === 'ready') {
    try {
      await redis.set(key, enc, 'EX', REVEAL_TTL_SECONDS);
      return true;
    } catch {
      if (process.env.NODE_ENV === 'production') {
        return false;
      }
    }
  } else if (process.env.NODE_ENV === 'production') {
    return false;
  }
  fallbackRevealCache.set(key, { enc, expAt: Date.now() + REVEAL_TTL_SECONDS * 1000 });
  return true;
}

async function markRevealFailedAndOpenIncident(card: IGiftCard, note: string): Promise<void> {
  await GiftCard.updateOne({ _id: card._id }, { $set: { revealFailed: true } });
  const existingInc = await LoyaltyIncident.findOne({
    restaurantId: card.restaurantId,
    giftCardId: card._id,
    kind: 'GIFTCARD_REVEAL_FAILED',
    status: 'OPEN',
  });
  if (!existingInc) {
    await LoyaltyIncident.create({
      restaurantId: card.restaurantId,
      customerId: card.purchaserCustomerId,
      giftCardId: card._id,
      kind: 'GIFTCARD_REVEAL_FAILED',
      shortfallPoints: 0,
      shortfallINR: paiseToInr(card.faceValuePaise),
      status: 'OPEN',
      notes: note,
    });
  }
}

async function popEncryptedReveal(restaurantId: string, giftCardId: string): Promise<string | null> {
  const key = revealRedisKey(restaurantId, giftCardId);
  let enc: string | null = null;
  if (redis.status === 'ready') {
    try {
      enc = await redis.get(key);
      if (enc) await redis.del(key);
    } catch {
      enc = null;
    }
  }
  if (!enc) {
    const fb = fallbackRevealCache.get(key);
    if (fb) {
      fallbackRevealCache.delete(key);
      if (fb.expAt > Date.now()) enc = fb.enc;
    }
  }
  if (!enc) return null;
  return decryptTransientSecret(enc);
}

function getFailureKeys(restaurantId: string, customerId?: string, ip?: string): string[] {
  const keys: string[] = [];
  if (customerId) keys.push(`gc:fail:cust:${restaurantId}:${customerId}`);
  if (ip) keys.push(`gc:fail:ip:${restaurantId}:${ip}`);
  return keys;
}

async function isRedeemLocked(restaurantId: string, customerId?: string, ip?: string): Promise<boolean> {
  const keys = getFailureKeys(restaurantId, customerId, ip);
  for (const key of keys) {
    if (redis.status === 'ready') {
      try {
        const val = Number((await redis.get(key)) || 0);
        if (val >= FAIL_LIMIT) return true;
        continue;
      } catch {
        // fallback below
      }
    }
    const fb = fallbackFailCounts.get(key);
    if (fb && fb.expAt > Date.now() && fb.count >= FAIL_LIMIT) return true;
  }
  return false;
}

async function recordRedeemFailure(restaurantId: string, customerId?: string, ip?: string): Promise<number> {
  const keys = getFailureKeys(restaurantId, customerId, ip);
  let maxCount = 0;
  for (const key of keys) {
    if (redis.status === 'ready') {
      try {
        const cnt = await redis.incr(key);
        if (cnt === 1) await redis.expire(key, FAIL_WINDOW_SECONDS);
        maxCount = Math.max(maxCount, cnt);
        continue;
      } catch {
        // fallback
      }
    }
    const now = Date.now();
    const cur = fallbackFailCounts.get(key);
    if (!cur || cur.expAt <= now) {
      fallbackFailCounts.set(key, { count: 1, expAt: now + FAIL_WINDOW_SECONDS * 1000 });
      maxCount = Math.max(maxCount, 1);
    } else {
      cur.count += 1;
      maxCount = Math.max(maxCount, cur.count);
    }
  }
  return maxCount;
}

async function clearRedeemFailures(restaurantId: string, customerId?: string, ip?: string): Promise<void> {
  const keys = getFailureKeys(restaurantId, customerId, ip);
  for (const key of keys) {
    fallbackFailCounts.delete(key);
    if (redis.status === 'ready') {
      try {
        await redis.del(key);
      } catch { /* ignore */ }
    }
  }
}

export function maskPhoneLast4(phone: string): string {
  const d = String(phone || '').replace(/\D/g, '');
  const last4 = d.slice(-4);
  return last4 ? `******${last4}` : '******';
}

function addMonthsUTC(date: Date, months: number): Date {
  const d = new Date(date.getTime());
  d.setUTCMonth(d.getUTCMonth() + months);
  return d;
}

async function allocateUniqueCodeAndHash(
  restaurantId: string | mongoose.Types.ObjectId
): Promise<{ raw: string; formatted: string; last4: string; codeHash: string }> {
  const secret = getGiftCardHmacSecret();
  for (let i = 0; i < 8; i++) {
    const gen = generateGiftCardCode();
    const codeHash = computeGiftCardCodeHash(gen.raw, secret);
    const exists = await GiftCard.exists({ restaurantId, codeHash });
    if (!exists) {
      return { ...gen, codeHash };
    }
  }
  throw new AppError('Could not allocate unique gift card code', 500, 'CODE_GENERATION_FAILED');
}

/**
 * Customer online gift card purchase (creates PENDING_PAYMENT card + Razorpay order).
 * Activated exclusively by verified payment.captured webhook.
 */
export async function purchaseGiftCardStart(params: {
  restaurantId: string | mongoose.Types.ObjectId;
  purchaserCustomerId: string | mongoose.Types.ObjectId;
  purchaserPhone?: string;
  amountINR: number;
  recipient: { name: string; phone: string; message?: string };
  returnBaseUrl?: string;
  idempotencyKey: string;
  now?: Date;
}): Promise<{
  giftCard: IGiftCard;
  gateway?: 'RAZORPAY' | 'STRIPE';
  razorpayOrderId?: string;
  checkoutUrl?: string;
  stripeSessionId?: string;
  currency?: string;
  amountPaise: number;
  alreadyExists?: boolean;
}> {
  const {
    restaurantId,
    purchaserCustomerId,
    purchaserPhone,
    amountINR,
    recipient,
    returnBaseUrl,
    idempotencyKey,
    now = new Date(),
  } = params;

  const existing = await GiftCard.findOne({ restaurantId, idempotencyKey });
  if (existing) {
    return {
      giftCard: existing,
      gateway: existing.stripeSessionId ? 'STRIPE' : 'RAZORPAY',
      razorpayOrderId: existing.razorpayOrderId,
      stripeSessionId: existing.stripeSessionId,
      amountPaise: existing.faceValuePaise,
      alreadyExists: true,
    };
  }

  if (await isKillSwitchActive('GIFTCARD_KILL_SWITCH')) {
    throw new AppError('Gift card purchases are temporarily paused', 503, 'GIFTCARD_KILL_SWITCH');
  }

  const settings = await getOrInitWalletSettings(restaurantId);
  if (!settings.giftCardsEnabled) {
    throw new AppError('Gift cards are currently disabled', 400, 'GIFTCARDS_DISABLED');
  }

  const outletCtx = await resolveOutletContext(restaurantId.toString());
  const scale = outletCtx.minorScale || 100;
  const faceValuePaise = toMinorUnits(amountINR, scale);
  const minPaise = toMinorUnits(settings.giftCardMinINR || 100, scale);
  const maxPaise = toMinorUnits(settings.giftCardMaxINR || 10000, scale);
  if (faceValuePaise < minPaise || faceValuePaise > maxPaise) {
    throw new AppError(
      `Gift card amount must be between ${formatCurrencyAmount(settings.giftCardMinINR, outletCtx.currencyCode)} and ${formatCurrencyAmount(settings.giftCardMaxINR, outletCtx.currencyCode)}`,
      400,
      'INVALID_GIFTCARD_AMOUNT'
    );
  }

  const validityMonths = Math.max(12, settings.giftCardValidityMonths || 12);
  const expiresAt = addMonthsUTC(now, validityMonths);

  const card = await GiftCard.create({
    restaurantId,
    faceValuePaise,
    balancePaise: faceValuePaise,
    ...(scale !== 100 ? { minorScale: scale } : {}),
    status: 'PENDING_PAYMENT',
    purchaserCustomerId,
    purchaserPhone,
    purchaseChannel: 'ONLINE',
    recipient: {
      name: recipient.name.trim(),
      phone: recipient.phone.trim(),
      phoneLast4: recipient.phone.replace(/\D/g, '').slice(-4),
      message: recipient.message?.trim(),
    },
    expiresAt,
    idempotencyKey,
  });

  const gatewayAmount = faceValuePaise;

  if (outletCtx.activeOnlineGateway === 'STRIPE') {
    const base = sanitizeGcReturnBase(returnBaseUrl);
    const stripeSession = await createStripeCheckoutSession({
      amountMajor: fromMinorUnits(faceValuePaise, scale),
      currencyCode: outletCtx.currencyCode,
      productName: 'Restaurant Gift Card',
      productDescription: `Gift card for ${recipient.name.trim()}`,
      successUrl: `${base}/gift-cards?payment=success&giftCardId=${card._id.toString()}`,
      cancelUrl: `${base}/gift-cards?payment=cancelled&giftCardId=${card._id.toString()}`,
      clientReferenceId: card._id.toString(),
      metadata: {
        kind: 'GIFTCARD_PURCHASE',
        giftcard_id: card._id.toString(),
        restaurant_id: restaurantId.toString(),
        purchaser_customer_id: purchaserCustomerId.toString(),
      },
      idempotencyKey: `stripe:giftcard:${idempotencyKey}`,
    });
    const updatedGc = await GiftCard.findByIdAndUpdate(
      card._id,
      { $set: { stripeSessionId: stripeSession.id, paymentMode: 'STRIPE' } },
      { new: true }
    );
    return {
      giftCard: updatedGc || card,
      gateway: 'STRIPE',
      checkoutUrl: stripeSession.url,
      stripeSessionId: stripeSession.id,
      currency: outletCtx.currencyCode,
      amountPaise: gatewayAmount,
    };
  }

  if (!razorpay) {
    return { giftCard: card, gateway: 'RAZORPAY', currency: outletCtx.currencyCode, amountPaise: gatewayAmount };
  }

  const rpOrder = await razorpay.orders.create({
    amount: gatewayAmount,
    currency: outletCtx.currencyCode,
    receipt: card._id.toString(),
    notes: {
      kind: 'GIFTCARD_PURCHASE',
      giftcard_id: card._id.toString(),
      restaurant_id: restaurantId.toString(),
      purchaser_customer_id: purchaserCustomerId.toString(),
    },
  });

  const updated = await GiftCard.findByIdAndUpdate(
    card._id,
    { $set: { razorpayOrderId: rpOrder.id } },
    { new: true }
  );

  return {
    giftCard: updated || card,
    gateway: 'RAZORPAY',
    razorpayOrderId: rpOrder.id,
    currency: outletCtx.currencyCode,
    amountPaise: gatewayAmount,
  };
}

/**
 * Webhook activation for online gift card purchase.
 * Generates the code on capture, stores ONLY HMAC hash & last4 in DB,
 * and caches the encrypted formatted code in Redis (10 min TTL) for single-read reveal.
 */
export async function activateGiftCardFromWebhook(params: {
  giftCardId: string;
  capturedAmountPaise: number;
  razorpayPaymentId?: string;
  stripePaymentIntentId?: string;
  gateway?: 'RAZORPAY' | 'STRIPE';
  currencyCode?: string;
  now?: Date;
}): Promise<{ activated: boolean; alreadyActivated?: boolean; mismatch?: boolean; code?: string }> {
  const {
    giftCardId,
    capturedAmountPaise,
    razorpayPaymentId,
    stripePaymentIntentId,
    gateway = 'RAZORPAY',
    currencyCode,
    now = new Date(),
  } = params;
  if (!mongoose.Types.ObjectId.isValid(giftCardId)) {
    throw new AppError('Invalid giftCardId', 400, 'INVALID_GIFTCARD_ID');
  }

  const card = await GiftCard.findById(giftCardId);
  if (!card) throw new AppError('Gift card not found', 404, 'GIFTCARD_NOT_FOUND');

  if (card.status === 'ACTIVE' || card.status === 'REDEEMED') {
    return { activated: true, alreadyActivated: true };
  }
  if (card.status === 'VOID') {
    return { activated: false };
  }

  const cardScale = getMinorScale(card);
  const expectedAmountUnits =
    gateway === 'STRIPE' && currencyCode
      ? toStripeUnitAmount(fromMinorUnits(card.faceValuePaise, cardScale), currencyCode)
      : card.faceValuePaise;

  if (Number(capturedAmountPaise) !== expectedAmountUnits) {
    await LoyaltyIncident.create({
      restaurantId: card.restaurantId,
      customerId: card.purchaserCustomerId,
      giftCardId: card._id,
      kind: 'WALLET_TOPUP_MISMATCH',
      shortfallPoints: 0,
      shortfallINR: fromMinorUnits(Math.abs(expectedAmountUnits - Number(capturedAmountPaise || 0)), cardScale),
      status: 'OPEN',
      notes: `Gift card ${card._id.toString()} ${gateway} webhook captured ${capturedAmountPaise} minor units, expected ${expectedAmountUnits}. Card NOT activated.`,
    });
    return { activated: false, mismatch: true };
  }

  const generated = await allocateUniqueCodeAndHash(card.restaurantId);
  const updated = await GiftCard.findOneAndUpdate(
    { _id: card._id, status: 'PENDING_PAYMENT' },
    {
      $set: {
        status: 'ACTIVE',
        codeHash: generated.codeHash,
        codeLast4: generated.last4,
        activatedAt: now,
        paymentRef: stripePaymentIntentId || razorpayPaymentId || card.stripeSessionId || card.razorpayOrderId,
        paymentMode: gateway,
        ...(razorpayPaymentId ? { razorpayPaymentId } : {}),
        ...(stripePaymentIntentId ? { stripePaymentIntentId } : {}),
      },
    },
    { new: true }
  );

  if (!updated) {
    const cur = await GiftCard.findById(card._id).select('status').lean();
    if (cur?.status === 'VOID') {
      return { activated: false };
    }
    return { activated: true, alreadyActivated: true };
  }

  const revealStored = await storeEncryptedReveal(
    card.restaurantId.toString(),
    card._id.toString(),
    generated.raw
  );
  if (!revealStored) {
    await markRevealFailedAndOpenIncident(
      updated,
      `Failed to store gift card reveal in Redis during webhook activation for card ${card._id.toString()}`
    );
  }

  publishLoyaltyEvent({
    type: 'GIFTCARD_ISSUED',
    restaurantId: card.restaurantId.toString(),
    giftCardId: card._id.toString(),
    faceValuePaise: card.faceValuePaise,
    channel: card.purchaseChannel,
    recipientPhoneLast4: card.recipient?.phoneLast4,
  });

  return { activated: true, code: generated.formatted };
}

export async function failGiftCardFromWebhook(giftCardId: string): Promise<{ failed: boolean }> {
  if (!mongoose.Types.ObjectId.isValid(giftCardId)) return { failed: false };
  const upd = await GiftCard.findOneAndUpdate(
    { _id: giftCardId, status: 'PENDING_PAYMENT' },
    { $set: { status: 'VOID', voidedReason: 'Payment failed' } },
    { new: true }
  );
  return { failed: Boolean(upd) };
}

/**
 * Single-use reveal within 10 minutes of online activation (buyer only).
 */
export async function revealGiftCardCode(params: {
  restaurantId: string;
  customerId: string;
  giftCardId: string;
  now?: Date;
}): Promise<{ code: string; recipient: IGiftCard['recipient']; faceValueINR: number; expiresAt: Date }> {
  const { restaurantId, customerId, giftCardId, now = new Date() } = params;
  if (!mongoose.Types.ObjectId.isValid(giftCardId)) {
    throw new AppError('Invalid gift card id', 400, 'INVALID_GIFTCARD_ID');
  }

  const card = await GiftCard.findOne({ _id: giftCardId, restaurantId });
  if (!card) throw new AppError('Gift card not found', 404, 'GIFTCARD_NOT_FOUND');

  if (!card.purchaserCustomerId || card.purchaserCustomerId.toString() !== customerId) {
    throw new AppError('Forbidden', 403, 'FORBIDDEN');
  }
  if (card.status !== 'ACTIVE') {
    throw new AppError(`Gift card is ${card.status}`, 400, 'GIFTCARD_NOT_ACTIVE');
  }
  if (card.revealedAt) {
    throw new AppError('Gift card code has already been revealed', 410, 'ALREADY_REVEALED');
  }
  if (
    card.revealFailed ||
    !card.activatedAt ||
    now.getTime() - card.activatedAt.getTime() > REVEAL_TTL_SECONDS * 1000
  ) {
    await markRevealFailedAndOpenIncident(
      card,
      `Gift card reveal expired or failed before buyer retrieved code for card ${card._id.toString()}`
    );
    throw new AppError(
      'Gift card code reveal is unavailable. Please contact the restaurant to have your card reissued.',
      410,
      'REVEAL_FAILED_CONTACT_RESTAURANT'
    );
  }

  const code = await popEncryptedReveal(restaurantId, giftCardId);
  if (!code) {
    await markRevealFailedAndOpenIncident(
      card,
      `Gift card transient reveal payload missing from Redis for card ${card._id.toString()}`
    );
    throw new AppError(
      'Gift card code reveal is unavailable. Please contact the restaurant to have your card reissued.',
      410,
      'REVEAL_FAILED_CONTACT_RESTAURANT'
    );
  }

  await GiftCard.updateOne({ _id: card._id }, { $set: { revealedAt: now } });

  return {
    code,
    recipient: card.recipient,
    faceValueINR: paiseToInr(card.faceValuePaise),
    expiresAt: card.expiresAt,
  };
}

/**
 * Synchronous POS / Admin gift card issuance. Returns plaintext code ONCE in response.
 */
export async function issueGiftCardAtPosOrAdmin(params: {
  restaurantId: string | mongoose.Types.ObjectId;
  branchId?: string | mongoose.Types.ObjectId;
  channel: 'POS' | 'ADMIN';
  amountINR: number;
  recipient: { name: string; phone: string; message?: string };
  paymentMode: string;
  paymentRef?: string;
  purchaserPhone?: string;
  actorUserId: string | mongoose.Types.ObjectId;
  idempotencyKey: string;
  now?: Date;
}): Promise<{ giftCard: IGiftCard; code?: string; alreadyExists?: boolean }> {
  const {
    restaurantId,
    branchId,
    channel,
    amountINR,
    recipient,
    paymentMode,
    paymentRef,
    purchaserPhone,
    actorUserId,
    idempotencyKey,
    now = new Date(),
  } = params;

  const existing = await GiftCard.findOne({ restaurantId, idempotencyKey });
  if (existing) {
    return { giftCard: existing, alreadyExists: true };
  }

  if (await isKillSwitchActive('GIFTCARD_KILL_SWITCH')) {
    throw new AppError('Gift card issuance is temporarily paused', 503, 'GIFTCARD_KILL_SWITCH');
  }

  const settings = await getOrInitWalletSettings(restaurantId);
  if (!settings.giftCardsEnabled) {
    throw new AppError('Gift cards are currently disabled', 400, 'GIFTCARDS_DISABLED');
  }

  const outletCtx = await resolveOutletContext(restaurantId.toString(), branchId ? branchId.toString() : null);
  const faceValuePaise = inrToPaise(amountINR);
  const minPaise = inrToPaise(settings.giftCardMinINR || 100);
  const maxPaise = inrToPaise(settings.giftCardMaxINR || 10000);
  if (faceValuePaise < minPaise || faceValuePaise > maxPaise) {
    throw new AppError(
      `Gift card amount must be between ${formatCurrencyAmount(settings.giftCardMinINR, outletCtx.currencyCode)} and ${formatCurrencyAmount(settings.giftCardMaxINR, outletCtx.currencyCode)}`,
      400,
      'INVALID_GIFTCARD_AMOUNT'
    );
  }

  const generated = await allocateUniqueCodeAndHash(restaurantId);
  const validityMonths = Math.max(12, settings.giftCardValidityMonths || 12);
  const expiresAt = addMonthsUTC(now, validityMonths);

  const card = await GiftCard.create({
    restaurantId,
    branchId,
    codeHash: generated.codeHash,
    codeLast4: generated.last4,
    faceValuePaise,
    balancePaise: faceValuePaise,
    status: 'ACTIVE',
    purchaseChannel: channel,
    purchaserPhone,
    recipient: {
      name: recipient.name.trim(),
      phone: recipient.phone.trim(),
      phoneLast4: recipient.phone.replace(/\D/g, '').slice(-4),
      message: recipient.message?.trim(),
    },
    expiresAt,
    paymentMode,
    paymentRef,
    activatedAt: now,
    issuedByUserId: actorUserId,
    idempotencyKey,
  });

  publishLoyaltyEvent({
    type: 'GIFTCARD_ISSUED',
    restaurantId: restaurantId.toString(),
    giftCardId: card._id.toString(),
    faceValuePaise: card.faceValuePaise,
    channel,
    recipientPhoneLast4: card.recipient?.phoneLast4,
  });

  return { giftCard: card, code: generated.formatted };
}

/**
 * Redeems a gift card into the authenticated customer's wallet (giftPaise bucket).
 * Security:
 * - Lookup via HMAC-SHA256 only; never stores or logs plaintext code.
 * - Tracks failed attempts per customer & IP -> locks for 1 hour after 5 failures.
 * - Neutral `INVALID_CODE` error unless authenticated caller owns an expired/redeemed card.
 * - Rejects with `GIFTCARD_WOULD_EXCEED_WALLET_LIMIT` without flipping card status if over wallet cap.
 */
export async function redeemGiftCard(params: {
  restaurantId: string;
  customerId: string;
  code: string;
  ip?: string;
  idempotencyKey: string;
  now?: Date;
}): Promise<{ wallet: any; giftCard: IGiftCard; creditedINR: number; alreadyRedeemedIdempotent?: boolean }> {
  const stopTimer = giftCardRedeemDuration.startTimer();
  const { restaurantId, customerId, code, ip, idempotencyKey, now = new Date() } = params;

  if (
    (await isKillSwitchActive('GIFTCARD_KILL_SWITCH')) ||
    (await isKillSwitchActive('WALLET_KILL_SWITCH'))
  ) {
    throw new AppError('Gift card redemption is temporarily paused', 503, 'GIFTCARD_KILL_SWITCH');
  }

  const settings = await getOrInitWalletSettings(restaurantId);
  if (!settings.walletEnabled || !settings.giftCardsEnabled) {
    throw new AppError('Wallet or gift card redemption is currently disabled', 400, 'GIFTCARDS_DISABLED');
  }

  if (await isRedeemLocked(restaurantId, customerId, ip)) {
    throw new AppError(
      'Too many failed gift card attempts. Please try again after 1 hour.',
      429,
      'GIFTCARD_LOCKED'
    );
  }

  if (!verifyGiftCardCodeSyntax(code)) {
    await recordRedeemFailure(restaurantId, customerId, ip);
    throw new AppError('Invalid or ineligible gift card code', 400, 'INVALID_CODE');
  }

  const normalized = normalizeGiftCardCode(code);
  const codeHash = computeGiftCardCodeHash(normalized, getGiftCardHmacSecret());

  const card = await GiftCard.findOne({ restaurantId, codeHash });
  if (!card) {
    await recordRedeemFailure(restaurantId, customerId, ip);
    throw new AppError('Invalid or ineligible gift card code', 400, 'INVALID_CODE');
  }

  // Idempotent retry if the exact same redemption request was already completed by this customer
  if (card.status === 'REDEEMED' && card.redeemedByCustomerId?.toString() === customerId) {
    const existingTx = await import('../../models/WalletTransaction').then((m) =>
      m.WalletTransaction.findOne({ idempotencyKey }).lean()
    );
    if (existingTx) {
      const wallet = await getOrCreateWallet(restaurantId, customerId);
      return {
        wallet: computeWalletBalances(wallet),
        giftCard: card,
        creditedINR: paiseToInr(card.faceValuePaise),
        alreadyRedeemedIdempotent: true,
      };
    }
  }

  const isCallerOwner =
    card.purchaserCustomerId?.toString() === customerId ||
    card.redeemedByCustomerId?.toString() === customerId;

  if (card.status === 'REDEEMED') {
    await recordRedeemFailure(restaurantId, customerId, ip);
    if (isCallerOwner) {
      throw new AppError('This gift card has already been redeemed', 400, 'ALREADY_REDEEMED');
    }
    throw new AppError('Invalid or ineligible gift card code', 400, 'INVALID_CODE');
  }

  if (card.status === 'EXPIRED' || card.expiresAt <= now) {
    await recordRedeemFailure(restaurantId, customerId, ip);
    if (isCallerOwner) {
      throw new AppError('This gift card has expired', 400, 'EXPIRED');
    }
    throw new AppError('Invalid or ineligible gift card code', 400, 'INVALID_CODE');
  }

  if (card.status !== 'ACTIVE') {
    await recordRedeemFailure(restaurantId, customerId, ip);
    throw new AppError('Invalid or ineligible gift card code', 400, 'INVALID_CODE');
  }

  const wallet = await getOrCreateWallet(restaurantId, customerId);
  if (wallet.status === 'FROZEN') {
    throw new AppError('Wallet is frozen and cannot redeem gift cards', 400, 'WALLET_FROZEN');
  }

  const walletScale = getMinorScale(wallet);
  const cardScale = getMinorScale(card);
  const creditMajor = fromMinorUnits(card.faceValuePaise, cardScale);
  const creditUnits = walletScale === cardScale ? card.faceValuePaise : toMinorUnits(creditMajor, walletScale);

  const bal = computeWalletBalances(wallet);
  const maxBalPaise = toMinorUnits(settings.maxWalletBalanceINR || 20000, walletScale);
  if (bal.total + creditUnits > maxBalPaise) {
    const outletCtx = await resolveOutletContext(restaurantId.toString());
    throw new AppError(
      `Redeeming ${formatCurrencyAmount(creditMajor, outletCtx.currencyCode)} would exceed max wallet balance limit of ${formatCurrencyAmount(settings.maxWalletBalanceINR, outletCtx.currencyCode)}`,
      400,
      'GIFTCARD_WOULD_EXCEED_WALLET_LIMIT'
    );
  }

  const out = await runInTransaction(async (session) => {
    const flipped = await GiftCard.findOneAndUpdate(
      { _id: card._id, restaurantId, status: 'ACTIVE', expiresAt: { $gt: now } },
      {
        $set: {
          status: 'REDEEMED',
          balancePaise: 0,
          redeemedByCustomerId: customerId,
          redeemedAt: now,
        },
      },
      { new: true, ...(session ? { session } : {}) }
    );

    if (!flipped) {
      throw new AppError('Invalid or ineligible gift card code', 400, 'INVALID_CODE');
    }

    try {
      const credit = await applyBucketCredit({
        restaurantId,
        customerId,
        giftDelta: creditUnits,
        txType: 'GIFTCARD_REDEEM',
        channel: 'ONLINE',
        giftCardId: flipped._id,
        reason: `Redeemed gift card ending in ${flipped.codeLast4 || '****'}`,
        idempotencyKey: `giftcard:${flipped._id.toString()}`,
        session,
        now,
      });
      return { card: flipped, wallet: credit.wallet };
    } catch (creditErr) {
      if (!session) {
        await GiftCard.updateOne(
          { _id: flipped._id, status: 'REDEEMED' },
          {
            $set: {
              status: 'ACTIVE',
              balancePaise: flipped.faceValuePaise,
              redeemedByCustomerId: undefined,
              redeemedAt: undefined,
            },
          }
        );
      }
      throw creditErr;
    }
  });

  await clearRedeemFailures(restaurantId, customerId, ip);

  publishLoyaltyEvent({
    type: 'GIFTCARD_REDEEMED',
    restaurantId,
    customerId,
    giftCardId: out.card._id.toString(),
    walletId: out.wallet._id.toString(),
    faceValuePaise: out.card.faceValuePaise,
  });

  stopTimer();
  return {
    wallet: computeWalletBalances(out.wallet),
    giftCard: out.card,
    creditedINR: paiseToInr(out.card.faceValuePaise),
  };
}

export async function voidGiftCard(params: {
  restaurantId: string;
  giftCardId: string;
  reason: string;
  actorUserId: string;
}): Promise<IGiftCard> {
  const { restaurantId, giftCardId, reason, actorUserId } = params;
  const updated = await GiftCard.findOneAndUpdate(
    { _id: giftCardId, restaurantId, status: 'ACTIVE' },
    { $set: { status: 'VOID', balancePaise: 0, voidedReason: reason, voidedBy: actorUserId } },
    { new: true }
  );
  if (!updated) {
    const existing = await GiftCard.findOne({ _id: giftCardId, restaurantId }).select('status').lean();
    if (!existing) throw new AppError('Gift card not found', 404, 'GIFTCARD_NOT_FOUND');
    throw new AppError(`Cannot void gift card with status ${existing.status}`, 400, 'INVALID_GIFTCARD_STATUS');
  }
  return updated;
}

/**
 * Admin reissue of an ACTIVE unredeemed gift card (e.g. after reveal expiry/Redis loss):
 * voids original card, issues a linked replacement card with identical value/expiry/recipient,
 * resolves open reveal incident, writes AuditLog, and returns the new plaintext code once.
 */
export async function reissueGiftCard(params: {
  restaurantId: string;
  giftCardId: string;
  reason?: string;
  actorUserId: string;
  now?: Date;
}): Promise<{ oldCard: IGiftCard; newCard: IGiftCard; code: string }> {
  const { restaurantId, giftCardId, reason, actorUserId, now = new Date() } = params;
  if (!mongoose.Types.ObjectId.isValid(giftCardId)) {
    throw new AppError('Invalid giftCardId', 400, 'INVALID_GIFTCARD_ID');
  }

  const existing = await GiftCard.findOne({ _id: giftCardId, restaurantId });
  if (!existing) throw new AppError('Gift card not found', 404, 'GIFTCARD_NOT_FOUND');
  if (existing.status !== 'ACTIVE' || existing.balancePaise !== existing.faceValuePaise) {
    throw new AppError(
      `Only ACTIVE unredeemed gift cards can be reissued (current status: ${existing.status})`,
      400,
      'CANNOT_REISSUE_GIFTCARD'
    );
  }

  const generated = await allocateUniqueCodeAndHash(restaurantId);
  const voidReason = (reason && reason.trim()) || 'Reissued after reveal failure';

  const result = await runInTransaction(async (session) => {
    const voidedOld = await GiftCard.findOneAndUpdate(
      { _id: existing._id, restaurantId, status: 'ACTIVE', balancePaise: existing.faceValuePaise },
      {
        $set: {
          status: 'VOID',
          balancePaise: 0,
          voidedReason: voidReason,
          voidedBy: actorUserId,
          reissuedBy: actorUserId,
          reissuedAt: now,
        },
      },
      { new: true, ...(session ? { session } : {}) }
    );
    if (!voidedOld) {
      throw new AppError('Gift card could not be voided for reissue', 409, 'CANNOT_REISSUE_GIFTCARD');
    }

    const [createdNew] = await GiftCard.create(
      [
        {
          restaurantId,
          branchId: existing.branchId,
          codeHash: generated.codeHash,
          codeLast4: generated.last4,
          faceValuePaise: existing.faceValuePaise,
          balancePaise: existing.faceValuePaise,
          status: 'ACTIVE',
          purchaserCustomerId: existing.purchaserCustomerId,
          purchaserPhone: existing.purchaserPhone,
          purchaseChannel: existing.purchaseChannel,
          recipient: existing.recipient,
          expiresAt: existing.expiresAt,
          paymentRef: existing.paymentRef,
          paymentMode: existing.paymentMode,
          razorpayOrderId: existing.razorpayOrderId,
          razorpayPaymentId: existing.razorpayPaymentId,
          activatedAt: now,
          reissuedFromId: existing._id,
          issuedByUserId: actorUserId,
          idempotencyKey: `reissue:${existing._id.toString()}`,
        },
      ],
      session ? { session } : undefined
    );

    const linkedOld = await GiftCard.findByIdAndUpdate(
      existing._id,
      { $set: { reissuedToId: createdNew._id } },
      { new: true, ...(session ? { session } : {}) }
    );

    await LoyaltyIncident.updateMany(
      { restaurantId, giftCardId: existing._id, kind: 'GIFTCARD_REVEAL_FAILED', status: 'OPEN' },
      {
        $set: {
          status: 'RESOLVED',
          action: 'RECOVERED',
          resolutionNote: `Reissued as gift card ${createdNew._id.toString()} (${voidReason})`,
          resolvedAt: now,
          resolvedBy: actorUserId,
        },
      },
      session ? { session } : undefined
    );

    await AuditLog.create(
      [
        {
          restaurantId,
          actorUserId,
          action: 'GIFTCARD_REISSUE',
          targetType: 'GiftCard',
          targetId: existing._id.toString(),
          metadata: {
            oldGiftCardId: existing._id.toString(),
            newGiftCardId: createdNew._id.toString(),
            faceValuePaise: existing.faceValuePaise,
            reason: voidReason,
          },
          at: now,
        },
      ],
      session ? { session } : undefined
    );

    return { oldCard: linkedOld || voidedOld, newCard: createdNew };
  });

  publishLoyaltyEvent({
    type: 'GIFTCARD_ISSUED',
    restaurantId: restaurantId.toString(),
    giftCardId: result.newCard._id.toString(),
    faceValuePaise: result.newCard.faceValuePaise,
    channel: result.newCard.purchaseChannel,
    recipientPhoneLast4: result.newCard.recipient?.phoneLast4,
  });

  return { oldCard: result.oldCard, newCard: result.newCard, code: generated.formatted };
}

export async function extendGiftCardExpiry(params: {
  restaurantId: string;
  giftCardId: string;
  extendMonths?: number;
  expiresAt?: Date;
}): Promise<IGiftCard> {
  const card = await GiftCard.findOne({ _id: params.giftCardId, restaurantId: params.restaurantId });
  if (!card) throw new AppError('Gift card not found', 404, 'GIFTCARD_NOT_FOUND');
  if (card.status === 'REDEEMED' || card.status === 'VOID') {
    throw new AppError(`Cannot extend gift card with status ${card.status}`, 400, 'INVALID_GIFTCARD_STATUS');
  }

  let nextExpiry: Date;
  if (params.expiresAt) {
    nextExpiry = new Date(params.expiresAt);
  } else {
    const base = card.expiresAt > new Date() ? card.expiresAt : new Date();
    nextExpiry = addMonthsUTC(base, Math.max(1, params.extendMonths || 6));
  }

  const nextStatus = card.status === 'EXPIRED' && nextExpiry > new Date() ? 'ACTIVE' : card.status;
  const updated = await GiftCard.findByIdAndUpdate(
    card._id,
    { $set: { expiresAt: nextExpiry, status: nextStatus, expiringNotifiedAt: null } },
    { new: true }
  );
  return updated!;
}

/**
 * Daily 03:30 IST job: expires due ACTIVE gift cards and emits 3-day expiring notice once per card.
 */
export async function expireGiftCardsCron(now: Date = new Date()): Promise<{
  expiredCount: number;
  notifiedCount: number;
}> {
  const expRes = await GiftCard.updateMany(
    { status: 'ACTIVE', expiresAt: { $lte: now } },
    { $set: { status: 'EXPIRED', balancePaise: 0 } }
  );

  const horizon = new Date(now.getTime() + 3 * 24 * 60 * 60 * 1000);
  const expiringSoon = await GiftCard.find({
    status: 'ACTIVE',
    expiresAt: { $gt: now, $lte: horizon },
    expiringNotifiedAt: null,
  })
    .select('_id restaurantId faceValuePaise expiresAt')
    .limit(500)
    .lean();

  let notifiedCount = 0;
  for (const gc of expiringSoon) {
    const marked = await GiftCard.findOneAndUpdate(
      { _id: gc._id, expiringNotifiedAt: null },
      { $set: { expiringNotifiedAt: now } },
      { new: true }
    );
    if (marked) {
      notifiedCount += 1;
      publishLoyaltyEvent({
        type: 'GIFTCARD_EXPIRING',
        restaurantId: gc.restaurantId.toString(),
        giftCardId: gc._id.toString(),
        faceValuePaise: gc.faceValuePaise,
        expiresAt: gc.expiresAt.toISOString(),
      });
    }
  }

  return { expiredCount: expRes.modifiedCount || 0, notifiedCount };
}
