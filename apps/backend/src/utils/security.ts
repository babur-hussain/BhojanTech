import crypto from 'crypto';

/**
 * Constant-time HMAC-SHA256 verification that guards against missing secrets,
 * missing headers, and unequal buffer byte lengths (which throw in timingSafeEqual).
 */
export function verifyHmacSignature(
  payload: Buffer | string,
  signatureHeader: string | undefined,
  secret: string | undefined,
  encoding: 'hex' | 'base64' = 'hex'
): boolean {
  if (!secret || !signatureHeader) return false;

  const expected = crypto
    .createHmac('sha256', secret)
    .update(payload)
    .digest(encoding);

  const expectedBuf = Buffer.from(expected, 'utf8');
  const providedBuf = Buffer.from(signatureHeader.trim(), 'utf8');

  if (expectedBuf.length !== providedBuf.length) return false;
  return crypto.timingSafeEqual(expectedBuf, providedBuf);
}

/**
 * Escape special regex characters to prevent ReDoS on Mongo $regex queries.
 */
export function escapeRegex(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function getSigningSecret(): string {
  const secret = process.env.PUBLIC_LINK_SECRET || process.env.JWT_SECRET;
  if (!secret) {
    throw new Error('FATAL: JWT_SECRET or PUBLIC_LINK_SECRET must be set');
  }
  return secret;
}

/**
 * Generate a signed query string (?token=...&exp=...) for public invoice PDF links.
 */
export function buildSignedInvoicePdfUrl(apiBaseUrl: string, invoiceId: string, ttlDays = 30): string {
  const exp = Date.now() + ttlDays * 24 * 60 * 60 * 1000;
  const token = crypto
    .createHmac('sha256', getSigningSecret())
    .update(`invoice_pdf:${invoiceId}:${exp}`)
    .digest('hex');

  const base = apiBaseUrl.replace(/\/+$/, '');
  return `${base}/api/v1/public/invoice/${invoiceId}/pdf?exp=${exp}&token=${token}`;
}

export function verifyInvoicePdfToken(
  invoiceId: string,
  token: string | undefined,
  exp: string | undefined
): boolean {
  if (!token || !exp) return false;
  const expNum = Number(exp);
  if (!Number.isFinite(expNum) || Date.now() > expNum) return false;

  const expected = crypto
    .createHmac('sha256', getSigningSecret())
    .update(`invoice_pdf:${invoiceId}:${expNum}`)
    .digest('hex');

  const expectedBuf = Buffer.from(expected, 'utf8');
  const providedBuf = Buffer.from(token, 'utf8');
  if (expectedBuf.length !== providedBuf.length) return false;
  return crypto.timingSafeEqual(expectedBuf, providedBuf);
}

/**
 * Resolve PII field-encryption key. Requires FIELD_ENCRYPTION_SECRET (min 32 chars)
 * in production; derives from JWT_SECRET only in non-production environments.
 */
export function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export function getFieldEncryptionSecret(): string {
  const secret = process.env.FIELD_ENCRYPTION_SECRET;
  if (secret && secret.length >= 32) {
    return secret;
  }
  if (process.env.NODE_ENV === 'production') {
    throw new Error('FATAL: FIELD_ENCRYPTION_SECRET environment variable must be set (min 32 chars) in production.');
  }
  const devBase = process.env.JWT_SECRET || 'bhojantech-local-dev-secret-key-32ch';
  return crypto.createHash('sha256').update(devBase).digest('hex').slice(0, 32);
}

/**
 * Resolves the HMAC secret used for Gift Card code hashing.
 * Fails hard in production if GIFTCARD_HMAC_SECRET is missing or < 16 chars.
 */
export function getGiftCardHmacSecret(): string {
  const secret = process.env.GIFTCARD_HMAC_SECRET;
  if (secret && secret.length >= 16) {
    return secret;
  }
  if (process.env.NODE_ENV === 'production') {
    throw new Error('FATAL: GIFTCARD_HMAC_SECRET environment variable must be set (min 16 chars) in production.');
  }
  const devBase = process.env.JWT_SECRET || 'bhojantech-local-dev-giftcard-hmac-secret';
  return crypto.createHash('sha256').update(`giftcard:${devBase}`).digest('hex');
}

export function assertProductionWalletSecrets(): void {
  if (process.env.NODE_ENV === 'production') {
    getGiftCardHmacSecret();
  }
}

/**
 * Encrypts short-lived transient sensitive values (e.g. post-webhook gift card reveal in Redis)
 * using AES-256-GCM so plaintext gift card codes are never stored unencrypted anywhere.
 */
export function encryptTransientSecret(plaintext: string): string {
  const key = crypto.createHash('sha256').update(getGiftCardHmacSecret()).digest();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('hex')}.${tag.toString('hex')}.${enc.toString('hex')}`;
}

export function decryptTransientSecret(payload: string): string | null {
  try {
    const parts = payload.split('.');
    if (parts.length !== 3) return null;
    const [ivHex, tagHex, encHex] = parts;
    const key = crypto.createHash('sha256').update(getGiftCardHmacSecret()).digest();
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivHex, 'hex'));
    decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
    const dec = Buffer.concat([decipher.update(Buffer.from(encHex, 'hex')), decipher.final()]);
    return dec.toString('utf8');
  } catch {
    return null;
  }
}
