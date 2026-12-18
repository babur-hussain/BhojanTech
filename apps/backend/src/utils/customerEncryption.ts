import crypto from 'crypto';
import { getFieldEncryptionSecret } from './security';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { decrypt: mfeDecrypt } = require('mongoose-field-encryption') as {
  decrypt: (encryptedHex: string, secret: string, opts?: { notifyDecryptFails?: boolean }) => string;
};

export const CUSTOMER_PHONE_COMPANION_FIELDS = '__enc_phone __enc_phone_d';
export const CUSTOMER_PHONE_SELECT = 'phone __enc_phone __enc_phone_d';

const ENCRYPTED_HEX_RE = /^[0-9a-f]{32}:[0-9a-f]{16,}$/i;

function derivedEncryptionKey(): string {
  return crypto
    .createHash('sha256')
    .update(getFieldEncryptionSecret())
    .digest('hex')
    .substring(0, 32);
}

/**
 * Ensures Mongoose `.select(...)` or `.populate(..., select)` includes
 * `mongoose-field-encryption`'s companion fields whenever `phone` is selected.
 */
export function withEncryptedPhoneSelect(selectStr: string): string {
  const trimmed = selectStr.trim();
  if (!trimmed) return trimmed;

  const tokens = trimmed.split(/\s+/);
  // Exclusion projection (e.g. "-otp -otpExpiresAt") already includes phone + companion fields
  if (tokens.some((t) => t.startsWith('-')) && !tokens.some((t) => !t.startsWith('-'))) {
    return trimmed;
  }

  if (tokens.includes('phone') || tokens.includes('+phone')) {
    const out = [...tokens];
    if (!out.includes('__enc_phone')) out.push('__enc_phone');
    if (!out.includes('__enc_phone_d')) out.push('__enc_phone_d');
    return out.join(' ');
  }
  return trimmed;
}

/**
 * Decrypts a raw `Customer.phone` value if encrypted, returning plaintext safely.
 * Works identically on Mongoose Documents and `.lean()` POJOs / aggregation rows.
 */
export function decryptCustomerPhone(phone: unknown, encryptedFlag?: boolean): string {
  if (typeof phone !== 'string' || phone.length === 0) return '';
  if (encryptedFlag === false && !ENCRYPTED_HEX_RE.test(phone)) {
    return phone;
  }
  if (encryptedFlag === true || ENCRYPTED_HEX_RE.test(phone)) {
    try {
      const plain = mfeDecrypt(phone, derivedEncryptionKey(), { notifyDecryptFails: false });
      if (plain) return plain;
    } catch {
      // Fall through cleanly if already plaintext or malformed
    }
  }
  return phone;
}

/**
 * Decrypts `phone` in-place (for `.lean()`, `.cursor()`, or `.populate()` results).
 * Strips internal encryption markers from `.lean()` POJOs while leaving Mongoose Documents consistent.
 */
export function decryptCustomerRecord<T extends Record<string, any> | null | undefined>(doc: T): T {
  if (!doc || typeof doc !== 'object') return doc;
  const isMongooseDoc = typeof (doc as any).decryptFieldsSync === 'function' && typeof (doc as any).get === 'function';

  if (isMongooseDoc) {
    if ((doc as any).__enc_phone) {
      try {
        (doc as any).decryptFieldsSync();
      } catch {
        // Fallback below
      }
    }
    if (typeof (doc as any).phone === 'string' && ENCRYPTED_HEX_RE.test((doc as any).phone)) {
      (doc as any).phone = decryptCustomerPhone((doc as any).phone, true);
      (doc as any).__enc_phone = false;
    }
    return doc;
  }

  if (typeof (doc as any).phone === 'string') {
    (doc as any).phone = decryptCustomerPhone((doc as any).phone, (doc as any).__enc_phone);
  }
  if ('__enc_phone' in doc) delete (doc as any).__enc_phone;
  if ('__enc_phone_d' in doc) delete (doc as any).__enc_phone_d;
  return doc;
}

export function decryptCustomerList<T extends Record<string, any>>(docs: T[]): T[] {
  for (const d of docs) {
    decryptCustomerRecord(d);
  }
  return docs;
}

export function decryptPopulatedCustomer<T extends { customerId?: any } | null | undefined>(doc: T): T {
  if (!doc || typeof doc !== 'object') return doc;
  if (doc.customerId && typeof doc.customerId === 'object' && 'phone' in doc.customerId) {
    decryptCustomerRecord(doc.customerId);
  }
  return doc;
}

export function decryptPopulatedCustomerList<T extends { customerId?: any }>(docs: T[]): T[] {
  for (const d of docs) {
    decryptPopulatedCustomer(d);
  }
  return docs;
}
