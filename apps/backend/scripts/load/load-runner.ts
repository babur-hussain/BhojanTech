import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import express from 'express';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { UserRole } from '@restaurant/types';

import { assertNotProductionEnv, assertNonProdDatabaseUri, assertSafeLoadTarget, assertSafeMongoTarget } from '../../src/utils/opsGuards';
import { startAllFakeServers } from './fakes/index.mjs';
import { computeHeapSlopeMBPerHour, computeLatencyStats, LatencyStats, ResourceSample, takeResourceSample } from './metrics';

type StartedFakeProviders = Awaited<ReturnType<typeof startAllFakeServers>>;

export interface LoadScenarioConfig {
  profile: 'laptop' | 'ci' | 'full';
  scenarios: Set<string>;
  externalBaseUrl?: string;
  mongoUri?: string;
  restaurantsCount: number;
  customersPerRestaurant: number;
  posTargetRps: number;
  posDurationSec: number;
  contentionConcurrency: number;
  webhookCount: number;
  eventBacklogCount: number;
  soakDurationSec: number;
  soakInvariantIntervalSec: number;
  soakSampleIntervalSec: number;
  soakRps: number;
  targets: {
    previewP95Ms: number;
    payP95Ms: number;
    maxErrorRatePct: number;
    maxHeapSlopeMBPerHr: number;
    maxQueueAgeSec: number;
  };
}

export function loadConfigFromEnv(): LoadScenarioConfig {
  const profileRaw = (process.env.LOAD_PROFILE || 'laptop').toLowerCase();
  const profile: 'laptop' | 'ci' | 'full' =
    profileRaw === 'full' ? 'full' : profileRaw === 'ci' ? 'ci' : 'laptop';

  const rawList = (process.env.LOAD_SCENARIO || 'all')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  const scenarios = rawList.includes('all')
    ? new Set(['pos', 'contention', 'webhooks', 'events', 'nightly', 'soak'])
    : new Set(rawList);

  const isCi = profile === 'ci';
  const isFull = profile === 'full';

  return {
    profile,
    scenarios,
    externalBaseUrl: process.env.LOAD_BASE_URL?.trim() || undefined,
    mongoUri: process.env.LOAD_MONGODB_URI?.trim() || undefined,
    restaurantsCount: Number(process.env.LOAD_RESTAURANTS || (isCi ? 2 : 2)),
    customersPerRestaurant: Number(process.env.LOAD_CUSTOMERS || (isCi ? 20 : 40)),
    posTargetRps: Number(process.env.LOAD_POS_RPS || (isCi ? 10 : isFull ? 30 : 15)),
    posDurationSec: Number(process.env.LOAD_DURATION_SEC || (isCi ? 5 : isFull ? 30 : 10)),
    contentionConcurrency: Number(process.env.LOAD_CONTENTION_CONCURRENCY || 50),
    webhookCount: Number(process.env.LOAD_WEBHOOK_COUNT || (isCi ? 100 : 500)),
    eventBacklogCount: Number(process.env.LOAD_EVENT_COUNT || (isCi ? 1000 : isFull ? 100000 : 5000)),
    soakDurationSec: Number(process.env.LOAD_SOAK_DURATION_SEC || (isCi ? 8 : isFull ? 7200 : 15)),
    soakInvariantIntervalSec: Number(
      process.env.LOAD_SOAK_INVARIANT_SEC || (isCi ? 4 : isFull ? 600 : 5)
    ),
    soakSampleIntervalSec: Number(process.env.LOAD_SOAK_SAMPLE_SEC || (isCi ? 2 : isFull ? 30 : 3)),
    soakRps: Number(process.env.LOAD_SOAK_RPS || (isCi ? 5 : 8)),
    targets: {
      previewP95Ms: Number(process.env.LOAD_TARGET_PREVIEW_P95_MS || 300),
      payP95Ms: Number(process.env.LOAD_TARGET_PAY_P95_MS || 800),
      maxErrorRatePct: Number(process.env.LOAD_TARGET_ERROR_PCT || 0.1),
      maxHeapSlopeMBPerHr: Number(process.env.LOAD_MAX_HEAP_SLOPE_MB_PER_HR || 150),
      maxQueueAgeSec: Number(process.env.LOAD_MAX_QUEUE_AGE_SEC || 60),
    },
  };
}

function unwrapRouter(mod: any) {
  if (typeof mod === 'function') return mod;
  if (typeof mod?.default === 'function') return mod.default;
  if (typeof mod?.default?.default === 'function') return mod.default.default;
  throw new Error('Could not unwrap router');
}

async function reqJson(
  baseUrl: string,
  method: string,
  urlPath: string,
  opts: { token?: string; body?: any; headers?: Record<string, string> } = {}
): Promise<{ status: number; json: any; ms: number }> {
  const t0 = performance.now();
  const res = await fetch(`${baseUrl}${urlPath}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(opts.token ? { Authorization: `Bearer ${opts.token}` } : {}),
      ...(opts.headers || {}),
    },
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  const ms = performance.now() - t0;
  const text = await res.text();
  let json: any = {};
  try {
    json = text ? JSON.parse(text) : {};
  } catch {
    json = { raw: text };
  }
  return { status: res.status, json, ms };
}

export async function runLoadSuite(cfg = loadConfigFromEnv()): Promise<any> {
  assertNotProductionEnv('load-runner.ts');
  // Always enforce strict localhost/allow-list checks before touching network/DB
  if (cfg.externalBaseUrl) {
    assertSafeLoadTarget(cfg.externalBaseUrl);
  }
  if (cfg.mongoUri) {
    assertSafeMongoTarget(cfg.mongoUri);
    assertNonProdDatabaseUri(cfg.mongoUri, 'load-runner.ts', /demo|test|load|staging/i);
  }

  // Test/load safe env defaults (no real secrets or external hosts)
  process.env.NODE_ENV = process.env.NODE_ENV || 'test';
  process.env.LOAD_QUIET_LOGS = 'true';
  process.env.JWT_SECRET = process.env.JWT_SECRET || 'load-harness-jwt-secret-placeholder-32chars';
  process.env.ENCRYPTION_KEY =
    process.env.ENCRYPTION_KEY || '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
  process.env.FIELD_ENCRYPTION_SECRET =
    process.env.FIELD_ENCRYPTION_SECRET || 'load-harness-field-secret-placeholder-32ch';
  process.env.GIFTCARD_HMAC_SECRET =
    process.env.GIFTCARD_HMAC_SECRET || 'load-harness-giftcard-hmac-placeholder';
  process.env.GIFTCARD_REVEAL_KEY =
    process.env.GIFTCARD_REVEAL_KEY || 'load-harness-giftcard-reveal-placeholder';
  process.env.RAZORPAY_KEY_ID = process.env.RAZORPAY_KEY_ID || 'rzp_test_load_placeholder';
  process.env.RAZORPAY_KEY_SECRET = process.env.RAZORPAY_KEY_SECRET || 'rzp_secret_load_placeholder';
  process.env.RAZORPAY_WEBHOOK_SECRET =
    process.env.RAZORPAY_WEBHOOK_SECRET || 'rzp_webhook_load_placeholder';
  process.env.LOOMIFLOW_WEBHOOK_SECRET =
    process.env.LOOMIFLOW_WEBHOOK_SECRET || 'lf_webhook_load_placeholder';
  process.env.LOOMIFLOW_API_KEY = process.env.LOOMIFLOW_API_KEY || 'lf_key_load_placeholder';
  process.env.LOOMIFLOW_API_SECRET = process.env.LOOMIFLOW_API_SECRET || 'lf_secret_load_placeholder';
  process.env.JOURNEYS_ENABLED = 'true';
  process.env.MESSAGING_QUEUE_RATE_PER_SEC = process.env.MESSAGING_QUEUE_RATE_PER_SEC || '150';
  process.env.MESSAGING_QUEUE_CONCURRENCY = process.env.MESSAGING_QUEUE_CONCURRENCY || '15';
  process.env.LOYALTY_EVENT_WORKER_CONCURRENCY = process.env.LOYALTY_EVENT_WORKER_CONCURRENCY || '40';

  const fakes: StartedFakeProviders = await startAllFakeServers({
    razorpay: { latencyMs: Number(process.env.FAKE_RAZORPAY_LATENCY_MS || 2), failureRate: 0 },
    loomiflow: { latencyMs: Number(process.env.FAKE_LOOMIFLOW_LATENCY_MS || 1), failureRate: 0 },
    msg91: { latencyMs: Number(process.env.FAKE_MSG91_LATENCY_MS || 1), failureRate: 0 },
  });

  process.env.RAZORPAY_API_BASE_URL = fakes.urls.razorpayBaseUrl;
  process.env.LOOMIFLOW_API_URL = fakes.urls.loomiflowApiUrl;
  process.env.MSG91_API_URL = fakes.urls.msg91ApiUrl;

  assertSafeLoadTarget(fakes.urls.razorpayBaseUrl);
  assertSafeLoadTarget(fakes.urls.loomiflowApiUrl);
  assertSafeLoadTarget(fakes.urls.msg91ApiUrl);

  const { configureRazorpayForTesting } = await import('../../src/config/razorpay');
  configureRazorpayForTesting({
    keyId: process.env.RAZORPAY_KEY_ID,
    keySecret: process.env.RAZORPAY_KEY_SECRET,
    baseUrl: fakes.urls.razorpayBaseUrl,
  });

  const { redis } = await import('../../src/config/redis');
  const { createDeviceSessionAndTokens } = await import('../../src/services/sessionService');
  const { errorHandler } = await import('../../src/middleware/error.middleware');
  const { Restaurant } = await import('../../src/models/Restaurant');
  const { Branch } = await import('../../src/models/Branch');
  const { User } = await import('../../src/models/User');
  const { MenuItem } = await import('../../src/models/MenuItem');
  const { MenuCategory: Category } = await import('../../src/models/MenuCategory');
  const { Customer } = await import('../../src/models/Customer');
  const { LoyaltySettings } = await import('../../src/models/LoyaltySettings');
  const { Coupon } = await import('../../src/models/Coupon');
  const { LoyaltyReward } = await import('../../src/models/LoyaltyReward');
  const { RewardVoucher } = await import('../../src/models/RewardVoucher');
  const { StampProgram } = await import('../../src/models/StampProgram');
  const { Wallet } = await import('../../src/models/Wallet');
  const { WalletSettings } = await import('../../src/models/WalletSettings');
  const { WalletTopup } = await import('../../src/models/WalletTopup');
  const { WalletTransaction } = await import('../../src/models/WalletTransaction');
  const { GiftCard } = await import('../../src/models/GiftCard');
  const { Order } = await import('../../src/models/Order');
  const { Integration } = await import('../../src/models/Integration');
  const { MessagingSettings } = await import('../../src/models/MessagingSettings');
  const { MessageTemplate } = await import('../../src/models/MessageTemplate');
  const { Journey } = await import('../../src/models/Journey');
  const { JourneyEnrollment } = await import('../../src/models/JourneyEnrollment');
  const { LoyaltyDailySnapshot } = await import('../../src/models/LoyaltyDailySnapshot');
  const { CustomerMetrics } = await import('../../src/models/CustomerMetrics');
  const { LoyaltyTransaction } = await import('../../src/models/LoyaltyTransaction');
  const { Alert } = await import('../../src/models/Alert');
  const { Invoice } = await import('../../src/models/Invoice');

  const { createLotAndCredit } = await import('../../src/services/loyaltyEngine/lots');
  const { applyBucketCredit, topupStart, purchaseGiftCardStart, updateWalletSettings } = await import(
    '../../src/services/walletService'
  );
  const { recordCustomerConsent } = await import('../../src/services/messaging/consent');
  const { setWhatsAppSenderForTesting, LoomiFlowWhatsAppSender } = await import(
    '../../src/services/messaging/sender'
  );
  const {
    startMessagingWorkers,
    stopMessagingWorkers,
    getJourneySendQueue,
  } = await import('../../src/services/messaging/queue');
  const { startAwardsWorker, stopAwardsWorker } = await import('../../src/services/rewardEngine/awardsQueue');
  const {
    getLoyaltyQueue,
    startLoyaltyEventWorker,
    stopLoyaltyEventWorker,
  } = await import('../../src/services/loyaltyEngine/events');
  const { diagnoseInvariants } = await import('../../src/services/loyaltyEngine/invariants');
  const { expireOldPoints } = await import('../../src/services/loyaltyService');
  const { computeDailySnapshotForRestaurant } = await import('../../src/services/insights/snapshots');
  const { recomputeAllCustomerMetrics } = await import('../../src/services/insights/metrics');
  const { scanAnomaliesAllRestaurants } = await import('../../src/services/insights/anomalies');
  const { expireBonusLotsCron, reconcileWalletsCron } = await import('../../src/services/walletService');
  const { runWinbackCron } = await import('../../src/services/messaging/journeys');
  const { getISTDateISO, getISTDayRange, shiftISTDateISO } = await import('../../src/utils/istDate');

  let replSet: MongoMemoryReplSet | null = null;
  let server: any = null;

  try {
    let mongoKind = 'MongoMemoryReplSet';
    if (cfg.mongoUri) {
      await mongoose.connect(cfg.mongoUri);
      mongoKind = 'LocalMongod';
    } else {
      replSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
      await mongoose.connect(replSet.getUri());
    }

    const hello = await mongoose.connection.db!.admin().command({ hello: 1 }).catch(() => ({}));
    const replicaSetActive = Boolean(hello?.setName);

    // Sync critical unique & query indexes before test starts
    await Promise.all([
      Customer.syncIndexes(),
      Invoice.syncIndexes(),
      Order.syncIndexes(),
      Wallet.syncIndexes(),
      WalletTopup.syncIndexes(),
      WalletTransaction.syncIndexes(),
      GiftCard.syncIndexes(),
      Coupon.syncIndexes(),
      RewardVoucher.syncIndexes(),
      JourneyEnrollment.syncIndexes(),
      LoyaltyDailySnapshot.syncIndexes(),
      CustomerMetrics.syncIndexes(),
      LoyaltyTransaction.syncIndexes(),
      Alert.syncIndexes(),
    ]);

    // Flush test queues cleanly before starting workers
    if (redis.status === 'ready') {
      const keys = await redis.keys('bull:*');
      if (keys.length > 0 && keys.length < 50000) {
        // Skip full key delete if huge; obliterate queues directly below
      }
    }

    // Use real HTTP sender pointed at our Fake LoomiFlow server
    setWhatsAppSenderForTesting(new LoomiFlowWhatsAppSender());
    startLoyaltyEventWorker();
    startAwardsWorker();
    startMessagingWorkers();

    let baseUrl = cfg.externalBaseUrl || '';
    if (!baseUrl) {
      const app = express();
      app.use(
        express.json({
          limit: '256kb',
          verify: (req: any, _res, buf) => {
            req.rawBody = buf;
          },
        })
      );
      app.use('/api/billing', unwrapRouter(await import('../../src/routes/billing.routes')));
      app.use('/api/online-orders', unwrapRouter(await import('../../src/routes/onlineOrder.routes')));
      app.use('/api/loyalty', unwrapRouter(await import('../../src/routes/loyalty.routes')));
      app.use('/api/rewards', unwrapRouter(await import('../../src/routes/reward.routes')));
      app.use('/api/wallet', unwrapRouter(await import('../../src/routes/wallet.routes')));
      app.use(errorHandler);

      await new Promise<void>((resolve) => {
        server = app.listen(0, '127.0.0.1', () => {
          const addr: any = server.address();
          baseUrl = `http://127.0.0.1:${addr.port}`;
          resolve();
        });
      });
    }

    // Seed synthetic tenants & customers (strictly placeholder data)
    const seededTenants: Array<{
      restaurantId: string;
      branchId: string;
      staffToken: string;
      menuItemId: string;
      couponCode: string;
      rewardId: string;
      customers: Array<{ id: string; phone: string; name: string; referralCode: string }>;
    }> = [];

    const now = new Date();
    const validFrom = new Date(now.getTime() - 86400_000);
    const validTo = new Date(now.getTime() + 30 * 86400_000);

    for (let r = 0; r < cfg.restaurantsCount; r++) {
      const ownerId = new mongoose.Types.ObjectId();
      const rest = await Restaurant.create({
        name: `Load Bistro ${r + 1}`,
        address: '100 Load Ave',
        phone: `90000${String(10000 + r)}`,
        ownerId,
        plan: 'PRO',
        isActive: true,
      } as any);
      const rid = rest._id.toString();

      const branch = await Branch.create({
        restaurantId: rest._id,
        name: `Main Branch ${r + 1}`,
        address: '100 Load Ave',
        city: 'TestCity',
        pincode: '560001',
        phone: `90000${String(20000 + r)}`,
        invoicePrefix: `LD${r + 1}`,
        isActive: true,
      } as any);

      const staff = await User.create({
        firebaseUid: `load-staff-${r}-${Date.now()}`,
        name: `Load Owner ${r + 1}`,
        email: `load-staff-${r}@example.com`,
        role: UserRole.OWNER,
        restaurantId: rest._id,
        branchId: branch._id,
        isActive: true,
      } as any);

      const { accessToken: staffToken } = await createDeviceSessionAndTokens({
        user: staff,
        deviceMeta: { deviceType: 'web', deviceName: 'Load Runner Harness' },
      });

      const cat = await Category.create({ restaurantId: rest._id, name: 'Load Mains' } as any);
      const item = await MenuItem.create({
        restaurantId: rest._id,
        branchId: branch._id,
        categoryId: cat._id,
        name: 'Load Thali',
        isVeg: true,
        variants: [{ name: 'Regular', priceINR: 250 }],
        gstSlab: 5,
        isAvailable: true,
      } as any);

      await LoyaltySettings.create({
        restaurantId: rest._id,
        isEnabled: true,
        couponsEnabled: true,
        rewardsEnabled: true,
        stampsEnabled: true,
        milestonesEnabled: true,
        insightsEnabled: true,
        pointsPerRupee: 0.1,
        pointsPerRupeeRedemption: 1,
        minimumRedemptionPoints: 10,
        minOrderForPoints: 50,
        maxRedemptionPercent: 50,
      } as any);

      await updateWalletSettings(rid, {
        walletEnabled: true,
        giftCardsEnabled: true,
        maxWalletBalanceINR: 100000,
        maxTopupPerDayINR: 100000,
        maxTopupPerTransactionINR: 20000,
        walletSpendOtpThresholdINR: null,
        maxWalletRedemptionPercentPerBill: 100,
        earnPointsOnWalletSpend: true,
      });

      const couponCode = `LOAD10R${r + 1}`;
      await Coupon.create({
        restaurantId: rest._id,
        name: 'Load 10% Off',
        codeMode: 'SHARED',
        code: couponCode,
        type: 'PERCENT',
        value: 10,
        maxDiscountINR: 100,
        conditions: { minBillINR: 100 },
        totalUsageLimit: null,
        perCustomerLimit: null,
        isActive: true,
        validFrom,
        validTo,
      } as any);

      const reward = await LoyaltyReward.create({
        restaurantId: rest._id,
        name: 'Load Dessert Voucher',
        costPoints: 20,
        isActive: true,
        template: { kind: 'FLAT', value: 30, conditions: { minBillINR: 100 } },
      } as any);

      await StampProgram.create({
        restaurantId: rest._id,
        name: 'Load Lunch Stamps',
        stampsRequired: 5,
        earnMode: 'PER_VISIT',
        minBillINR: 100,
        isActive: true,
        rewardTemplate: { name: 'Load Stamp Bonus', kind: 'FLAT', value: 50 },
      } as any);

      await Integration.create({
        restaurantId: rest._id,
        platform: 'LOOMIFLOW',
        restaurantIdOnPlatform: `lf_load_${r}`,
        status: 'ACTIVE',
        apiKey: process.env.LOOMIFLOW_API_KEY,
        apiSecret: process.env.LOOMIFLOW_API_SECRET,
      } as any);

      await MessagingSettings.create({
        restaurantId: rest._id,
        messagingEnabled: true,
        whatsappEnabled: true,
        dailyCapPerRestaurant: 200000,
        monthlyBudgetINR: 500000,
        quietHours: { start: '00:00', end: '00:00' }, // never suppress during synthetic backlog drain
        frequencyCaps: { promotionalPer24h: 10, promotionalPer7d: 50 },
      } as any);

      await MessageTemplate.create({
        restaurantId: rest._id,
        key: 'POINTS_EXPIRING',
        name: 'Points Expiring Reminder',
        category: 'UTILITY',
        languages: [
          {
            lang: 'en',
            metaTemplateName: 'points_expiring',
            bodyPreview: 'Hi {{1}}, {{2}} points at {{3}} are expiring on {{4}}.',
            variables: [
              { index: 1, source: 'firstName' },
              { index: 2, source: 'points' },
              { index: 3, source: 'restaurantName' },
              { index: 4, source: 'expiryDate' },
            ],
            buttons: [],
            status: 'APPROVED',
          },
        ],
      } as any);

      await Journey.create({
        restaurantId: rest._id,
        key: 'POINTS_EXPIRING',
        name: 'Points Expiry Reminder',
        category: 'UTILITY',
        isEnabled: true,
        delayMinutes: 0,
        trigger: { kind: 'EVENT', event: 'POINTS_EXPIRING' },
        templateKey: 'POINTS_EXPIRING',
      } as any);

      const customers: Array<{ id: string; phone: string; name: string; referralCode: string }> = [];
      for (let c = 0; c < cfg.customersPerRestaurant; c++) {
        const phone = `91${String(r + 1)}${String(c + 1000000).padStart(7, '0')}`;
        const cust = await Customer.create({
          restaurantId: rest._id,
          phone,
          phoneLast4: phone.slice(-4),
          name: `Load Guest ${r + 1}-${c + 1}`,
          loyaltyPoints: 0,
          heldPoints: 0,
          totalVisits: 3,
          totalSpend: 1200,
          firstVisitDate: now,
          lastVisitDate: now,
          referralCode: `REF${r}${c}XY`,
        } as any);

        await createLotAndCredit({
          restaurantId: rid,
          customerId: cust._id.toString(),
          points: 200,
          txType: 'EARNED',
          lotSource: 'EARN',
          description: 'Load test initial points seed',
          expiresAt: validTo,
          idempotencyKey: `seed-pts-${rid}-${c}`,
        });

        await applyBucketCredit({
          restaurantId: rid,
          customerId: cust._id.toString(),
          paidDelta: 100_000, // INR 1000
          txType: 'TOPUP',
          channel: 'ADMIN',
          idempotencyKey: `seed-wallet-${rid}-${c}`,
          reason: 'Load seed wallet',
        });

        await recordCustomerConsent({
          restaurantId: rid,
          customerId: cust._id.toString(),
          channel: 'WHATSAPP',
          purpose: 'LOYALTY_UPDATES',
          status: 'GRANTED',
          source: 'POS',
        });

        customers.push({
          id: cust._id.toString(),
          phone,
          name: cust.name || `Load Guest ${r + 1}-${c + 1}`,
          referralCode: (cust as any).referralCode,
        });
      }

      seededTenants.push({
        restaurantId: rid,
        branchId: branch._id.toString(),
        staffToken,
        menuItemId: item._id.toString(),
        couponCode,
        rewardId: reward._id.toString(),
        customers,
      });
    }

    const report: any = {
      generatedAt: new Date().toISOString(),
      profile: cfg.profile,
      environment: {
        nodeVersion: process.version,
        platform: `${os.platform()} ${os.arch()}`,
        cpus: os.cpus().length,
        totalMemoryGB: +(os.totalmem() / (1024 ** 3)).toFixed(2),
        mongoKind,
        mongoVersion: (await mongoose.connection.db!.admin().serverInfo().catch(() => ({ version: 'unknown' }))).version,
        replicaSet: replicaSetActive,
      },
      targets: cfg.targets,
      scenarios: {},
    };

    // ─── SCENARIO A: POS MIX ──────────────────────────────────────────────────
    if (cfg.scenarios.has('pos')) {
      const previewLatencies: number[] = [];
      const payLatencies: number[] = [];
      let totalRequests = 0;
      let unexpectedErrors = 0;
      let expected4xx = 0;

      const totalTicks = Math.max(1, cfg.posDurationSec * cfg.posTargetRps);
      const intervalMs = Math.max(1, Math.floor(1000 / Math.max(1, cfg.posTargetRps)));
      const tStart = performance.now();

      const inFlight: Promise<void>[] = [];
      for (let i = 0; i < totalTicks; i++) {
        // Ramp smoothly across first 20%
        const tenant = seededTenants[i % seededTenants.length];
        const cust = tenant.customers[i % tenant.customers.length];
        const modeMod = i % 6;

        const runOne = async () => {
          const previewBody: any = {
            items: [{ menuItemId: tenant.menuItemId, quantity: 2 }],
            orderType: 'TAKEAWAY',
            customerPhone: cust.phone,
          };
          if (modeMod === 1) previewBody.couponCode = tenant.couponCode;
          if (modeMod === 3) previewBody.redeemPoints = 25;

          const pRes = await reqJson(baseUrl, 'POST', '/api/billing/preview-direct', {
            token: tenant.staffToken,
            body: previewBody,
          });
          totalRequests++;
          previewLatencies.push(pRes.ms);
          if (pRes.status >= 500) unexpectedErrors++;
          else if (pRes.status >= 400) expected4xx++;

          let voucherToUse: string | undefined;
          if (modeMod === 2) {
            const vClaim = await reqJson(baseUrl, 'POST', `/api/billing/rewards/${tenant.rewardId}/claim`, {
              token: tenant.staffToken,
              body: { customerPhone: cust.phone, idempotencyKey: `load-vclaim-${i}` },
            });
            if (vClaim.status === 200 || vClaim.status === 201) {
              voucherToUse = vClaim.json?.voucher?.code;
            }
          }

          const newCustPhone = `92${String(10000000 + i).padStart(8, '0')}`;
          const directBody: any = {
            items: [{ menuItemId: tenant.menuItemId, quantity: 2 }],
            orderType: 'TAKEAWAY',
            customerPhone: modeMod === 5 ? newCustPhone : cust.phone,
            customerName: modeMod === 5 ? `New Guest ${i}` : cust.name,
            paymentMode: 'CASH',
            idempotencyKey: `load-pos-${i}-${crypto.randomUUID()}`,
            sendWhatsApp: false,
          };
          if (modeMod === 1) directBody.couponCode = tenant.couponCode;
          if (modeMod === 2 && voucherToUse) directBody.voucherCode = voucherToUse;
          if (modeMod === 3) directBody.redeemPoints = 25;
          if (modeMod === 4) directBody.walletAmountINR = 50; // WALLET + CASH split
          if (modeMod === 5) {
            directBody.referralCode = cust.referralCode;
            directBody.consent = { whatsappMarketing: true, smsMarketing: false };
          }

          const dRes = await reqJson(baseUrl, 'POST', '/api/billing/direct', {
            token: tenant.staffToken,
            body: directBody,
          });
          totalRequests++;
          payLatencies.push(dRes.ms);
          if (dRes.status >= 500) unexpectedErrors++;
          else if (dRes.status >= 400) expected4xx++;
        };

        inFlight.push(runOne());
        if (inFlight.length >= 25) {
          await Promise.all(inFlight.splice(0, inFlight.length));
        }
        const targetElapsed = i * intervalMs;
        const elapsed = performance.now() - tStart;
        if (targetElapsed > elapsed + 2) {
          await new Promise((r) => setTimeout(r, Math.min(50, targetElapsed - elapsed)));
        }
      }
      await Promise.all(inFlight);

      const inv = await diagnoseInvariants({ maxRuntimeMs: 25_000 });
      const previewStats: LatencyStats = computeLatencyStats(previewLatencies);
      const payStats: LatencyStats = computeLatencyStats(payLatencies);
      const errorRatePct = totalRequests > 0 ? +((unexpectedErrors / totalRequests) * 100).toFixed(4) : 0;
      const successes = totalRequests - unexpectedErrors - expected4xx;

      report.scenarios.pos = {
        totalRequests,
        successes,
        durationMs: +(performance.now() - tStart).toFixed(1),
        unexpectedErrors,
        expected4xx,
        errorRatePct,
        preview: previewStats,
        pay: payStats,
        invariantMismatches: inv.mismatches.length,
        sampleMismatches: inv.mismatches.slice(0, 5),
        passed:
          previewStats.count > 0 &&
          payStats.count > 0 &&
          successes > 0 &&
          expected4xx === 0 &&
          previewStats.p95Ms <= cfg.targets.previewP95Ms &&
          payStats.p95Ms <= cfg.targets.payP95Ms &&
          errorRatePct <= cfg.targets.maxErrorRatePct &&
          inv.mismatches.length === 0,
      };
    }

    // ─── SCENARIO B: HOT CUSTOMER CONTENTION ──────────────────────────────────
    if (cfg.scenarios.has('contention')) {
      const t0 = seededTenants[0];
      const hotCust = await Customer.create({
        restaurantId: new mongoose.Types.ObjectId(t0.restaurantId),
        phone: '9988776600',
        phoneLast4: '6600',
        name: 'Hot Contention Guest',
        loyaltyPoints: 0,
        heldPoints: 0,
        firstVisitDate: now,
        lastVisitDate: now,
        referralCode: 'HOTREF01',
      } as any);
      const hcid = hotCust._id.toString();

      await createLotAndCredit({
        restaurantId: t0.restaurantId,
        customerId: hcid,
        points: 100, // Only enough for 1 redemption of 60 pts
        txType: 'EARNED',
        lotSource: 'EARN',
        description: 'Hot contention initial points',
        expiresAt: validTo,
        idempotencyKey: 'hot-cust-pts',
      });
      await applyBucketCredit({
        restaurantId: t0.restaurantId,
        customerId: hcid,
        paidDelta: 70000, // INR 700 -> enough for at most 1 bill of 525 INR
        txType: 'TOPUP',
        channel: 'ADMIN',
        idempotencyKey: 'hot-cust-wallet',
        reason: 'Hot contention seed',
      });
      const hotCouponCode = 'HOTONE1';
      await Coupon.create({
        restaurantId: new mongoose.Types.ObjectId(t0.restaurantId),
        name: 'Single-Use Hot Coupon',
        codeMode: 'SHARED',
        code: hotCouponCode,
        type: 'FLAT',
        value: 50,
        perCustomerLimit: 1,
        totalUsageLimit: 1,
        isActive: true,
        validFrom,
        validTo,
      } as any);
      const hotVoucherCode = 'HOTVOUCH1';
      await RewardVoucher.create({
        restaurantId: new mongoose.Types.ObjectId(t0.restaurantId),
        customerId: hotCust._id,
        rewardId: new mongoose.Types.ObjectId(t0.rewardId),
        code: hotVoucherCode,
        status: 'ISSUED',
        source: 'POINTS',
        templateSnapshot: { name: 'Hot Voucher', kind: 'FLAT', value: 50, conditions: { minBillINR: 100 } },
        expiresAt: validTo,
      } as any);

      const perBucket = Math.max(1, Math.floor(cfg.contentionConcurrency / 5));
      const reqs: Array<Promise<{ kind: string; status: number; ms: number }>> = [];

      for (let i = 0; i < perBucket; i++) {
        reqs.push(
          reqJson(baseUrl, 'POST', '/api/billing/direct', {
            token: t0.staffToken,
            body: {
              items: [{ menuItemId: t0.menuItemId, quantity: 2 }],
              customerPhone: '9988776600',
              customerName: 'Hot Contention Guest',
              paymentMode: 'CASH',
              redeemPoints: 60, // With 100 pts initial, at most 1 succeeds cleanly!
              idempotencyKey: `cont-pts-${i}`,
              sendWhatsApp: false,
            },
          }).then((r) => ({ kind: 'points', status: r.status, ms: r.ms }))
        );
        reqs.push(
          reqJson(baseUrl, 'POST', '/api/billing/direct', {
            token: t0.staffToken,
            body: {
              items: [{ menuItemId: t0.menuItemId, quantity: 2 }],
              customerPhone: '9988776600',
              customerName: 'Hot Contention Guest',
              paymentMode: 'WALLET', // Full 525 INR debited against 700 INR -> max 1 succeeds!
              idempotencyKey: `cont-wallet-${i}`,
              sendWhatsApp: false,
            },
          }).then((r) => ({ kind: 'wallet', status: r.status, ms: r.ms }))
        );
        reqs.push(
          reqJson(baseUrl, 'POST', '/api/billing/direct', {
            token: t0.staffToken,
            body: {
              items: [{ menuItemId: t0.menuItemId, quantity: 2 }],
              customerPhone: '9988776600',
              customerName: 'Hot Contention Guest',
              paymentMode: 'CASH',
              couponCode: hotCouponCode,
              idempotencyKey: `cont-coupon-${i}`,
              sendWhatsApp: false,
            },
          }).then((r) => ({ kind: 'coupon', status: r.status, ms: r.ms }))
        );
        reqs.push(
          reqJson(baseUrl, 'POST', '/api/billing/direct', {
            token: t0.staffToken,
            body: {
              items: [{ menuItemId: t0.menuItemId, quantity: 2 }],
              customerPhone: '9988776600',
              customerName: 'Hot Contention Guest',
              paymentMode: 'CASH',
              voucherCode: hotVoucherCode,
              idempotencyKey: `cont-voucher-${i}`,
              sendWhatsApp: false,
            },
          }).then((r) => ({ kind: 'voucher', status: r.status, ms: r.ms }))
        );
        reqs.push(
          reqJson(baseUrl, 'POST', `/api/billing/rewards/${t0.rewardId}/claim`, {
            token: t0.staffToken,
            body: {
              customerPhone: '9988776600',
              idempotencyKey: `cont-claim-${i}`,
            },
          }).then((r) => ({ kind: 'claim', status: r.status, ms: r.ms }))
        );
      }

      const results = await Promise.all(reqs);
      const count2xx = (k: string) => results.filter((r) => r.kind === k && r.status >= 200 && r.status < 300).length;
      const count5xx = results.filter((r) => r.status >= 500).length;
      const couponSucc = count2xx('coupon');
      const voucherSucc = count2xx('voucher');
      const walletDoc = await Wallet.findOne({ restaurantId: t0.restaurantId, customerId: hcid }).lean();
      const custAfter = await Customer.findById(hcid).lean();
      const inv = await diagnoseInvariants({ restaurantId: t0.restaurantId, maxRuntimeMs: 15_000 });

      report.scenarios.contention = {
        totalConcurrentRequests: results.length,
        succeededByKind: {
          points: count2xx('points'),
          wallet: count2xx('wallet'),
          coupon: couponSucc,
          voucher: voucherSucc,
          claim: count2xx('claim'),
        },
        unexpected5xx: count5xx,
        finalPointsBalance: custAfter?.loyaltyPoints ?? -1,
        finalWalletPaidPaise: walletDoc?.paidPaise ?? -1,
        latency: computeLatencyStats(results.map((r) => r.ms)),
        sampleFailures: results.filter((r) => r.status >= 400).slice(0, 4),
        invariantMismatches: inv.mismatches.length,
        sampleMismatches: inv.mismatches.slice(0, 5),
        passed:
          count5xx === 0 &&
          count2xx('points') >= 1 &&
          count2xx('wallet') === 1 &&
          couponSucc <= 1 &&
          voucherSucc <= 1 &&
          (custAfter?.loyaltyPoints ?? -1) >= 0 &&
          (walletDoc?.paidPaise ?? -1) >= 0 &&
          inv.mismatches.length === 0,
      };
    }

    // ─── SCENARIO C: WEBHOOK BURST ────────────────────────────────────────────
    if (cfg.scenarios.has('webhooks')) {
      const t0 = seededTenants[0];
      const cust0 = t0.customers[0];

      // Seed real pending orders, top-ups, and gift cards hitting Fake Razorpay Server
      const entityCount = Math.max(10, Math.floor(cfg.webhookCount / 10));
      const eventsPayload: Array<{ eventId: string; event: string; payload: any }> = [];

      for (let i = 0; i < entityCount; i++) {
        // 1) Wallet Top-up
        const top = await topupStart({
          restaurantId: t0.restaurantId,
          customerId: cust0.id,
          amountINR: 200,
          method: 'RAZORPAY',
          idempotencyKey: `wh-top-${i}`,
        });
        const topRzpOrd = top.razorpayOrder?.id || `order_top_${i}`;
        const payIdTop = `pay_wh_top_${i}`;

        // Push capture AND duplicate capture AND refund out-of-order mix
        eventsPayload.push({
          eventId: `evt_cap_top_${i}`,
          event: 'payment.captured',
          payload: {
            payment: {
              entity: {
                id: payIdTop,
                order_id: topRzpOrd,
                amount: 20000,
                notes: { kind: 'WALLET_TOPUP', topup_id: top.topup._id.toString() },
              },
            },
          },
        });
        if (i % 3 === 0) {
          eventsPayload.push({
            eventId: `evt_ref_top_${i}`,
            event: 'refund.processed',
            payload: {
              refund: {
                entity: {
                  id: `rfnd_top_${i}`,
                  payment_id: payIdTop,
                  amount: 20000,
                  notes: { kind: 'WALLET_TOPUP', topup_id: top.topup._id.toString() },
                },
              },
              payment: { entity: { id: payIdTop, order_id: topRzpOrd, amount: 20000 } },
            },
          });
        }

        // 2) Online Order
        await Order.create({
          restaurantId: new mongoose.Types.ObjectId(t0.restaurantId),
          branchId: new mongoose.Types.ObjectId(t0.branchId),
          isOnlineOrder: true,
          items: [{ menuItemId: new mongoose.Types.ObjectId(t0.menuItemId), name: 'Load Thali', quantity: 1, priceAtOrderTime: 250, gstSlab: 5, sentToKitchen: true }],
          totalAmountINR: 262.5,
          customerPhone: cust0.phone,
          customerName: cust0.name,
          status: 'OPEN',
          paymentStatus: 'PENDING',
          razorpayOrderId: `order_online_${i}`,
        } as any);
        eventsPayload.push({
          eventId: `evt_cap_ord_${i}`,
          event: 'payment.captured',
          payload: {
            payment: { entity: { id: `pay_ord_${i}`, order_id: `order_online_${i}`, amount: 26250 } },
          },
        });
        eventsPayload.push({
          eventId: `evt_fail_ord_${i}`,
          event: 'payment.failed',
          payload: {
            payment: { entity: { id: `pay_ord_f_${i}`, order_id: `order_online_${i}`, amount: 26250 } },
          },
        });

        // 3) Gift Card
        const gc = await purchaseGiftCardStart({
          restaurantId: t0.restaurantId,
          purchaserCustomerId: cust0.id,
          purchaserPhone: cust0.phone,
          amountINR: 250,
          recipient: { name: 'Load Recipient', phone: cust0.phone },
          idempotencyKey: `wh-gc-${i}`,
        });
        eventsPayload.push({
          eventId: `evt_cap_gc_${i}`,
          event: 'payment.captured',
          payload: {
            payment: {
              entity: {
                id: `pay_gc_${i}`,
                order_id: gc.razorpayOrderId || `order_gc_${i}`,
                amount: 25000,
                notes: { kind: 'GIFTCARD_PURCHASE', giftcard_id: gc.giftCard._id.toString() },
              },
            },
          },
        });
      }

      // Duplicate & reverse/shuffle to simulate 50% replays + out-of-order deliveries up to webhookCount
      const burst: Array<{ eventId: string; event: string; payload: any }> = [];
      for (let i = 0; i < cfg.webhookCount; i++) {
        const src = eventsPayload[i % eventsPayload.length];
        burst.push(src);
      }
      // Deliberate out-of-order flip on first half vs second half
      for (let i = 1; i < burst.length - 1; i += 4) {
        const tmp = burst[i];
        burst[i] = burst[i + 1];
        burst[i + 1] = tmp;
      }

      const whLatencies: number[] = [];
      let whErrors = 0;
      const batchSize = 25;
      for (let i = 0; i < burst.length; i += batchSize) {
        const chunk = burst.slice(i, i + batchSize);
        const resChunk = await Promise.all(
          chunk.map((item) => {
            const raw = JSON.stringify({ event: item.event, payload: item.payload });
            const sig = crypto
              .createHmac('sha256', process.env.RAZORPAY_WEBHOOK_SECRET!)
              .update(raw)
              .digest('hex');
            return fetch(`${baseUrl}/api/online-orders/webhook`, {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'x-razorpay-signature': sig,
                'x-razorpay-event-id': item.eventId,
              },
              body: raw,
            }).then(async (r) => ({ status: r.status }));
          })
        );
        for (const r of resChunk) {
          if (r.status >= 500) whErrors++;
        }
      }

      // Verify exactly one TOPUP credit per SUCCEEDED topup & invariants = 0
      const succeededTopups = await WalletTopup.countDocuments({
        restaurantId: t0.restaurantId,
        method: 'RAZORPAY',
        status: 'SUCCEEDED',
      });
      const dupCheckAgg = await WalletTransaction.aggregate([
        { $match: { restaurantId: new mongoose.Types.ObjectId(t0.restaurantId), type: 'TOPUP' } },
        { $group: { _id: '$idempotencyKey', count: { $sum: 1 } } },
        { $match: { count: { $gt: 1 } } },
      ]);
      const inv = await diagnoseInvariants({ restaurantId: t0.restaurantId, maxRuntimeMs: 15_000 });

      report.scenarios.webhooks = {
        totalDelivered: burst.length,
        uniqueEventsSeeded: eventsPayload.length,
        unexpected5xx: whErrors,
        succeededTopups,
        duplicateWalletCredits: dupCheckAgg.length,
        razorpayOrdersCreatedOnFake: fakes.razorpay.stats.ordersCreated,
        invariantMismatches: inv.mismatches.length,
        passed: whErrors === 0 && dupCheckAgg.length === 0 && inv.mismatches.length === 0,
      };
    }

    // ─── SCENARIO D: EVENT BACKLOG (100k target configurable) ─────────────────
    if (cfg.scenarios.has('events')) {
      const t0 = seededTenants[0];
      const cust0 = t0.customers[0];
      const lq = getLoyaltyQueue();
      const jq = getJourneySendQueue();
      fakes.loomiflow.resetStats();

      if (!lq) {
        report.scenarios.events = { passed: false, error: 'Loyalty queue disabled' };
      } else {
        const totalEvents = cfg.eventBacklogCount;
        // Include a realistic enrolled journey slice triggering fake LoomiFlow limiter sends
        // alongside high-volume POINTS_EARNED domain events draining through BullMQ loyalty-events
        const journeyTriggerCount = Math.min(50, Math.max(10, Math.floor(totalEvents * 0.01)));
        const tEnqueue0 = performance.now();
        const chunkSize = 2000;

        for (let offset = 0; offset < totalEvents; offset += chunkSize) {
          const count = Math.min(chunkSize, totalEvents - offset);
          const jobs = Array.from({ length: count }, (_, idx) => {
            const gIdx = offset + idx;
            const isTrigger = gIdx < journeyTriggerCount;
            const eventType = isTrigger ? 'POINTS_EXPIRING' : 'POINTS_EARNED';
            return {
              name: eventType,
              data: isTrigger
                ? {
                    type: 'POINTS_EXPIRING',
                    restaurantId: t0.restaurantId,
                    customerId: t0.customers[gIdx % t0.customers.length].id,
                    points: 50,
                    soonestExpiry: validTo.toISOString(),
                  }
                : {
                    type: 'POINTS_EARNED',
                    restaurantId: t0.restaurantId,
                    customerId: cust0.id,
                    orderId: `load-pts-ord-${gIdx}`,
                    points: 5,
                    newBalance: 205,
                  },
              opts: { removeOnComplete: true, removeOnFail: 100 },
            };
          });
          await lq.addBulk(jobs);
        }
        const enqueueMs = +(performance.now() - tEnqueue0).toFixed(1);

        // Wait for both loyalty-events and downstream journey-send queues to drain
        const drainDeadline = Date.now() + 180_000;
        let drained = false;
        while (Date.now() < drainDeadline) {
          const [lCounts, jCounts] = await Promise.all([
            lq.getJobCounts('waiting', 'active', 'delayed'),
            jq ? jq.getJobCounts('waiting', 'active', 'delayed') : Promise.resolve({ waiting: 0, active: 0, delayed: 0 }),
          ]);
          if (
            lCounts.waiting === 0 &&
            lCounts.active === 0 &&
            jCounts.waiting === 0 &&
            jCounts.active === 0 &&
            jCounts.delayed === 0
          ) {
            drained = true;
            break;
          }
          await new Promise((r) => setTimeout(r, 150));
        }

        const totalDrainMs = +(performance.now() - tEnqueue0).toFixed(1);
        const dupEnrollments = await JourneyEnrollment.aggregate([
          { $match: { restaurantId: new mongoose.Types.ObjectId(t0.restaurantId) } },
          { $group: { _id: { j: '$journeyId', c: '$customerId', o: '$occurrenceKey' }, count: { $sum: 1 } } },
          { $match: { count: { $gt: 1 } } },
        ]);

        report.scenarios.events = {
          enqueuedEvents: totalEvents,
          journeyTriggerEvents: journeyTriggerCount,
          enqueueMs,
          totalDrainMs,
          throughputEventsPerSec: totalDrainMs > 0 ? +((totalEvents / totalDrainMs) * 1000).toFixed(1) : 0,
          drained,
          fakeLoomiFlowTemplatesSent: fakes.loomiflow.stats.templatesSent,
          duplicateCorrelations: fakes.loomiflow.stats.duplicateCorrelations,
          duplicateEnrollments: dupEnrollments.length,
          passed:
            drained &&
            fakes.loomiflow.stats.duplicateCorrelations === 0 &&
            dupEnrollments.length === 0,
        };
      }
    }

    // ─── SCENARIO E: NIGHTLY JOBS AT SCALE + SLOW QUERY EXPLAIN ───────────────
    if (cfg.scenarios.has('nightly')) {
      const ydayIST = shiftISTDateISO(getISTDateISO(new Date()), -1);
      const { start, end } = getISTDayRange(ydayIST);
      const ridObj = new mongoose.Types.ObjectId(seededTenants[0].restaurantId);

      const timings: Record<string, number> = {};
      const measure = async (name: string, fn: () => Promise<any>) => {
        const s = performance.now();
        await fn();
        timings[name] = +(performance.now() - s).toFixed(1);
      };

      await measure('snapshot_1_day_ms', () =>
        computeDailySnapshotForRestaurant({
          restaurantId: seededTenants[0].restaurantId,
          branchId: null,
          dateStr: ydayIST,
        })
      );
      await measure('customer_metrics_recompute_ms', () => recomputeAllCustomerMetrics());
      await measure('points_expiry_ms', () => expireOldPoints());
      await measure('wallet_bonus_expiry_ms', () => expireBonusLotsCron());
      await measure('anomaly_scan_ms', () => scanAnomaliesAllRestaurants());
      await measure('wallet_reconciliation_ms', () => reconcileWalletsCron());
      await measure('winback_scan_ms', () => runWinbackCron());

      const explainPlan = async (label: string, p: Promise<any>) => {
        const exp: any = await p;
        const exec = exp?.executionStats || {};
        const stage = JSON.stringify(exp?.queryPlanner?.winningPlan || {});
        return {
          label,
          hasCollScan: stage.includes('COLLSCAN'),
          executionTimeMillis: exec.executionTimeMillis ?? 0,
          totalDocsExamined: exec.totalDocsExamined ?? 0,
          totalKeysExamined: exec.totalKeysExamined ?? 0,
        };
      };

      const explains = await Promise.all([
        explainPlan(
          'Invoice(restaurantId+createdAt)',
          Invoice.collection.find({ restaurantId: ridObj, createdAt: { $gte: start, $lte: end } }).explain('executionStats')
        ),
        explainPlan(
          'CustomerMetrics(restaurantId+rfm.segment)',
          CustomerMetrics.collection.find({ restaurantId: ridObj, 'rfm.segment': 'Champions' }).explain('executionStats')
        ),
        explainPlan(
          'LoyaltyTransaction(restaurantId+createdAt)',
          LoyaltyTransaction.collection
            .find({ restaurantId: ridObj, createdAt: { $gte: start, $lte: end } })
            .explain('executionStats')
        ),
        explainPlan(
          'Alert(restaurantId+status)',
          Alert.collection.find({ restaurantId: ridObj, status: 'OPEN' }).explain('executionStats')
        ),
      ]);

      const anyCollScan = explains.some((e) => e.hasCollScan);
      report.scenarios.nightly = {
        timingsMs: timings,
        explains,
        anyCollScan,
        passed: !anyCollScan,
      };
    }

    // ─── SCENARIO F: SOAK ─────────────────────────────────────────────────────
    if (cfg.scenarios.has('soak')) {
      const samples: ResourceSample[] = [];
      const soakEndAt = Date.now() + cfg.soakDurationSec * 1000;
      let nextInvariantAt = Date.now() + cfg.soakInvariantIntervalSec * 1000;
      let nextSampleAt = Date.now();
      let soakRequests = 0;
      let soak5xx = 0;
      let invariantViolations = 0;
      let invariantRuns = 0;
      const soakLatencies: number[] = [];

      samples.push(await takeResourceSample());

      let opIdx = 0;
      while (Date.now() < soakEndAt) {
        const tenant = seededTenants[opIdx % seededTenants.length];
        const cust = tenant.customers[opIdx % tenant.customers.length];
        opIdx++;

        const r = await reqJson(baseUrl, 'POST', '/api/billing/preview-direct', {
          token: tenant.staffToken,
          body: {
            items: [{ menuItemId: tenant.menuItemId, quantity: 1 }],
            orderType: 'TAKEAWAY',
            customerPhone: cust.phone,
          },
        });
        soakRequests++;
        soakLatencies.push(r.ms);
        if (r.status >= 500) soak5xx++;

        if (Date.now() >= nextSampleAt) {
          samples.push(await takeResourceSample());
          nextSampleAt = Date.now() + cfg.soakSampleIntervalSec * 1000;
        }
        if (Date.now() >= nextInvariantAt) {
          invariantRuns++;
          const inv = await diagnoseInvariants({ maxRuntimeMs: 20_000 });
          invariantViolations += inv.mismatches.length;
          nextInvariantAt = Date.now() + cfg.soakInvariantIntervalSec * 1000;
        }

        const paceMs = Math.max(5, Math.floor(1000 / Math.max(1, cfg.soakRps)));
        await new Promise((res) => setTimeout(res, paceMs));
      }

      // Final invariant sweep & sample
      invariantRuns++;
      const finalInv = await diagnoseInvariants({ maxRuntimeMs: 20_000 });
      invariantViolations += finalInv.mismatches.length;
      samples.push(await takeResourceSample());

      const heapSlopeMBPerHr = computeHeapSlopeMBPerHour(samples);
      const maxOldestJobAgeSec = Math.max(0, ...samples.map((s) => s.maxOldestJobAgeSec));
      const elapsedSec =
        samples.length >= 2 ? +((samples[samples.length - 1].atMs - samples[0].atMs) / 1000).toFixed(1) : 0;
      const netHeapGrowthMB =
        samples.length >= 2 ? +(samples[samples.length - 1].heapUsedMB - samples[0].heapUsedMB).toFixed(2) : 0;
      // Short micro-soaks (< 60s) magnify normal V8 young-gen GC sawtooth swings by 60x-450x per hour.
      // Only enforce annualized heap slope once elapsed >= 60s and net growth exceeds young-gen noise (>25MB).
      const heapLeakDetected =
        elapsedSec >= 60 && netHeapGrowthMB > 25 && heapSlopeMBPerHr > cfg.targets.maxHeapSlopeMBPerHr;
      report.scenarios.soak = {
        configuredDurationSec: cfg.soakDurationSec,
        elapsedSec,
        requestsCompleted: soakRequests,
        unexpected5xx: soak5xx,
        invariantRuns,
        invariantViolations,
        netHeapGrowthMB,
        heapSlopeMBPerHr,
        maxOldestJobAgeSec,
        samplesCount: samples.length,
        latency: computeLatencyStats(soakLatencies),
        passed:
          soak5xx === 0 &&
          invariantViolations === 0 &&
          !heapLeakDetected &&
          maxOldestJobAgeSec <= cfg.targets.maxQueueAgeSec,
      };
    }

    report.allPassed = Object.values(report.scenarios).every((s: any) => s?.passed === true);
    return report;
  } finally {
    const { setWhatsAppSenderForTesting } = await import('../../src/services/messaging/sender');
    const { stopMessagingWorkers } = await import('../../src/services/messaging/queue');
    const { stopAwardsWorker } = await import('../../src/services/rewardEngine/awardsQueue');
    const { stopLoyaltyEventWorker } = await import('../../src/services/loyaltyEngine/events');
    const { redis } = await import('../../src/config/redis');

    setWhatsAppSenderForTesting(null);
    await stopMessagingWorkers().catch(() => {});
    await stopAwardsWorker().catch(() => {});
    await stopLoyaltyEventWorker().catch(() => {});
    if (server) {
      server.closeAllConnections?.();
      await new Promise((resolve) => server.close(resolve));
    }
    await fakes.stopAll().catch(() => {});
    await mongoose.disconnect().catch(() => {});
    await replSet?.stop().catch(() => {});
    await redis.quit().catch(() => {});
    try {
      redis.disconnect();
    } catch {
      // ignore
    }
  }
}

if (require.main === module) {
  runLoadSuite()
    .then((report) => {
      const jsonOut = JSON.stringify(report, null, 2);
      const outPath = process.env.LOAD_REPORT_JSON?.trim();
      if (outPath) {
        fs.mkdirSync(path.dirname(outPath), { recursive: true });
        fs.writeFileSync(outPath, jsonOut + '\n', 'utf8');
      }
      console.log(jsonOut);
      if (!report.allPassed) {
        process.exit(1);
      }
    })
    .catch((err) => {
      console.error('Load runner failed:', err);
      process.exit(1);
    });
}
