import crypto from 'crypto';
import jwt from 'jsonwebtoken';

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

/**
 * Constant-time string comparison using SHA-256 digests so lengths do not leak via timing.
 */
export function constantTimeEqual(a: string, b: string): boolean {
  const hashA = crypto.createHash('sha256').update(String(a)).digest();
  const hashB = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

/**
 * Neutralize spreadsheet formula injection (=, +, -, @, tab, CR) on CSV/Excel cells.
 */
export function sanitizeSpreadsheetCell(value: unknown): string {
  const str = value == null ? '' : String(value);
  if (/^[=+\-@\t\r]/.test(str)) {
    return `'${str}`;
  }
  return str;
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

const TABLE_SESSION_AUDIENCE = 'bhojantech-customer-table';
const ORDER_SESSION_AUDIENCE = 'bhojantech-customer-order';
const CUSTOMER_TOKEN_ISSUER = 'bhojantech-api';

export interface TableSessionTokenPayload {
  typ: 'TABLE_SESSION';
  restaurantId: string;
  branchId?: string;
  tableId: string;
  tableNumber: string;
  qrVersion: number;
}

export interface OrderSessionTokenPayload {
  typ: 'ORDER_SESSION';
  orderId: string;
  restaurantId: string;
  tableId?: string;
}

function getCustomerSessionSecret(): string {
  const secret = process.env.JWT_SECRET;
  if (!secret) {
    throw new Error('FATAL: JWT_SECRET environment variable must be set');
  }
  return secret;
}

export function signTableQr(restaurantId: string, tableId: string, qrVersion = 1): string {
  return crypto
    .createHmac('sha256', getSigningSecret())
    .update(`qr_table:${restaurantId}:${tableId}:${qrVersion}`)
    .digest('base64url');
}

export function verifyTableQrSignature(
  restaurantId: string,
  tableId: string,
  qrVersion: number,
  sig: string | undefined
): boolean {
  if (!sig || typeof sig !== 'string' || !Number.isInteger(qrVersion) || qrVersion < 1) {
    return false;
  }
  const expected = signTableQr(restaurantId, tableId, qrVersion);
  const expectedBuf = Buffer.from(expected, 'utf8');
  const providedBuf = Buffer.from(sig.trim(), 'utf8');
  if (expectedBuf.length !== providedBuf.length) return false;
  return crypto.timingSafeEqual(expectedBuf, providedBuf);
}

export function buildSignedTableQrUrl(
  baseUrl: string,
  restaurantId: string,
  tableId: string,
  qrVersion = 1
): string {
  const base = baseUrl.replace(/\/+$/, '');
  const sig = signTableQr(restaurantId, tableId, qrVersion);
  return `${base}/table/${restaurantId}/${tableId}?v=${qrVersion}&sig=${sig}`;
}

export function mintTableSessionToken(payload: Omit<TableSessionTokenPayload, 'typ'>): string {
  return jwt.sign(
    { typ: 'TABLE_SESSION', ...payload },
    getCustomerSessionSecret(),
    {
      algorithm: 'HS256',
      expiresIn: '6h',
      issuer: CUSTOMER_TOKEN_ISSUER,
      audience: TABLE_SESSION_AUDIENCE,
    }
  );
}

export function verifyTableSessionToken(token: string | undefined): TableSessionTokenPayload | null {
  if (!token || typeof token !== 'string') return null;
  try {
    const decoded = jwt.verify(token.trim(), getCustomerSessionSecret(), {
      algorithms: ['HS256'],
      issuer: CUSTOMER_TOKEN_ISSUER,
      audience: TABLE_SESSION_AUDIENCE,
    }) as Partial<TableSessionTokenPayload>;
    if (
      decoded?.typ !== 'TABLE_SESSION' ||
      typeof decoded.restaurantId !== 'string' ||
      typeof decoded.tableId !== 'string' ||
      typeof decoded.qrVersion !== 'number'
    ) {
      return null;
    }
    return decoded as TableSessionTokenPayload;
  } catch {
    return null;
  }
}

export function mintOrderSessionToken(payload: Omit<OrderSessionTokenPayload, 'typ'>): string {
  return jwt.sign(
    { typ: 'ORDER_SESSION', ...payload },
    getCustomerSessionSecret(),
    {
      algorithm: 'HS256',
      expiresIn: '12h',
      issuer: CUSTOMER_TOKEN_ISSUER,
      audience: ORDER_SESSION_AUDIENCE,
    }
  );
}

export function verifyOrderSessionToken(token: string | undefined): OrderSessionTokenPayload | null {
  if (!token || typeof token !== 'string') return null;
  try {
    const decoded = jwt.verify(token.trim(), getCustomerSessionSecret(), {
      algorithms: ['HS256'],
      issuer: CUSTOMER_TOKEN_ISSUER,
      audience: ORDER_SESSION_AUDIENCE,
    }) as Partial<OrderSessionTokenPayload>;
    if (
      decoded?.typ !== 'ORDER_SESSION' ||
      typeof decoded.orderId !== 'string' ||
      typeof decoded.restaurantId !== 'string'
    ) {
      return null;
    }
    return decoded as OrderSessionTokenPayload;
  } catch {
    return null;
  }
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

export function getGiftCardRevealSecret(): string {
  const secret = process.env.GIFTCARD_REVEAL_KEY;
  if (secret && secret.length >= 16) {
    if (
      process.env.NODE_ENV === 'production' &&
      (secret === process.env.JWT_SECRET || secret === process.env.GIFTCARD_HMAC_SECRET)
    ) {
      throw new Error(
        'FATAL: GIFTCARD_REVEAL_KEY must be a dedicated secret, not reused from JWT_SECRET or GIFTCARD_HMAC_SECRET.'
      );
    }
    return secret;
  }
  if (process.env.NODE_ENV === 'production') {
    throw new Error('FATAL: GIFTCARD_REVEAL_KEY environment variable must be set (min 16 chars) in production.');
  }
  const devBase = process.env.JWT_SECRET || 'bhojantech-local-dev-giftcard-reveal-secret';
  return crypto.createHash('sha256').update(`giftcard-reveal:${devBase}`).digest('hex');
}

export function assertProductionWalletSecrets(): void {
  if (process.env.NODE_ENV === 'production') {
    getGiftCardHmacSecret();
    getGiftCardRevealSecret();
  }
}

/**
 * Encrypts short-lived transient sensitive values (e.g. post-webhook gift card reveal in Redis)
 * using AES-256-GCM and the dedicated GIFTCARD_REVEAL_KEY.
 */
export function encryptTransientSecret(plaintext: string): string {
  const key = crypto.createHash('sha256').update(getGiftCardRevealSecret()).digest();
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
    const key = crypto.createHash('sha256').update(getGiftCardRevealSecret()).digest();
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivHex, 'hex'));
    decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
    const dec = Buffer.concat([decipher.update(Buffer.from(encHex, 'hex')), decipher.final()]);
    return dec.toString('utf8');
  } catch {
    return null;
  }
}

export function maskPhoneNumber(phone: string | undefined | null): string {
  const digits = String(phone || '').replace(/\D/g, '');
  if (!digits) return '***';
  if (digits.length <= 4) return '****';
  return `******${digits.slice(-4)}`;
}

export interface UnsubscribeTokenPayload {
  restaurantId: string;
  customerId: string;
  purposes: string[];
  exp: number;
}

/**
 * Signs a compact URL-safe token bound to restaurantId, customerId, and allowed purposes (default 90 days).
 */
export function signUnsubscribeToken(params: {
  restaurantId: string;
  customerId: string;
  purposes?: string[];
  ttlDays?: number;
  nowMs?: number;
}): string {
  const {
    restaurantId,
    customerId,
    purposes = ['MARKETING', 'LOYALTY_UPDATES'],
    ttlDays = 90,
    nowMs = Date.now(),
  } = params;
  const payload: UnsubscribeTokenPayload = {
    restaurantId: String(restaurantId),
    customerId: String(customerId),
    purposes: Array.from(new Set(purposes)),
    exp: nowMs + ttlDays * 24 * 60 * 60 * 1000,
  };
  const body = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', getSigningSecret())
    .update(`unsub:${body}`)
    .digest('base64url');
  return `${body}.${sig}`;
}

export function verifyUnsubscribeToken(
  token: string | undefined | null,
  nowMs: number = Date.now()
): UnsubscribeTokenPayload | null {
  if (!token || typeof token !== 'string') return null;
  const parts = token.trim().split('.');
  if (parts.length !== 2) return null;
  const [body, sig] = parts;
  if (!body || !sig) return null;

  const expectedSig = crypto
    .createHmac('sha256', getSigningSecret())
    .update(`unsub:${body}`)
    .digest('base64url');
  const a = Buffer.from(expectedSig, 'utf8');
  const b = Buffer.from(sig, 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return null;
  }

  try {
    const decoded = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as UnsubscribeTokenPayload;
    if (
      !decoded?.restaurantId ||
      !decoded?.customerId ||
      !Array.isArray(decoded?.purposes) ||
      typeof decoded.exp !== 'number' ||
      nowMs > decoded.exp
    ) {
      return null;
    }
    return decoded;
  } catch {
    return null;
  }
}
