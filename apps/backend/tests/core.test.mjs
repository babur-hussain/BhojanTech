import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-jwt-secret-key-for-unit-tests-only-32c';

import {
  verifyHmacSignature,
  buildSignedInvoicePdfUrl,
  verifyInvoicePdfToken,
  escapeRegex,
  hashToken,
} from '../dist/utils/security.js';
import {
  getISTDateCompact,
  getISTDateISO,
  getISTDayRange,
  getISTMonthRange,
} from '../dist/utils/istDate.js';
import { computeGSTBreakup, generateInvoiceNumber } from '../dist/utils/gst.js';
import { validateManualDiscount } from '../dist/utils/pricing.js';

test('security: verifyHmacSignature validates hex/base64 safely and handles unequal lengths', () => {
  const secret = 'whsec_test_secret_123';
  const payload = Buffer.from(JSON.stringify({ event: 'payment.captured', amount: 500 }));
  const validHex = crypto.createHmac('sha256', secret).update(payload).digest('hex');

  assert.equal(verifyHmacSignature(payload, validHex, secret, 'hex'), true);
  assert.equal(verifyHmacSignature(payload, 'short', secret, 'hex'), false);
  assert.equal(verifyHmacSignature(payload, '0'.repeat(validHex.length), secret, 'hex'), false);
  assert.equal(verifyHmacSignature(payload, validHex, undefined, 'hex'), false);
  assert.equal(verifyHmacSignature(payload, undefined, secret, 'hex'), false);
});

test('security: signed invoice PDF URL tokens verify valid, reject tampered and expired', () => {
  const invoiceId = '65f1a2b3c4d5e6f7a8b9c0d1';
  const signedUrl = buildSignedInvoicePdfUrl('https://api.example.com', invoiceId, 7);
  const parsed = new URL(signedUrl);
  const token = parsed.searchParams.get('token');
  const exp = parsed.searchParams.get('exp');

  assert.equal(verifyInvoicePdfToken(invoiceId, token, exp), true);
  assert.equal(verifyInvoicePdfToken('65f1a2b3c4d5e6f7a8b9c0d2', token, exp), false);
  assert.equal(verifyInvoicePdfToken(invoiceId, token, String(Date.now() - 1000)), false);
  assert.equal(escapeRegex('a+b(c)?[1]'), 'a\\+b\\(c\\)\\?\\[1\\]');
  assert.equal(hashToken('abc').length, 64);
});

test('istDate: converts UTC timestamps to Asia/Kolkata boundaries cleanly', () => {
  // 2026-04-01 18:45 UTC == 2026-04-02 00:15 IST
  const utcEvening = new Date('2026-04-01T18:45:00.000Z');
  assert.equal(getISTDateCompact(utcEvening), '20260402');
  assert.equal(getISTDateISO(utcEvening), '2026-04-02');

  const { start, end } = getISTDayRange('2026-04-02');
  assert.equal(start.toISOString(), '2026-04-01T18:30:00.000Z');
  assert.equal(end.toISOString(), '2026-04-02T18:29:59.999Z');

  const month = getISTMonthRange('2026-02');
  assert.equal(month.start.toISOString(), '2026-01-31T18:30:00.000Z');
  assert.equal(month.end.toISOString(), '2026-02-28T18:29:59.999Z');
});

test('gst: inclusive GST breakup and invoice numbering', () => {
  const breakup = computeGSTBreakup([
    { name: 'Paneer Tikka', quantity: 2, unitPrice: 210, gstSlab: 5, lineTotal: 420, hsnCode: '9963' },
  ]);
  assert.equal(breakup.length, 1);
  assert.equal(breakup[0].taxableAmount, 400);
  assert.equal(breakup[0].cgst, 10);
  assert.equal(breakup[0].sgst, 10);
  assert.equal(breakup[0].total, 420);

  const invNo = generateInvoiceNumber(7, 'JPR');
  assert.match(invNo, /^JPR-\d{8}-0007$/);
});

test('pricing: validateManualDiscount enforces APPLY_DISCOUNT and bounds', () => {
  const waiterWithoutPerm = { user: { userId: 'u1', role: 'WAITER', permissions: [] } };
  assert.throws(
    () => validateManualDiscount(waiterWithoutPerm, { type: 'PERCENT', value: 10 }, 500),
    /APPLY_DISCOUNT/
  );

  const managerWithPerm = { user: { userId: 'u2', role: 'BRANCH_MANAGER', permissions: ['APPLY_DISCOUNT'] } };
  assert.equal(validateManualDiscount(managerWithPerm, { type: 'PERCENT', value: 10 }, 500), 50);
  assert.equal(validateManualDiscount(managerWithPerm, { type: 'FLAT', value: 75 }, 500), 75);
  assert.throws(() => validateManualDiscount(managerWithPerm, { type: 'PERCENT', value: 120 }, 500));
  assert.throws(() => validateManualDiscount(managerWithPerm, { type: 'FLAT', value: 600 }, 500));
  assert.throws(() => validateManualDiscount(managerWithPerm, { type: 'FLAT', value: -10 }, 500));
});
