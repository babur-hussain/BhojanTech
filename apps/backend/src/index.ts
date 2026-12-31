// ⚠️ Load environment variables FIRST before any other imports
import dotenv from 'dotenv';
dotenv.config();

import { initSentry, Sentry } from './config/sentry';
initSentry();
import { assertProductionEnvConfig, verifyProductionInfraAtBoot } from './utils/productionGuards';
assertProductionEnvConfig();

import express, { Express } from 'express';
import http from 'http';
import { Server } from 'socket.io';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import compression from 'compression';
import morgan from 'morgan';
import mongoSanitize from 'express-mongo-sanitize';
import cookieParser from 'cookie-parser';
import crypto from 'crypto';
import { connectDB } from './config/db';
import logger from './utils/logger';
import { errorHandler } from './middleware/error.middleware';
import {
  attachSocketRedisPubSub,
  closeSocketRedisPubSub,
  RedisRateLimitStore,
} from './utils/redisCluster';
import { setIO } from './utils/socket';
import { ALLOWED_ORIGINS } from './utils/origins';
import {
  attachSessionRevokeRedisSubscriber,
  attachSocketSessionSecurity,
  closeSessionRevokeSubscriber,
} from './utils/socketSession';

const app: Express = express();
app.disable('x-powered-by');
const server = http.createServer(app);
// Match Nginx upstream keepalive (>= 65s) to prevent 502 connection reset races
server.keepAliveTimeout = 65000;
server.headersTimeout = 66000;
server.requestTimeout = 30000;
export const io = new Server(server, {
  cors: {
    origin: ALLOWED_ORIGINS,
    methods: ['GET', 'POST'],
    credentials: true,
  },
});
setIO(io);

// ─── CORS — Manual implementation (nuclear approach) ─────────────────────────
// The cors npm package was unreliable with Helmet. We set headers manually
// on EVERY response before any other middleware can interfere.

app.use((req, res, next) => {
  const origin = req.headers.origin as string | undefined;
  if (origin && ALLOWED_ORIGINS.includes(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,DELETE,PATCH,OPTIONS');
    res.setHeader(
      'Access-Control-Allow-Headers',
      'Content-Type,Authorization,X-Request-Id,x-branch-id,X-XSRF-TOKEN,X-Client-Platform,x-table-token,x-order-token'
    );
    res.setHeader('Access-Control-Max-Age', '86400'); // Cache preflight for 24h
  }

  // Handle preflight immediately — don't let ANY other middleware touch it
  if (req.method === 'OPTIONS') {
    return res.sendStatus(204);
  }

  next();
});

// Helmet — security headers (AFTER our manual CORS)
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'none'"],
      frameAncestors: ["'none'"],
    },
  },
  crossOriginEmbedderPolicy: false,
  crossOriginOpenerPolicy: false,
  crossOriginResourcePolicy: { policy: 'cross-origin' },
}));

const captureRawBody = (req: any, _res: any, buf: Buffer) => {
  req.rawBody = buf;
};
const moneyJsonParser = express.json({ limit: '64kb', verify: captureRawBody });
const webhookJsonParser = express.json({ limit: '128kb', verify: captureRawBody });

app.use('/api/billing', moneyJsonParser);
app.use('/api/wallet', moneyJsonParser);
app.use('/api/giftcards', moneyJsonParser);
app.use('/api/loyalty', moneyJsonParser);
app.use('/api/coupons', moneyJsonParser);
app.use('/api/rewards', moneyJsonParser);
app.use('/api/vouchers', moneyJsonParser);
app.use('/api/online-orders/webhook', webhookJsonParser);
app.use('/api/online-orders/stripe-webhook', webhookJsonParser);
app.use('/api/whatsapp/status-webhook', webhookJsonParser);

app.use(express.json({
  limit: '2mb', // Support base64 images in menu items
  verify: captureRawBody,
}));
app.use(cookieParser());
app.use(mongoSanitize());
app.use(compression({ threshold: 1024, level: 4 }));

// Configurable proxy hop count / subnet list for reverse proxies & LBs (e.g. "2" for CloudFront/ALB -> Nginx -> Node)
function resolveTrustProxy(raw?: string): number | boolean | string {
  const val = (raw ?? '').trim();
  if (!val) return 1;
  if (val.toLowerCase() === 'true') return true;
  if (val.toLowerCase() === 'false') return false;
  if (/^\d+$/.test(val)) return Number(val);
  return val;
}
const TRUST_PROXY_SETTING = resolveTrustProxy(process.env.TRUST_PROXY);
app.set('trust proxy', TRUST_PROXY_SETTING);

const morganFormat = process.env.NODE_ENV === "production" ? "combined" : "dev";
app.set('etag', 'strong');
app.use(morgan(morganFormat, {
  skip: (req) => req.path === '/health' || req.path === '/api/health',
  stream: {
    write: (message: string) => logger.info(message.trim())
  }
}));
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 120,
  store: new RedisRateLimitStore('rl:auth:session'),
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: 'Too many auth requests',
});
const orderLimiter = rateLimit({
  windowMs: 1 * 60 * 1000,
  limit: 60,
  skip: (req) => req.method === 'GET', // Don't throttle POS polling reads
  store: new RedisRateLimitStore('rl:order'),
  message: 'Too many order requests',
});
const aiLimiter = rateLimit({
  windowMs: 1 * 60 * 1000,
  limit: 20,
  store: new RedisRateLimitStore('rl:ai'),
  message: 'Too many AI requests',
});

app.use(
  rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 500, // General IP max limit
    skip: (req) => req.path === '/health' || req.path === '/api/health',
    store: new RedisRateLimitStore('rl:global'),
    standardHeaders: 'draft-7',
    legacyHeaders: false,
  })
);

// Database Connection (lazy/main-entry guarded so circular route imports don't boot servers in tests)
import mongoose from 'mongoose';

// Request ID middleware — attach a unique ID to every request for log correlation
app.use((req, _res, next) => {
  const reqId = (req.headers['x-request-id'] as string) || crypto.randomUUID();
  (req as any).requestId = reqId;
  next();
});

// Log Mongoose connection lifecycle events
mongoose.connection.on('disconnected', () => console.warn('MongoDB disconnected — will attempt to reconnect...'));
mongoose.connection.on('reconnected', () => console.log('MongoDB reconnected ✅'));
mongoose.connection.on('error', (err) => console.error('MongoDB connection error:', err.message));

// Socket.io for Real-time (server-side DeviceSession + User verification)
attachSocketSessionSecurity(io);

io.on('connection', (socket) => {
  console.log('A user connected:', socket.id);

  socket.on('join_restaurant', (data: any) => {
    let restaurantId: string | undefined;
    let branchId: string | undefined;

    if (typeof data === 'string') {
      restaurantId = data;
    } else if (data && typeof data === 'object') {
      restaurantId = data.restaurantId;
      branchId = data.branchId;
    }

    if (!restaurantId || !mongoose.Types.ObjectId.isValid(restaurantId)) {
      return socket.emit('error', 'Valid restaurantId is required');
    }

    const user = (socket as any).user;
    if (!user || (user.role !== 'SUPER_OWNER' && user.restaurantId !== restaurantId)) {
      return socket.emit('error', 'Unauthorized to join this restaurant');
    }

    socket.join(`restaurant_${restaurantId}`);
    if (branchId && branchId !== 'all') {
      if (!mongoose.Types.ObjectId.isValid(branchId)) {
        return socket.emit('error', 'Invalid branchId');
      }
      if (user.role === 'BRANCH_MANAGER') {
        if (!Array.isArray(user.accessibleBranches) || !user.accessibleBranches.includes(branchId)) {
          return socket.emit('error', 'Unauthorized to join this branch');
        }
      } else if (user.role !== 'SUPER_OWNER' && user.role !== 'OWNER' && user.branchId !== branchId) {
        return socket.emit('error', 'Unauthorized to join this branch');
      }
      import('./models/Branch').then(({ Branch }) => {
        const query = user.role === 'SUPER_OWNER' ? { _id: branchId } : { _id: branchId, restaurantId };
        Branch.exists(query).then((exists) => {
          if (exists) {
            socket.join(`restaurant_${restaurantId}_branch_${branchId}`);
          }
        }).catch(() => {});
      });
    } else {
      console.log(`Socket ${socket.id} joined room restaurant_${restaurantId} (SUPER_OWNER or Legacy)`);
      // Auto-join all branches for owners who want a consolidated view
      if (user.role === 'SUPER_OWNER' || user.role === 'OWNER') {
        import('./models/Branch').then(({ Branch }) => {
          Branch.find({ restaurantId }).select('_id').lean().then(branches => {
            branches.forEach(b => {
              socket.join(`restaurant_${restaurantId}_branch_${b._id}`);
              console.log(`Socket ${socket.id} auto-joined branch room restaurant_${restaurantId}_branch_${b._id}`);
            });
          });
        });
      }
    }
  });

  socket.on('join_order', async (orderId: unknown) => {
    const user = (socket as any).user;
    const customerScope = (socket as any).customerScope as
      | { tableId?: string; orderId?: string; restaurantId: string; qrVersion?: number }
      | undefined;

    if (!user && !customerScope) {
      return socket.emit('error', 'Unauthorized');
    }
    // Validate orderId is a valid MongoDB ObjectId string
    if (typeof orderId !== 'string' || !/^[a-fA-F0-9]{24}$/.test(orderId)) {
      return socket.emit('error', 'Invalid orderId format');
    }
    try {
      const { Order } = await import('./models/Order');
      let allowed = false;
      if (user) {
        allowed = Boolean(
          user.role === 'SUPER_OWNER'
            ? await Order.exists({ _id: orderId })
            : await Order.exists({ _id: orderId, restaurantId: user.restaurantId })
        );
      } else if (customerScope) {
        if (customerScope.orderId && customerScope.orderId === orderId) {
          allowed = Boolean(
            await Order.exists({ _id: orderId, restaurantId: customerScope.restaurantId })
          );
        } else if (customerScope.tableId) {
          const { Table } = await import('./models/Table');
          const tbl: any = await Table.findOne({
            _id: customerScope.tableId,
            restaurantId: customerScope.restaurantId,
          })
            .select('qrVersion')
            .lean();
          if (tbl && (tbl.qrVersion ?? 1) === customerScope.qrVersion) {
            allowed = Boolean(
              await Order.exists({
                _id: orderId,
                restaurantId: customerScope.restaurantId,
                tableId: customerScope.tableId,
              })
            );
          }
        }
      }
      if (!allowed) {
        return socket.emit('error', 'Unauthorized to join this order room');
      }
      socket.join(`order_${orderId}`);
      console.log(`Socket ${socket.id} joined order room order_${orderId}`);
    } catch {
      socket.emit('error', 'Failed to join order room');
    }
  });

  // ── Paired Web Printer Bridge Socket Handlers ──────────────────────────────
  socket.on('print_bridge:register_terminal', async (data: any) => {
    try {
      const user = (socket as any).user;
      const terminalId = typeof data?.terminalId === 'string' ? data.terminalId.trim() : '';
      if (!user?.restaurantId || !terminalId) return;

      const [{ PrintTerminal }, bridgeSvc] = await Promise.all([
        import('./models/PrintBridge'),
        import('./services/printBridgeService'),
      ]);

      const terminal = await PrintTerminal.findOne({
        restaurantId: user.restaurantId,
        terminalId,
        isActive: true,
      });
      if (!terminal) return;

      const termBranchId = terminal.branchId.toString();
      if (user.role === 'BRANCH_MANAGER') {
        if (!Array.isArray(user.accessibleBranches) || !user.accessibleBranches.includes(termBranchId)) {
          return;
        }
      } else if (user.role !== 'SUPER_OWNER' && user.role !== 'OWNER' && user.branchId !== termBranchId) {
        return;
      }

      const terminalDocId = terminal._id.toString();
      socket.join(`print_terminal_${terminalDocId}`);
      (socket as any).data = {
        ...((socket as any).data || {}),
        printTerminalDocId: terminalDocId,
      };

      if (typeof data?.qzConnected === 'boolean') {
        terminal.qzConnected = data.qzConnected;
      }
      if (Array.isArray(data?.availablePrinters)) {
        terminal.availablePrinters = data.availablePrinters
          .filter((p: unknown): p is string => typeof p === 'string' && p.trim().length > 0)
          .map((p: string) => p.trim())
          .slice(0, 50);
      }
      terminal.isOnline = true;
      terminal.lastSeenAt = new Date();
      await terminal.save();

      await bridgeSvc.markTerminalSocketOnline(terminalDocId, socket.id);
      await bridgeSvc.broadcastTerminalStatusToPairings(terminal);
    } catch (err) {
      console.warn('[PrintBridge] register_terminal error:', (err as Error).message);
    }
  });

  socket.on('print_bridge:qz_state', async (data: any) => {
    try {
      const user = (socket as any).user;
      const registeredDocId = (socket as any).data?.printTerminalDocId;
      const terminalId = typeof data?.terminalId === 'string' ? data.terminalId.trim() : '';
      if (!user?.restaurantId || !terminalId) return;

      const [{ PrintTerminal }, bridgeSvc] = await Promise.all([
        import('./models/PrintBridge'),
        import('./services/printBridgeService'),
      ]);

      const terminal = await PrintTerminal.findOne({
        restaurantId: user.restaurantId,
        terminalId,
        isActive: true,
      });
      if (!terminal) return;

      const terminalDocId = terminal._id.toString();
      if (registeredDocId !== terminalDocId) {
        const termBranchId = terminal.branchId.toString();
        if (user.role === 'BRANCH_MANAGER') {
          if (!Array.isArray(user.accessibleBranches) || !user.accessibleBranches.includes(termBranchId)) {
            return;
          }
        } else if (user.role !== 'SUPER_OWNER' && user.role !== 'OWNER' && user.branchId !== termBranchId) {
          return;
        }
        socket.join(`print_terminal_${terminalDocId}`);
        (socket as any).data = {
          ...((socket as any).data || {}),
          printTerminalDocId: terminalDocId,
        };
      }

      if (typeof data?.qzConnected === 'boolean') {
        terminal.qzConnected = data.qzConnected;
      }
      if (Array.isArray(data?.availablePrinters)) {
        terminal.availablePrinters = data.availablePrinters
          .filter((p: unknown): p is string => typeof p === 'string' && p.trim().length > 0)
          .map((p: string) => p.trim())
          .slice(0, 50);
      }
      terminal.isOnline = true;
      terminal.lastSeenAt = new Date();
      await terminal.save();

      await bridgeSvc.markTerminalSocketOnline(terminalDocId, socket.id);
      await bridgeSvc.broadcastTerminalStatusToPairings(terminal);
    } catch (err) {
      console.warn('[PrintBridge] qz_state error:', (err as Error).message);
    }
  });

  socket.on('print_bridge:subscribe_mobile', async (data: any) => {
    try {
      const user = (socket as any).user;
      const pairingId = typeof data?.pairingId === 'string' ? data.pairingId.trim() : '';
      const mobileDeviceId =
        typeof data?.mobileDeviceId === 'string' ? data.mobileDeviceId.trim() : '';
      if (!user?.restaurantId || !pairingId || !mobileDeviceId) return;
      if (!mongoose.Types.ObjectId.isValid(pairingId)) return;

      const [{ PrintPairing, PrintTerminal }, bridgeSvc] = await Promise.all([
        import('./models/PrintBridge'),
        import('./services/printBridgeService'),
      ]);

      const pairing = await PrintPairing.findOne({
        _id: pairingId,
        restaurantId: user.restaurantId,
        userId: user.userId,
        mobileDeviceId,
        isActive: true,
      });
      if (!pairing) {
        socket.emit('print_bridge:unpaired', {
          pairingId,
          reason: 'Pairing is no longer active.',
        });
        return;
      }

      socket.join(`print_pairing_${pairing._id}`);
      const terminal = await PrintTerminal.findById(pairing.terminalDocId);
      const statusPayload = await bridgeSvc.computeMobileBridgeStatus(pairing, terminal);
      socket.emit('print_bridge:status', statusPayload);
    } catch (err) {
      console.warn('[PrintBridge] subscribe_mobile error:', (err as Error).message);
    }
  });

  socket.on('disconnect', async () => {
    console.log('User disconnected:', socket.id);
    const terminalDocId = (socket as any).data?.printTerminalDocId;
    if (terminalDocId) {
      try {
        const [{ PrintTerminal }, bridgeSvc] = await Promise.all([
          import('./models/PrintBridge'),
          import('./services/printBridgeService'),
        ]);
        const remaining = await bridgeSvc.removeTerminalSocket(terminalDocId, socket.id);
        if (remaining === 0) {
          const terminal = await PrintTerminal.findById(terminalDocId);
          if (terminal) {
            await bridgeSvc.broadcastTerminalStatusToPairings(terminal);
          }
        }
      } catch {
        // ignore disconnect cleanup errors
      }
    }
  });
});
import restaurantRoutes from './routes/restaurant.routes';
import authRoutes from './routes/auth.routes';
import menuRoutes from './routes/menu.routes';
import tableRoutes from './routes/table.routes';
import orderRoutes from './routes/order.routes';
import kotRoutes from './routes/kot.routes';
import billingRoutes from './routes/billing.routes';
import inventoryRoutes from './routes/inventory.routes';
import staffRoutes from './routes/staff.routes';
import analyticsRoutes from './routes/analytics.routes';
import aiRoutes from './routes/ai.routes';
import qrRoutes from './routes/qr.routes';
import onlineOrderRoutes from './routes/onlineOrder.routes';
import integrationRoutes from './routes/integration.routes';
import accountingRoutes from './routes/accounting.routes';
import expenseRoutes from './routes/expense.routes';
import tdsRoutes from './routes/tds.routes';
import customerRoutes from './routes/customer.routes';
import branchRoutes from './routes/branch.routes';
import pushRoutes from './routes/push.routes';
import superAdminRoutes from './routes/superAdmin.routes';
import retailItemRoutes from './routes/retailItem.routes';
import bookingRoutes from './routes/bookingRoutes';
import mediaRoutes from './routes/media.routes';
import loyaltyRoutes from './routes/loyalty.routes';
import publicRoutes from './routes/public/public.routes';
import qzRoutes from './routes/qz.routes';
import printBridgeRoutes from './routes/printBridge.routes';

app.use('/api/restaurant', restaurantRoutes);
// Public routes
app.use('/api/v1/public', publicRoutes);
import { initCronJobs, stopCronJobs } from './utils/cronJobs';
import {
  startLoyaltyEventWorker,
  stopLoyaltyEventWorker,
} from './services/loyaltyEngine/events';
import {
  startAwardsWorker,
  stopAwardsWorker,
} from './services/rewardEngine/awardsQueue';
import {
  isJourneysKillSwitchEnabled,
  startMessagingWorkers,
  stopMessagingWorkers,
} from './services/messaging';
import './services/menuSync.service'; // Ensure BullMQ menu-sync producer queue is initialized
import {
  startMenuSyncWorker,
  stopMenuSyncWorker,
} from './workers/menuSync.worker';
import { menuSyncQueue, redisConnection } from './config/queue';
// Routes
app.use('/api/auth', authLimiter, authRoutes);
app.use('/api/menu', menuRoutes);
app.use('/api/media', mediaRoutes); // Image proxy — serves S3 images without public bucket access
app.use('/api/tables', tableRoutes);
app.use('/api/orders', orderLimiter, orderRoutes);
app.use('/api/kots', kotRoutes);
app.use('/api/billing', billingRoutes);
app.use('/api/inventory', inventoryRoutes);
app.use('/api/staff', staffRoutes);
app.use('/api/analytics', analyticsRoutes);
app.use('/api/ai', aiLimiter, aiRoutes);
app.use('/api/qr', qrRoutes);
app.use('/api/online-orders', orderLimiter, onlineOrderRoutes);
app.use('/api/integrations', integrationRoutes);
app.use('/api/accounting', accountingRoutes);
app.use('/api/expenses', expenseRoutes);
app.use('/api/tds', tdsRoutes);
app.use('/api/customers', customerRoutes);
app.use('/api/branches', branchRoutes);
app.use('/api/push', pushRoutes);
app.use('/api/super-admin', superAdminRoutes);
app.use('/api/retail-items', retailItemRoutes);
app.use('/api/bookings', bookingRoutes);
app.use('/api/loyalty', loyaltyRoutes);
import customerLoyaltyRoutes from './routes/customerLoyalty.routes';
app.use('/api/customer/loyalty', customerLoyaltyRoutes);
import couponRoutes from './routes/coupon.routes';
app.use('/api/coupons', couponRoutes);
import customerCouponRoutes from './routes/customerCoupon.routes';
app.use('/api/customer/coupons', customerCouponRoutes);
import rewardRoutes from './routes/reward.routes';
app.use('/api/rewards', rewardRoutes);
import stampProgramRoutes from './routes/stampProgram.routes';
app.use('/api/stamp-programs', stampProgramRoutes);
import milestoneRoutes from './routes/milestone.routes';
app.use('/api/milestones', milestoneRoutes);
import voucherRoutes from './routes/voucher.routes';
app.use('/api/vouchers', voucherRoutes);
import customerRewardRoutes from './routes/customerReward.routes';
app.use('/api/customer', customerRewardRoutes);
import walletRoutes from './routes/wallet.routes';
app.use('/api/wallet', walletRoutes);
import giftcardRoutes from './routes/giftcard.routes';
app.use('/api/giftcards', giftcardRoutes);
import customerWalletRoutes from './routes/customerWallet.routes';
app.use('/api/customer', customerWalletRoutes);
app.use('/api/qz', qzRoutes);
app.use('/api/print-bridge', printBridgeRoutes);
import customerLedgerRoutes from './routes/customerLedger.routes';
app.use('/api/customer-ledger', customerLedgerRoutes);
import whatsappWebhookRoutes from './routes/whatsapp.routes';
app.use('/api/whatsapp', whatsappWebhookRoutes);
import messagingRoutes from './routes/messaging.routes';
app.use('/api/messaging', messagingRoutes);
import campaignRoutes from './routes/campaign.routes';
app.use('/api/campaigns', campaignRoutes);
import publicUnsubscribeRoutes from './routes/publicUnsubscribe.routes';
app.use('/api/public', publicUnsubscribeRoutes);
import customerPreferencesRoutes from './routes/customerPreferences.routes';
app.use('/api/customer/preferences', customerPreferencesRoutes);
import insightsRoutes from './routes/insights.routes';
app.use('/api/insights', insightsRoutes);
import meRoutes from './routes/me.routes';
app.use('/api/me', meRoutes);

import healthRoutes from './routes/health.routes';
import opsRoutes from './routes/ops.routes';
import { getMetricsHandler } from './utils/metrics';

app.use('/api/ops', opsRoutes);
app.get('/metrics', getMetricsHandler);
app.use('/health', healthRoutes);
app.use('/api/health', healthRoutes);

// Sentry error handler must come BEFORE custom error handler
Sentry.setupExpressErrorHandler(app);

app.use(errorHandler);

const PORT = process.env.PORT || 8080;
const RUN_HTTP = process.env.RUN_HTTP !== 'false';
const RUN_WORKERS = process.env.RUN_WORKERS !== 'false';

export { app };

if (require.main === module) {
  (async () => {
    try {
      attachSocketRedisPubSub(io);
      attachSessionRevokeRedisSubscriber(io);
      await connectDB();
      await verifyProductionInfraAtBoot();

      if (RUN_WORKERS) {
        initCronJobs();
        startLoyaltyEventWorker();
        startAwardsWorker();
        startMessagingWorkers();
        startMenuSyncWorker();
        console.log(`[Messaging] Startup kill switch JOURNEYS_ENABLED=${isJourneysKillSwitchEnabled()}`);
      } else {
        console.log('[Boot] RUN_WORKERS=false — running stateless API/Socket node only');
      }

      if (RUN_HTTP) {
        server.listen(PORT, () => {
          console.log(`Server is running on port ${PORT} (trust_proxy=${String(TRUST_PROXY_SETTING)}, workers=${RUN_WORKERS})`);
        });
      } else {
        console.log('[Boot] RUN_HTTP=false — running dedicated background worker node');
      }
    } catch (bootErr: any) {
      console.error(bootErr?.message || bootErr);
      process.exit(1);
    }
  })();

  // ─── Graceful Shutdown ─────────────────────────────────────────────────────────
  let shuttingDown = false;
  const gracefulShutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`\n${signal} received. Shutting down gracefully...`);

    const forceTimer = setTimeout(() => {
      console.error('Forced shutdown after timeout.');
      process.exit(1);
    }, 15000);
    forceTimer.unref();

    const closeInfra = async () => {
      stopCronJobs();

      await Promise.all([
        stopLoyaltyEventWorker(),
        stopAwardsWorker(),
        stopMessagingWorkers(),
        stopMenuSyncWorker(),
      ]).catch((err) => console.error('Error draining BullMQ workers:', err));

      await menuSyncQueue.close().catch(() => {});
      await redisConnection.quit().catch(() => {});

      try {
        await new Promise<void>((resolve) => io.close(() => resolve()));
      } catch {
        // ignore Socket.IO close errors
      }

      await closeSocketRedisPubSub().catch(() => {});
      await closeSessionRevokeSubscriber().catch(() => {});

      try {
        await mongoose.connection.close();
        console.log('MongoDB connection closed.');
      } catch (err) {
        console.error('Error closing MongoDB:', err);
      }
      try {
        const { redis: redisClient } = await import('./config/redis');
        await redisClient.quit();
        console.log('Redis connection closed.');
      } catch (err) {
        console.error('Error closing Redis:', err);
      }
      clearTimeout(forceTimer);
      process.exit(0);
    };

    if (RUN_HTTP && server.listening) {
      server.close(async () => {
        console.log('HTTP server closed.');
        await closeInfra();
      });
    } else {
      await closeInfra();
    }
  };

  process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
  process.on('SIGINT', () => gracefulShutdown('SIGINT'));
}

