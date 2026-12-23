import crypto from 'crypto';
import { getCurrencyMeta, PaymentGatewayProvider } from '@restaurant/types';

export type ResolvedOnlineGateway = 'RAZORPAY' | 'STRIPE';

export function getStripeSecretKey(): string {
  return (process.env.STRIPE_SECRET_KEY || '').trim();
}

export function getStripeWebhookSecret(): string {
  return (process.env.STRIPE_WEBHOOK_SECRET || '').trim();
}

export function getStripeApiBaseUrl(): string {
  return (process.env.STRIPE_API_BASE_URL || 'https://api.stripe.com').replace(/\/+$/, '');
}

export function isStripeConfigured(): boolean {
  return Boolean(getStripeSecretKey());
}

/**
 * Resolves which online gateway should handle checkout for a given restaurant.
 * - 'STRIPE' uses Stripe if STRIPE_SECRET_KEY is configured, otherwise falls back to RAZORPAY.
 * - 'RAZORPAY' always uses Razorpay.
 * - 'AUTO' selects Stripe automatically for non-INR currencies when Stripe is configured,
 *   keeping INR restaurants 100% on Razorpay.
 */
export function resolveOnlineGateway(
  preference?: PaymentGatewayProvider | string | null,
  currencyCode = 'INR'
): ResolvedOnlineGateway {
  const pref = String(preference || 'AUTO').toUpperCase();
  const stripeReady = isStripeConfigured();
  if (pref === 'STRIPE' && stripeReady) {
    return 'STRIPE';
  }
  if (pref === 'RAZORPAY') {
    return 'RAZORPAY';
  }
  const upperCurrency = (currencyCode || 'INR').trim().toUpperCase();
  if (pref === 'AUTO' && upperCurrency !== 'INR' && stripeReady) {
    return 'STRIPE';
  }
  return 'RAZORPAY';
}

/**
 * Converts a human currency amount to Stripe smallest-unit integer.
 * Stripe always bills 3-decimal currencies (BHD/KWD/OMR) in 1000-unit multiples,
 * 0-decimal currencies (JPY) at 1x, and standard currencies at 100x.
 */
export function toStripeUnitAmount(amount: number, currencyCode = 'INR'): number {
  const meta = getCurrencyMeta(currencyCode);
  const scale = meta.decimals === 0 ? 1 : meta.decimals === 3 ? 1000 : 100;
  const units = Math.round((Number(amount) || 0) * scale);
  if (meta.decimals === 3) {
    return Math.round(units / 10) * 10;
  }
  return units;
}

export function fromStripeUnitAmount(unitAmount: number, currencyCode = 'INR'): number {
  const meta = getCurrencyMeta(currencyCode);
  const scale = meta.decimals === 0 ? 1 : meta.decimals === 3 ? 1000 : 100;
  return +(Math.round(unitAmount) / scale).toFixed(meta.decimals);
}

export interface CreateStripeCheckoutParams {
  amountMajor: number;
  currencyCode: string;
  productName: string;
  productDescription?: string;
  successUrl: string;
  cancelUrl: string;
  clientReferenceId: string;
  metadata: Record<string, string>;
  customerEmail?: string;
  idempotencyKey?: string;
}

export interface StripeCheckoutSessionResult {
  id: string;
  url: string;
  payment_intent?: string | null;
  amount_total?: number | null;
  currency?: string;
}

/**
 * Zero-dependency Stripe Checkout Session creator using Node 20 native fetch.
 */
export async function createStripeCheckoutSession(
  params: CreateStripeCheckoutParams
): Promise<StripeCheckoutSessionResult> {
  const secretKey = getStripeSecretKey();
  if (!secretKey) {
    throw new Error('STRIPE_SECRET_KEY is not configured');
  }

  const unitAmount = toStripeUnitAmount(params.amountMajor, params.currencyCode);
  if (!Number.isFinite(unitAmount) || unitAmount <= 0) {
    throw new Error('Stripe unit_amount must be greater than zero');
  }

  const form = new URLSearchParams();
  form.set('mode', 'payment');
  form.set('success_url', params.successUrl);
  form.set('cancel_url', params.cancelUrl);
  form.set('client_reference_id', params.clientReferenceId);
  form.set('line_items[0][quantity]', '1');
  form.set('line_items[0][price_data][currency]', params.currencyCode.toLowerCase());
  form.set('line_items[0][price_data][unit_amount]', String(unitAmount));
  form.set('line_items[0][price_data][product_data][name]', params.productName.slice(0, 120));
  if (params.productDescription) {
    form.set(
      'line_items[0][price_data][product_data][description]',
      params.productDescription.slice(0, 240)
    );
  }
  if (params.customerEmail) {
    form.set('customer_email', params.customerEmail);
  }

  for (const [k, v] of Object.entries(params.metadata)) {
    if (v !== undefined && v !== null) {
      form.set(`metadata[${k}]`, String(v).slice(0, 500));
    }
  }

  const headers: Record<string, string> = {
    Authorization: `Bearer ${secretKey}`,
    'Content-Type': 'application/x-www-form-urlencoded',
  };
  if (params.idempotencyKey) {
    headers['Idempotency-Key'] = params.idempotencyKey.slice(0, 255);
  }

  const resp = await fetch(`${getStripeApiBaseUrl()}/v1/checkout/sessions`, {
    method: 'POST',
    headers,
    body: form.toString(),
  });

  const data = (await resp.json().catch(() => ({}))) as any;
  if (!resp.ok || !data?.id || !data?.url) {
    const msg = data?.error?.message || `Stripe Checkout API error (${resp.status})`;
    throw new Error(msg);
  }

  return {
    id: String(data.id),
    url: String(data.url),
    payment_intent: data.payment_intent ? String(data.payment_intent) : null,
    amount_total: typeof data.amount_total === 'number' ? data.amount_total : null,
    currency: data.currency ? String(data.currency).toUpperCase() : undefined,
  };
}

/**
 * Verifies Stripe `Stripe-Signature` header (`t=<ts>,v1=<hmac_hex>`) using timingSafeEqual
 * and enforces a 300s replay tolerance window.
 */
export function verifyStripeWebhookSignature(
  rawBody: string | Buffer,
  signatureHeader: string | undefined,
  webhookSecret = getStripeWebhookSecret(),
  toleranceSeconds = 300,
  nowUnixSeconds = Math.floor(Date.now() / 1000)
): boolean {
  if (!signatureHeader || !webhookSecret) return false;
  const parts = String(signatureHeader)
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);

  let timestamp = 0;
  const v1Signatures: string[] = [];
  for (const part of parts) {
    const eqIdx = part.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = part.slice(0, eqIdx).trim();
    const val = part.slice(eqIdx + 1).trim();
    if (key === 't') {
      timestamp = Number(val);
    } else if (key === 'v1') {
      v1Signatures.push(val);
    }
  }

  if (!Number.isFinite(timestamp) || timestamp <= 0 || v1Signatures.length === 0) {
    return false;
  }
  if (Math.abs(nowUnixSeconds - timestamp) > toleranceSeconds) {
    return false;
  }

  const payload = Buffer.isBuffer(rawBody) ? rawBody.toString('utf8') : String(rawBody || '');
  const signedPayload = `${timestamp}.${payload}`;
  const expected = crypto.createHmac('sha256', webhookSecret).update(signedPayload).digest('hex');
  const expectedBuf = Buffer.from(expected, 'utf8');

  for (const sig of v1Signatures) {
    const sigBuf = Buffer.from(sig, 'utf8');
    if (sigBuf.length === expectedBuf.length && crypto.timingSafeEqual(sigBuf, expectedBuf)) {
      return true;
    }
  }
  return false;
}
