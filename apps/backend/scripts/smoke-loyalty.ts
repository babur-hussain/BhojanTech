/**
 * Staging & pre-release loyalty end-to-end smoke script (Task 2).
 *
 * Safety guard: refuses to run unless SMOKE_ALLOW_TARGET matches the target URL's host/hostname.
 * All created records are prefixed `SMOKE-` and cleaned up on exit where possible.
 * Never prints secrets or raw credentials.
 */
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import {
  assertNotProductionEnv,
  assertSafeSmokeTarget,
  formatSmokeTable,
  SmokeStepResult,
} from '../src/utils/opsGuards';

export { assertSafeSmokeTarget, formatSmokeTable, SmokeStepResult };

async function reqJson(
  baseUrl: string,
  method: string,
  urlPath: string,
  opts: { token?: string; body?: any; headers?: Record<string, string> } = {}
): Promise<{ status: number; json: any; text: string }> {
  const res = await fetch(`${baseUrl.replace(/\/$/, '')}${urlPath}`, {
    method,
    headers: {
      ...(opts.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(opts.token ? { Authorization: `Bearer ${opts.token}` } : {}),
      ...(opts.headers || {}),
    },
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  const text = await res.text();
  let json: any = {};
  try {
    json = text ? JSON.parse(text) : {};
  } catch {
    json = { raw: text };
  }
  return { status: res.status, json, text };
}

export async function runSmokeSuite(env: NodeJS.ProcessEnv = process.env): Promise<{
  ok: boolean;
  results: SmokeStepResult[];
}> {
  assertNotProductionEnv('smoke-loyalty.ts', env.NODE_ENV);
  const baseUrl = (env.SMOKE_BASE_URL || 'http://127.0.0.1:8080').trim();
  assertSafeSmokeTarget(baseUrl, env.SMOKE_ALLOW_TARGET);

  const results: SmokeStepResult[] = [];
  const prefix = `SMOKE-${Date.now()}`;
  const cleanups: Array<() => Promise<void>> = [];

  async function runStep(
    step: string,
    fn: () => Promise<{ status?: 'PASS' | 'SKIP'; detail: string } | string>
  ): Promise<void> {
    const t0 = performance.now();
    try {
      const out = await fn();
      const durationMs = +(performance.now() - t0).toFixed(1);
      if (typeof out === 'string') {
        results.push({ step, status: 'PASS', durationMs, detail: out });
      } else {
        results.push({ step, status: out.status || 'PASS', durationMs, detail: out.detail });
      }
    } catch (err: any) {
      const durationMs = +(performance.now() - t0).toFixed(1);
      results.push({
        step,
        status: 'FAIL',
        durationMs,
        detail: err?.message || String(err),
      });
    }
  }

  let ownerToken = env.SMOKE_OWNER_TOKEN?.trim() || '';
  const managerToken = env.SMOKE_MANAGER_TOKEN?.trim() || '';
  const waiterToken = env.SMOKE_WAITER_TOKEN?.trim() || '';
  const customerToken = env.SMOKE_CUSTOMER_TOKEN?.trim() || '';
  const customerPhone = env.SMOKE_CUSTOMER_PHONE?.trim() || '9000000099';
  const menuItemId = env.SMOKE_MENU_ITEM_ID?.trim() || '';
  const couponCode = env.SMOKE_COUPON_CODE?.trim() || '';
  const rewardId = env.SMOKE_REWARD_ID?.trim() || '';
  let smokeCustomerId = env.SMOKE_CUSTOMER_ID?.trim() || '';
  let lastCashOrderId = '';
  let issuedVoucherCode = '';
  let issuedGiftCardId = '';
  let issuedGiftCardCode = '';

  try {
    // 1. Login as each role (via pre-issued env tokens or Firebase login endpoint)
    await runStep('role-login-owner', async () => {
      if (!ownerToken && env.SMOKE_OWNER_FIREBASE_TOKEN) {
        const res = await reqJson(baseUrl, 'POST', '/api/auth/login', {
          body: { idToken: env.SMOKE_OWNER_FIREBASE_TOKEN },
        });
        if (res.status !== 200 || !res.json?.accessToken) {
          throw new Error(`Owner login failed (${res.status})`);
        }
        ownerToken = res.json.accessToken;
      }
      if (!ownerToken) throw new Error('SMOKE_OWNER_TOKEN or SMOKE_OWNER_FIREBASE_TOKEN is required');
      const me = await reqJson(baseUrl, 'GET', '/api/me/capabilities', { token: ownerToken });
      if (me.status !== 200) throw new Error(`Owner session check returned ${me.status}`);
      return 'Owner authenticated';
    });

    await runStep('role-login-staff', async () => {
      if (!waiterToken && !managerToken) {
        return { status: 'SKIP', detail: 'SMOKE_WAITER_TOKEN / SMOKE_MANAGER_TOKEN not provided' };
      }
      if (managerToken) {
        const r = await reqJson(baseUrl, 'GET', '/api/me/capabilities', { token: managerToken });
        if (r.status !== 200) throw new Error(`Manager capabilities returned ${r.status}`);
      }
      if (waiterToken) {
        const r = await reqJson(baseUrl, 'GET', '/api/me/capabilities', { token: waiterToken });
        if (r.status !== 200) throw new Error(`Waiter capabilities returned ${r.status}`);
      }
      return 'Staff role tokens verified';
    });

    await runStep('capabilities', async () => {
      const res = await reqJson(baseUrl, 'GET', '/api/me/capabilities', { token: ownerToken });
      if (res.status !== 200 || typeof res.json?.apiCapabilityVersion !== 'number') {
        throw new Error(`Invalid capabilities response (${res.status})`);
      }
      return `v${res.json.apiCapabilityVersion} flags loaded`;
    });

    await runStep('customer-lookup', async () => {
      const res = await reqJson(baseUrl, 'GET', `/api/billing/customer/${encodeURIComponent(customerPhone)}`, {
        token: ownerToken,
      });
      if (res.status !== 200 && res.status !== 404) {
        throw new Error(`Unexpected status ${res.status}`);
      }
      if (res.json?.customer?._id) smokeCustomerId = String(res.json.customer._id);
      return res.json?.customer ? 'Customer found' : 'New customer lookup OK (404)';
    });

    const billItems = menuItemId
      ? [{ menuItemId, quantity: 2 }]
      : [{ name: `${prefix} Combo`, priceAtOrderTime: 300, gstSlab: 5, quantity: 1 }];

    await runStep('bill-preview', async () => {
      const res = await reqJson(baseUrl, 'POST', '/api/billing/preview-direct', {
        token: ownerToken,
        body: { items: billItems, orderType: 'TAKEAWAY', customerPhone },
      });
      if (res.status !== 200 || typeof res.json?.grandTotalINR !== 'number') {
        throw new Error(`Preview failed (${res.status}): ${res.json?.error || res.text}`);
      }
      return `grandTotalINR=${res.json.grandTotalINR}`;
    });

    await runStep('pay-cash-and-stamps', async () => {
      const res = await reqJson(baseUrl, 'POST', '/api/billing/direct', {
        token: ownerToken,
        body: {
          items: billItems,
          orderType: 'TAKEAWAY',
          customerPhone,
          customerName: `${prefix} Guest`,
          paymentMode: 'CASH',
          idempotencyKey: `${prefix}-cash-1`,
          sendWhatsApp: false,
        },
      });
      if (res.status !== 200 && res.status !== 201) {
        throw new Error(`Cash direct bill failed (${res.status}): ${res.json?.error || res.text}`);
      }
      lastCashOrderId = String(res.json?.order?._id || res.json?.invoice?.orderId || '');
      if (!smokeCustomerId) {
        const lkp = await reqJson(baseUrl, 'GET', `/api/billing/customer/${encodeURIComponent(customerPhone)}`, {
          token: ownerToken,
        });
        if (lkp.json?.customer?._id) smokeCustomerId = String(lkp.json.customer._id);
      }
      if (lastCashOrderId) {
        cleanups.push(async () => {
          await reqJson(baseUrl, 'POST', `/api/orders/${lastCashOrderId}/reverse-loyalty`, {
            token: ownerToken,
            body: { reason: `${prefix} automated smoke cleanup` },
          }).catch(() => {});
        });
      }
      return `Order=${lastCashOrderId || 'created'}`;
    });

    await runStep('pay-points-redemption', async () => {
      const res = await reqJson(baseUrl, 'POST', '/api/billing/direct', {
        token: ownerToken,
        body: {
          items: billItems,
          orderType: 'TAKEAWAY',
          customerPhone,
          customerName: `${prefix} Guest`,
          paymentMode: 'CASH',
          redeemPoints: 10,
          idempotencyKey: `${prefix}-pts-1`,
          sendWhatsApp: false,
        },
      });
      if (res.status === 400 && /INSUFFICIENT_POINTS|MIN_REDEEM|BELOW_MIN|Minimum redemption/i.test(res.text)) {
        return { status: 'SKIP', detail: 'Smoke customer lacks redeemable points yet' };
      }
      if (res.status !== 200 && res.status !== 201) {
        throw new Error(`Points bill failed (${res.status}): ${res.json?.error || res.text}`);
      }
      const oid = String(res.json?.order?._id || '');
      if (oid) {
        cleanups.push(async () => {
          await reqJson(baseUrl, 'POST', `/api/orders/${oid}/reverse-loyalty`, {
            token: ownerToken,
            body: { reason: `${prefix} points cleanup` },
          }).catch(() => {});
        });
      }
      return 'Redeemed points on direct bill';
    });

    await runStep('reward-claim-and-stamp-check', async () => {
      if (!rewardId) {
        return { status: 'SKIP', detail: 'SMOKE_REWARD_ID not provided' };
      }
      const claim = await reqJson(baseUrl, 'POST', `/api/billing/rewards/${rewardId}/claim`, {
        token: ownerToken,
        body: { customerPhone, idempotencyKey: `${prefix}-claim-1` },
      });
      if (claim.status === 400) {
        return { status: 'SKIP', detail: `Claim skipped: ${claim.json?.error || claim.status}` };
      }
      if (claim.status !== 200 && claim.status !== 201) {
        throw new Error(`Claim failed (${claim.status})`);
      }
      issuedVoucherCode = String(claim.json?.voucher?.code || '');
      return `Claimed voucher=${issuedVoucherCode || 'ok'}`;
    });

    await runStep('coupon-voucher-exclusivity', async () => {
      if (!couponCode || !issuedVoucherCode) {
        return { status: 'SKIP', detail: 'Need both SMOKE_COUPON_CODE and claimed voucher to test exclusivity' };
      }
      const prev = await reqJson(baseUrl, 'POST', '/api/billing/preview-direct', {
        token: ownerToken,
        body: { items: billItems, orderType: 'TAKEAWAY', customerPhone, couponCode, voucherCode: issuedVoucherCode },
      });
      if (prev.status === 400) {
        return `Mutual exclusivity rejected cleanly (400: ${prev.json?.error || prev.json?.reasonCode || 'rejected'})`;
      }
      if (prev.status !== 200) throw new Error(`Preview exclusivity failed (${prev.status})`);
      const p = prev.json?.pipeline || {};
      if (p.couponApplied && p.voucherApplied) {
        throw new Error('Both coupon and voucher applied simultaneously!');
      }
      return `Mutual exclusivity enforced (couponApplied=${p.couponApplied}, voucherApplied=${p.voucherApplied})`;
    });

    await runStep('wallet-counter-topup', async () => {
      if (!smokeCustomerId) return { status: 'SKIP', detail: 'No customerId resolved' };
      const top = await reqJson(baseUrl, 'POST', '/api/wallet/topup/counter', {
        token: ownerToken,
        body: {
          customerPhone,
          customerName: `${prefix} Guest`,
          amountINR: 100,
          method: 'CASH',
          shiftOrRegisterRef: `${prefix}-REG`,
          idempotencyKey: `${prefix}-topup-1`,
        },
      });
      if (top.status !== 200 && top.status !== 201) {
        throw new Error(`Counter top-up failed (${top.status}): ${top.json?.error || top.text}`);
      }
      return `Top-up OK (${top.json?.topup?._id || 'credited'})`;
    });

    await runStep('wallet-spend-otp', async () => {
      if (!env.SMOKE_TEST_OTP || !smokeCustomerId) {
        return {
          status: 'SKIP',
          detail: 'Skipped: staging does not expose SMS OTP test hook (SMOKE_TEST_OTP unset)',
        };
      }
      const reqOtp = await reqJson(baseUrl, 'POST', '/api/billing/wallet/otp/request', {
        token: ownerToken,
        body: { customerPhone, amountINR: 10 },
      });
      if (reqOtp.status !== 200) throw new Error(`OTP request failed (${reqOtp.status})`);
      const verOtp = await reqJson(baseUrl, 'POST', '/api/billing/wallet/otp/verify', {
        token: ownerToken,
        body: { customerPhone, otp: env.SMOKE_TEST_OTP, amountINR: 10 },
      });
      if (verOtp.status !== 200 || !verOtp.json?.otpToken) {
        throw new Error(`OTP verify failed (${verOtp.status})`);
      }
      return 'Wallet OTP verified cleanly';
    });

    await runStep('online-order-signed-webhook', async () => {
      if (!env.SMOKE_WEBHOOK_SECRET) {
        return { status: 'SKIP', detail: 'SMOKE_WEBHOOK_SECRET not set' };
      }
      const raw = JSON.stringify({
        event: 'payment.authorized', // safe no-op ack event verifying HMAC gate without polluting balances
        payload: { payment: { entity: { id: `${prefix}_pay` } } },
      });
      const sig = crypto
        .createHmac('sha256', env.SMOKE_WEBHOOK_SECRET)
        .update(raw)
        .digest('hex');
      const wh = await fetch(`${baseUrl.replace(/\/$/, '')}/api/online-orders/webhook`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-razorpay-signature': sig,
          'x-razorpay-event-id': `${prefix}-evt-1`,
        },
        body: raw,
      });
      if (wh.status !== 200) throw new Error(`Webhook returned ${wh.status}`);
      return 'Signed webhook verified (200)';
    });

    await runStep('cancel-and-reversal', async () => {
      if (!lastCashOrderId) return { status: 'SKIP', detail: 'No cash order to reverse' };
      const rev = await reqJson(baseUrl, 'POST', `/api/orders/${lastCashOrderId}/reverse-loyalty`, {
        token: ownerToken,
        body: { reason: `${prefix} reversal verification` },
      });
      if (rev.status !== 200) throw new Error(`Reversal returned ${rev.status}`);
      return 'Order loyalty/offers reversal succeeded';
    });

    await runStep('giftcard-issue-and-redeem', async () => {
      const gc = await reqJson(baseUrl, 'POST', '/api/giftcards/issue', {
        token: ownerToken,
        body: {
          amountINR: 100,
          recipient: {
            name: `${prefix} Recipient`,
            phone: customerPhone,
            message: `${prefix} Gift`,
          },
          paymentMode: 'CASH',
          purchaserPhone: customerPhone,
          idempotencyKey: `${prefix}-gc-1`,
        },
      });
      if (gc.status !== 200 && gc.status !== 201) {
        throw new Error(`Gift card issue failed (${gc.status}): ${gc.json?.error || gc.text}`);
      }
      issuedGiftCardId = String(gc.json?.giftCard?._id || '');
      issuedGiftCardCode = String(gc.json?.code || gc.json?.plaintextCode || '');
      if (issuedGiftCardId) {
        cleanups.push(async () => {
          await reqJson(baseUrl, 'POST', `/api/giftcards/${issuedGiftCardId}/void`, {
            token: ownerToken,
            body: { reason: `${prefix} smoke cleanup` },
          }).catch(() => {});
        });
      }
      if (customerToken && issuedGiftCardCode) {
        const red = await reqJson(baseUrl, 'POST', '/api/customer/giftcards/redeem', {
          token: customerToken,
          body: { code: issuedGiftCardCode, idempotencyKey: `${prefix}-gcred-1` },
        });
        if (red.status !== 200) throw new Error(`Gift card redeem failed (${red.status})`);
        return 'Gift card issued & customer redeemed';
      }
      return 'Gift card issued (customer redeem skipped without SMOKE_CUSTOMER_TOKEN)';
    });

    await runStep('consent-capture', async () => {
      if (!smokeCustomerId) return { status: 'SKIP', detail: 'No customerId resolved' };
      const c = await reqJson(baseUrl, 'POST', `/api/customers/${smokeCustomerId}/consent`, {
        token: ownerToken,
        body: {
          whatsappMarketing: false,
          whatsappLoyaltyUpdates: true,
          smsMarketing: false,
          smsLoyaltyUpdates: true,
          source: 'POS',
        },
      });
      if (c.status !== 200) throw new Error(`Consent capture returned ${c.status}`);
      return 'Consent ledger updated';
    });

    await runStep('unsubscribe-link', async () => {
      const token = env.SMOKE_UNSUBSCRIBE_TOKEN?.trim();
      if (!token) {
        // Probe endpoint validation cleanly without guessing tokens
        const r = await reqJson(baseUrl, 'GET', '/api/public/unsubscribe?token=invalid-smoke-token');
        if (r.status !== 200 || r.json?.valid !== false) {
          throw new Error(`Unexpected status/payload (${r.status}): ${r.text}`);
        }
        return { status: 'SKIP', detail: 'Valid token unset (endpoint validation checked cleanly)' };
      }
      const r = await reqJson(baseUrl, 'GET', `/api/public/unsubscribe?token=${encodeURIComponent(token)}`);
      if (r.status !== 200) throw new Error(`Unsubscribe info returned ${r.status}`);
      return 'Unsubscribe token verified';
    });

    await runStep('dpdp-data-export', async () => {
      if (!smokeCustomerId) return { status: 'SKIP', detail: 'No customerId resolved' };
      const exp = await reqJson(baseUrl, 'GET', `/api/customers/${smokeCustomerId}/data-export`, {
        token: ownerToken,
      });
      if (exp.status !== 200 || !exp.json?.profile) {
        throw new Error(`Data export failed (${exp.status})`);
      }
      return 'Single-customer DPDP export returned cleanly';
    });

    await runStep('ops-readiness', async () => {
      const rd = await reqJson(baseUrl, 'GET', '/api/ops/readiness', { token: ownerToken });
      if (rd.status !== 200 || !Array.isArray(rd.json?.checks)) {
        throw new Error(`Readiness returned ${rd.status}`);
      }
      return `overallStatus=${rd.json.overallStatus} (${rd.json.checks.length} checks)`;
    });

    await runStep('metrics-token-check', async () => {
      const tok = env.SMOKE_METRICS_TOKEN?.trim();
      if (!tok) return { status: 'SKIP', detail: 'SMOKE_METRICS_TOKEN not set' };
      const m = await fetch(`${baseUrl.replace(/\/$/, '')}/metrics`, {
        headers: { Authorization: `Bearer ${tok}` },
      });
      const body = await m.text();
      if (m.status !== 200 || !body.includes('loyalty_earn_total')) {
        throw new Error(`/metrics returned ${m.status}`);
      }
      return 'Prometheus /metrics reachable with token';
    });
  } finally {
    for (const fn of cleanups.reverse()) {
      await fn().catch(() => {});
    }
  }

  const ok = results.every((r) => r.status !== 'FAIL');
  return { ok, results };
}

if (require.main === module) {
  runSmokeSuite()
    .then(({ ok, results }) => {
      console.log(formatSmokeTable(results));
      const reportPath = process.env.SMOKE_REPORT_JSON?.trim();
      if (reportPath) {
        fs.mkdirSync(path.dirname(reportPath), { recursive: true });
        fs.writeFileSync(reportPath, JSON.stringify({ ok, results }, null, 2) + '\n', 'utf8');
      }
      if (!ok) {
        process.exit(1);
      }
    })
    .catch((err) => {
      console.error('SMOKE REFUSED / FAILED:', err?.message || err);
      process.exit(1);
    });
}
