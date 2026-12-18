import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { redis } from '../../config/redis';
import { Customer, decryptCustomerRecord } from '../../models/Customer';
import { getOrInitSettings } from '../loyaltyEngine';
import { getOrInitWalletSettings } from './core';
import { sendOTP } from '../smsService';
import { AppError } from '../../utils/AppError';
import { isKillSwitchActive } from '../../utils/killSwitches';
import { inrToPaise } from './rules';

export type PosOtpPurpose = 'WALLET_SPEND' | 'POINTS_REDEEM';

const OTP_TTL_SECONDS = 10 * 60;
const TOKEN_TTL_SECONDS = 5 * 60;

// In-memory fallbacks when Redis is unavailable (single-node / test env)
const fallbackOtpStore = new Map<string, { hash: string; value: number; expAt: number }>();
const fallbackTokenJti = new Map<string, number>();

let otpTestHook: ((info: { purpose: PosOtpPurpose; restaurantId: string; customerId: string; phone: string; otp: string; value: number }) => void) | null = null;

/** Test-only hook to observe generated OTPs without exposing OTPs in HTTP responses. */
export function setOtpTestHookForTesting(
  fn: ((info: { purpose: PosOtpPurpose; restaurantId: string; customerId: string; phone: string; otp: string; value: number }) => void) | null
): void {
  if (process.env.NODE_ENV !== 'test') return;
  otpTestHook = fn;
}

function otpRedisKey(purpose: PosOtpPurpose, restaurantId: string, customerId: string): string {
  return purpose === 'WALLET_SPEND'
    ? `wallet:otp:${restaurantId}:${customerId}`
    : `pos_otp:${purpose}:${restaurantId}:${customerId}`;
}

function jtiRedisKey(purpose: PosOtpPurpose, jti: string): string {
  return purpose === 'WALLET_SPEND' ? `wallet:otptok:${jti}` : `pos_otptok:${purpose}:${jti}`;
}

async function resolveCustomerForOtp(params: {
  restaurantId: string;
  customerPhone?: string;
  customerId?: string;
}) {
  if (params.customerId) {
    const c = decryptCustomerRecord(
      await Customer.findOne({ _id: params.customerId, restaurantId: params.restaurantId })
    );
    if (c) return c;
  }
  if (params.customerPhone) {
    const c = await Customer.findByPhone(params.restaurantId, params.customerPhone);
    if (c) return decryptCustomerRecord(c);
  }
  return null;
}

export async function requestPosOtp(params: {
  purpose: PosOtpPurpose;
  restaurantId: string;
  customerPhone?: string;
  customerId?: string;
  boundValue: number; // amountPaise for WALLET_SPEND, points for POINTS_REDEEM
}): Promise<{ sent: boolean; message: string }> {
  const { purpose, restaurantId, customerPhone, customerId, boundValue } = params;
  const customer = await resolveCustomerForOtp({ restaurantId, customerPhone, customerId });
  if (!customer) {
    throw new AppError('Customer not found', 404, 'CUSTOMER_NOT_FOUND');
  }
  if (!Number.isFinite(boundValue) || boundValue <= 0) {
    throw new AppError('Invalid OTP bound value', 400, 'INVALID_AMOUNT');
  }

  const otp = crypto.randomInt(100000, 999999).toString();
  const hash = await bcrypt.hash(otp, 10);
  const key = otpRedisKey(purpose, restaurantId, customer._id.toString());
  const payload = JSON.stringify({ hash, value: boundValue });

  if (redis.status === 'ready') {
    try {
      await redis.set(key, payload, 'EX', OTP_TTL_SECONDS);
    } catch {
      fallbackOtpStore.set(key, { hash, value: boundValue, expAt: Date.now() + OTP_TTL_SECONDS * 1000 });
    }
  } else {
    fallbackOtpStore.set(key, { hash, value: boundValue, expAt: Date.now() + OTP_TTL_SECONDS * 1000 });
  }

  if (process.env.NODE_ENV === 'test' && otpTestHook) {
    otpTestHook({
      purpose,
      restaurantId,
      customerId: customer._id.toString(),
      phone: customer.phone,
      otp,
      value: boundValue,
    });
  }

  const loyaltySettings = await getOrInitSettings(restaurantId);
  let smsSent = false;
  if (loyaltySettings.msg91AuthKey && customer.phone) {
    smsSent = await sendOTP(customer.phone, otp, {
      authKey: loyaltySettings.msg91AuthKey,
      senderId: loyaltySettings.msg91SenderId,
      language: loyaltySettings.smsLanguage,
    });
  }

  const label = purpose === 'POINTS_REDEEM' ? 'Points redemption OTP' : 'Wallet OTP';
  return {
    sent: smsSent,
    message: smsSent ? `${label} sent to customer` : `${label} generated (SMS gateway not configured)`,
  };
}

export async function verifyPosOtp(params: {
  purpose: PosOtpPurpose;
  restaurantId: string;
  customerPhone?: string;
  customerId?: string;
  boundValue: number;
  otp: string;
}): Promise<{ token: string; expiresInSeconds: number; boundValue: number; customerId: string }> {
  const { purpose, restaurantId, customerPhone, customerId, boundValue, otp } = params;
  const customer = await resolveCustomerForOtp({ restaurantId, customerPhone, customerId });
  if (!customer) {
    throw new AppError('Customer not found', 404, 'CUSTOMER_NOT_FOUND');
  }

  const key = otpRedisKey(purpose, restaurantId, customer._id.toString());
  let stored: { hash: string; value: number } | null = null;

  if (redis.status === 'ready') {
    try {
      const raw = await redis.get(key);
      if (raw) {
        const parsed = JSON.parse(raw);
        stored = { hash: parsed.hash, value: Number(parsed.value ?? parsed.amountPaise ?? 0) };
      }
    } catch {
      stored = null;
    }
  }
  if (!stored) {
    const fb = fallbackOtpStore.get(key);
    if (fb && fb.expAt > Date.now()) {
      stored = { hash: fb.hash, value: fb.value };
    }
  }

  if (!stored) {
    throw new AppError('No active OTP found or OTP expired', 401, 'OTP_EXPIRED');
  }

  if (stored.value < boundValue) {
    throw new AppError(
      purpose === 'POINTS_REDEEM'
        ? 'OTP was requested for fewer points'
        : 'OTP was requested for a lower wallet amount',
      401,
      'OTP_AMOUNT_MISMATCH'
    );
  }

  const match = await bcrypt.compare(otp, stored.hash);
  if (!match) {
    throw new AppError('Invalid OTP', 401, 'INVALID_OTP');
  }

  fallbackOtpStore.delete(key);
  if (redis.status === 'ready') {
    try {
      await redis.del(key);
    } catch {
      /* ignore */
    }
  }

  const JWT_SECRET = process.env.JWT_SECRET;
  if (!JWT_SECRET) {
    throw new AppError('Server misconfiguration', 500, 'SERVER_MISCONFIG');
  }

  const jti = crypto.randomUUID();
  const jKey = jtiRedisKey(purpose, jti);
  if (redis.status === 'ready') {
    try {
      await redis.set(jKey, '1', 'EX', TOKEN_TTL_SECONDS);
    } catch {
      fallbackTokenJti.set(jti, Date.now() + TOKEN_TTL_SECONDS * 1000);
    }
  } else {
    fallbackTokenJti.set(jti, Date.now() + TOKEN_TTL_SECONDS * 1000);
  }

  const claims: Record<string, any> = {
    type: purpose === 'WALLET_SPEND' ? 'wallet_spend_otp' : 'pos_otp',
    purpose,
    jti,
    restaurantId: restaurantId.toString(),
    customerId: customer._id.toString(),
    boundValue,
    ...(purpose === 'WALLET_SPEND' ? { amountPaise: boundValue } : { points: boundValue }),
  };

  const token = jwt.sign(claims, JWT_SECRET, { expiresIn: TOKEN_TTL_SECONDS });
  return {
    token,
    expiresInSeconds: TOKEN_TTL_SECONDS,
    boundValue,
    customerId: customer._id.toString(),
  };
}

export async function consumePosOtpToken(params: {
  purpose: PosOtpPurpose;
  token: string | undefined;
  restaurantId: string;
  customerId: string;
  requiredValue: number;
}): Promise<void> {
  const { purpose, token, restaurantId, customerId, requiredValue } = params;
  const requiredCode = purpose === 'POINTS_REDEEM' ? 'POINTS_OTP_REQUIRED' : 'WALLET_OTP_REQUIRED';
  const invalidCode = purpose === 'POINTS_REDEEM' ? 'POINTS_OTP_INVALID' : 'WALLET_OTP_INVALID';
  const mismatchCode = purpose === 'POINTS_REDEEM' ? 'POINTS_OTP_MISMATCH' : 'WALLET_OTP_MISMATCH';
  const amtCode = purpose === 'POINTS_REDEEM' ? 'POINTS_OTP_AMOUNT_MISMATCH' : 'WALLET_OTP_AMOUNT_MISMATCH';
  const replayCode = purpose === 'POINTS_REDEEM' ? 'POINTS_OTP_REPLAYED' : 'WALLET_OTP_REPLAYED';

  if (!token) {
    throw new AppError(
      purpose === 'POINTS_REDEEM'
        ? 'Customer OTP verification is required for this points redemption'
        : 'Customer OTP verification is required for this wallet spend',
      400,
      requiredCode
    );
  }

  const JWT_SECRET = process.env.JWT_SECRET;
  if (!JWT_SECRET) {
    throw new AppError('Server misconfiguration', 500, 'SERVER_MISCONFIG');
  }

  let decoded: any;
  try {
    decoded = jwt.verify(token, JWT_SECRET);
  } catch {
    throw new AppError('OTP verification expired or invalid', 401, invalidCode);
  }

  const expectedType = purpose === 'WALLET_SPEND' ? 'wallet_spend_otp' : 'pos_otp';
  const purposeMatches = decoded?.purpose ? decoded.purpose === purpose : decoded?.type === expectedType;

  if (
    !purposeMatches ||
    !decoded?.jti ||
    String(decoded.restaurantId) !== String(restaurantId) ||
    String(decoded.customerId) !== String(customerId)
  ) {
    throw new AppError('OTP token does not match customer or restaurant', 401, mismatchCode);
  }

  const tokenValue = Number(decoded.boundValue ?? decoded.amountPaise ?? decoded.points ?? 0);
  if (tokenValue < requiredValue) {
    throw new AppError('OTP token value is less than the requested amount', 401, amtCode);
  }

  const jKey = jtiRedisKey(purpose, decoded.jti);
  let consumed = false;
  if (redis.status === 'ready') {
    try {
      const delCount = await redis.del(jKey);
      consumed = delCount > 0;
    } catch {
      consumed = false;
    }
  }
  if (!consumed) {
    const expAt = fallbackTokenJti.get(decoded.jti);
    if (expAt && expAt > Date.now()) {
      fallbackTokenJti.delete(decoded.jti);
      consumed = true;
    }
  }

  if (!consumed) {
    throw new AppError('OTP token has already been used or expired', 401, replayCode);
  }
}

// ─── Wallet Spend OTP Wrappers (backwards-compatible API) ────────────────────

export async function requestPosWalletSpendOtp(params: {
  restaurantId: string;
  customerPhone: string;
  amountINR: number;
}): Promise<{ sent: boolean; message: string }> {
  if (await isKillSwitchActive('WALLET_KILL_SWITCH')) {
    throw new AppError('Store wallet transactions are temporarily paused', 503, 'WALLET_KILL_SWITCH');
  }
  const settings = await getOrInitWalletSettings(params.restaurantId);
  if (!settings.walletEnabled) {
    throw new AppError('Store wallet is currently disabled', 400, 'WALLET_DISABLED');
  }
  const amountPaise = inrToPaise(params.amountINR);
  return requestPosOtp({
    purpose: 'WALLET_SPEND',
    restaurantId: params.restaurantId,
    customerPhone: params.customerPhone,
    boundValue: amountPaise,
  });
}

export async function verifyPosWalletSpendOtp(params: {
  restaurantId: string;
  customerPhone: string;
  amountINR: number;
  otp: string;
}): Promise<{ walletOtpToken: string; expiresInSeconds: number; amountPaise: number }> {
  const amountPaise = inrToPaise(params.amountINR);
  const res = await verifyPosOtp({
    purpose: 'WALLET_SPEND',
    restaurantId: params.restaurantId,
    customerPhone: params.customerPhone,
    boundValue: amountPaise,
    otp: params.otp,
  });
  return {
    walletOtpToken: res.token,
    expiresInSeconds: res.expiresInSeconds,
    amountPaise: res.boundValue,
  };
}

export async function consumePosWalletSpendOtpToken(params: {
  token: string | undefined;
  restaurantId: string;
  customerId: string;
  requiredAmountPaise: number;
}): Promise<void> {
  return consumePosOtpToken({
    purpose: 'WALLET_SPEND',
    token: params.token,
    restaurantId: params.restaurantId,
    customerId: params.customerId,
    requiredValue: params.requiredAmountPaise,
  });
}

// ─── Points Redemption OTP Wrappers ──────────────────────────────────────────

export function isPointsRedeemOtpRequired(
  settings: { redemptionOtpThresholdPoints?: number | null } | null | undefined,
  points: number
): boolean {
  const threshold = settings?.redemptionOtpThresholdPoints;
  return threshold != null && threshold > 0 && points >= threshold;
}

export async function requestPosPointsRedeemOtp(params: {
  restaurantId: string;
  customerPhone?: string;
  customerId?: string;
  points: number;
}): Promise<{ sent: boolean; message: string }> {
  if (await isKillSwitchActive('LOYALTY_REDEMPTION_KILL_SWITCH')) {
    throw new AppError('Loyalty points redemption is temporarily paused', 503, 'LOYALTY_REDEMPTION_KILL_SWITCH');
  }
  const settings = await getOrInitSettings(params.restaurantId);
  if (settings.isEnabled === false) {
    throw new AppError('Loyalty program is currently disabled', 400, 'LOYALTY_DISABLED');
  }
  const pts = Math.trunc(Number(params.points));
  if (!Number.isFinite(pts) || pts <= 0) {
    throw new AppError('Points must be a positive integer', 400, 'INVALID_POINTS');
  }
  return requestPosOtp({
    purpose: 'POINTS_REDEEM',
    restaurantId: params.restaurantId,
    customerPhone: params.customerPhone,
    customerId: params.customerId,
    boundValue: pts,
  });
}

export async function verifyPosPointsRedeemOtp(params: {
  restaurantId: string;
  customerPhone?: string;
  customerId?: string;
  points: number;
  otp: string;
}): Promise<{ pointsOtpToken: string; expiresInSeconds: number; points: number }> {
  const pts = Math.trunc(Number(params.points));
  const res = await verifyPosOtp({
    purpose: 'POINTS_REDEEM',
    restaurantId: params.restaurantId,
    customerPhone: params.customerPhone,
    customerId: params.customerId,
    boundValue: pts,
    otp: params.otp,
  });
  return {
    pointsOtpToken: res.token,
    expiresInSeconds: res.expiresInSeconds,
    points: res.boundValue,
  };
}

export async function consumePosPointsRedeemOtpToken(params: {
  token: string | undefined;
  restaurantId: string;
  customerId: string;
  requiredPoints: number;
}): Promise<void> {
  return consumePosOtpToken({
    purpose: 'POINTS_REDEEM',
    token: params.token,
    restaurantId: params.restaurantId,
    customerId: params.customerId,
    requiredValue: params.requiredPoints,
  });
}
