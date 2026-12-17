import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { redis } from '../../config/redis';
import { Customer } from '../../models/Customer';
import { getOrInitSettings } from '../loyaltyEngine';
import { sendOTP } from '../smsService';
import { AppError } from '../../utils/AppError';
import { getOrInitWalletSettings } from './core';
import { inrToPaise } from './rules';

const WALLET_OTP_TTL_SECONDS = 10 * 60;
const WALLET_TOKEN_TTL_SECONDS = 5 * 60;

// In-memory fallbacks when Redis is unavailable (single-node / test env)
const fallbackOtpStore = new Map<string, { hash: string; amountPaise: number; expAt: number }>();
const fallbackTokenJti = new Map<string, number>();

function otpRedisKey(restaurantId: string, customerId: string): string {
  return `wallet:otp:${restaurantId}:${customerId}`;
}

function jtiRedisKey(jti: string): string {
  return `wallet:otptok:${jti}`;
}

export async function requestPosWalletSpendOtp(params: {
  restaurantId: string;
  customerPhone: string;
  amountINR: number;
}): Promise<{ sent: boolean; message: string }> {
  const { restaurantId, customerPhone, amountINR } = params;
  const settings = await getOrInitWalletSettings(restaurantId);
  if (!settings.walletEnabled) {
    throw new AppError('Store wallet is currently disabled', 400, 'WALLET_DISABLED');
  }

  const customer = await Customer.findByPhone(restaurantId, customerPhone);
  if (!customer) {
    throw new AppError('Customer not found', 404, 'CUSTOMER_NOT_FOUND');
  }

  const amountPaise = inrToPaise(amountINR);
  if (amountPaise <= 0) {
    throw new AppError('Invalid spend amount', 400, 'INVALID_AMOUNT');
  }

  const otp = crypto.randomInt(100000, 999999).toString();
  const hash = await bcrypt.hash(otp, 10);
  const key = otpRedisKey(restaurantId, customer._id.toString());
  const payload = JSON.stringify({ hash, amountPaise });

  if (redis.status === 'ready') {
    try {
      await redis.set(key, payload, 'EX', WALLET_OTP_TTL_SECONDS);
    } catch {
      fallbackOtpStore.set(key, { hash, amountPaise, expAt: Date.now() + WALLET_OTP_TTL_SECONDS * 1000 });
    }
  } else {
    fallbackOtpStore.set(key, { hash, amountPaise, expAt: Date.now() + WALLET_OTP_TTL_SECONDS * 1000 });
  }

  const loyaltySettings = await getOrInitSettings(restaurantId);
  let smsSent = false;
  if (loyaltySettings.msg91AuthKey) {
    smsSent = await sendOTP(customerPhone, otp, {
      authKey: loyaltySettings.msg91AuthKey,
      senderId: loyaltySettings.msg91SenderId,
      language: loyaltySettings.smsLanguage,
    });
  }

  return {
    sent: smsSent,
    message: smsSent ? 'Wallet OTP sent to customer' : 'Wallet OTP generated (SMS gateway not configured)',
  };
}

export async function verifyPosWalletSpendOtp(params: {
  restaurantId: string;
  customerPhone: string;
  amountINR: number;
  otp: string;
}): Promise<{ walletOtpToken: string; expiresInSeconds: number; amountPaise: number }> {
  const { restaurantId, customerPhone, amountINR, otp } = params;
  const customer = await Customer.findByPhone(restaurantId, customerPhone);
  if (!customer) {
    throw new AppError('Customer not found', 404, 'CUSTOMER_NOT_FOUND');
  }

  const amountPaise = inrToPaise(amountINR);
  const key = otpRedisKey(restaurantId, customer._id.toString());

  let stored: { hash: string; amountPaise: number } | null = null;
  if (redis.status === 'ready') {
    try {
      const raw = await redis.get(key);
      if (raw) stored = JSON.parse(raw);
    } catch {
      stored = null;
    }
  }
  if (!stored) {
    const fb = fallbackOtpStore.get(key);
    if (fb && fb.expAt > Date.now()) {
      stored = { hash: fb.hash, amountPaise: fb.amountPaise };
    }
  }

  if (!stored) {
    throw new AppError('No active wallet OTP found or OTP expired', 401, 'OTP_EXPIRED');
  }

  if (stored.amountPaise < amountPaise) {
    throw new AppError('OTP was requested for a lower wallet amount', 401, 'OTP_AMOUNT_MISMATCH');
  }

  const match = await bcrypt.compare(otp, stored.hash);
  if (!match) {
    throw new AppError('Invalid wallet OTP', 401, 'INVALID_OTP');
  }

  // Clear OTP once verified
  fallbackOtpStore.delete(key);
  if (redis.status === 'ready') {
    try {
      await redis.del(key);
    } catch { /* ignore */ }
  }

  const JWT_SECRET = process.env.JWT_SECRET;
  if (!JWT_SECRET) {
    throw new AppError('Server misconfiguration', 500, 'SERVER_MISCONFIG');
  }

  const jti = crypto.randomUUID();
  const jKey = jtiRedisKey(jti);
  if (redis.status === 'ready') {
    try {
      await redis.set(jKey, '1', 'EX', WALLET_TOKEN_TTL_SECONDS);
    } catch {
      fallbackTokenJti.set(jti, Date.now() + WALLET_TOKEN_TTL_SECONDS * 1000);
    }
  } else {
    fallbackTokenJti.set(jti, Date.now() + WALLET_TOKEN_TTL_SECONDS * 1000);
  }

  const walletOtpToken = jwt.sign(
    {
      type: 'wallet_spend_otp',
      jti,
      restaurantId: restaurantId.toString(),
      customerId: customer._id.toString(),
      amountPaise,
    },
    JWT_SECRET,
    { expiresIn: WALLET_TOKEN_TTL_SECONDS }
  );

  return { walletOtpToken, expiresInSeconds: WALLET_TOKEN_TTL_SECONDS, amountPaise };
}

/**
 * Verifies and atomically consumes a single-use wallet spend OTP token.
 */
export async function consumePosWalletSpendOtpToken(params: {
  token: string | undefined;
  restaurantId: string;
  customerId: string;
  requiredAmountPaise: number;
}): Promise<void> {
  const { token, restaurantId, customerId, requiredAmountPaise } = params;
  if (!token) {
    throw new AppError('Customer OTP verification is required for this wallet spend', 400, 'WALLET_OTP_REQUIRED');
  }

  const JWT_SECRET = process.env.JWT_SECRET;
  if (!JWT_SECRET) {
    throw new AppError('Server misconfiguration', 500, 'SERVER_MISCONFIG');
  }

  let decoded: any;
  try {
    decoded = jwt.verify(token, JWT_SECRET);
  } catch {
    throw new AppError('Wallet OTP verification expired or invalid', 401, 'WALLET_OTP_INVALID');
  }

  if (
    decoded?.type !== 'wallet_spend_otp' ||
    !decoded?.jti ||
    String(decoded.restaurantId) !== String(restaurantId) ||
    String(decoded.customerId) !== String(customerId)
  ) {
    throw new AppError('Wallet OTP token does not match customer or restaurant', 401, 'WALLET_OTP_MISMATCH');
  }

  if (Number(decoded.amountPaise || 0) < requiredAmountPaise) {
    throw new AppError('Wallet OTP token amount is less than the requested spend amount', 401, 'WALLET_OTP_AMOUNT_MISMATCH');
  }

  // Atomically consume single-use jti
  const jKey = jtiRedisKey(decoded.jti);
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
    throw new AppError('Wallet OTP token has already been used or expired', 401, 'WALLET_OTP_REPLAYED');
  }
}
