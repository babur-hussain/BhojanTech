import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { Permission } from '@restaurant/types';
import { AuthRequest, requireAuth, requirePermission } from '../middleware/auth.middleware';
import { RedisRateLimitStore } from '../utils/redisCluster';
import * as printBridgeCtrl from '../controllers/printBridge.controller';

const router: Router = Router();

const pairLimiter = rateLimit({
  windowMs: 5 * 60 * 1000,
  limit: 12,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  store: new RedisRateLimitStore('rl:print-bridge:pair'),
  keyGenerator: (req) => `${(req as AuthRequest).user?.userId || 'anon'}:${req.ip || 'ip'}`,
  message: { error: 'Too many pairing attempts. Please wait a few minutes and check the code.' },
});

const printDispatchLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 60,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  store: new RedisRateLimitStore('rl:print-bridge:print'),
  keyGenerator: (req) => (req as AuthRequest).user?.userId || req.ip || 'anon',
  message: { error: 'Too many print commands sent. Please wait a moment.' },
});

router.use(requireAuth);

// Web counter computer routes
const WEB_TERMINAL_PERMS = [
  Permission.INVOICE_CREATE,
  Permission.POS_ACCESS,
  Permission.SETTINGS_MANAGE,
];
router.post('/terminal/setup', requirePermission(WEB_TERMINAL_PERMS), printBridgeCtrl.setupWebTerminal);
router.get('/terminal/status', requirePermission(WEB_TERMINAL_PERMS), printBridgeCtrl.getWebTerminalStatus);
router.get('/terminal/pending-jobs', requirePermission(WEB_TERMINAL_PERMS), printBridgeCtrl.getPendingPrintJobs);
router.post('/terminal/rotate-code', requirePermission(WEB_TERMINAL_PERMS), printBridgeCtrl.rotatePairCode);
router.post('/terminal/toggle-pairing', requirePermission(WEB_TERMINAL_PERMS), printBridgeCtrl.toggleTerminalPairing);
router.delete('/terminal/pairings/:pairingId', requirePermission(WEB_TERMINAL_PERMS), printBridgeCtrl.revokeMobilePairing);
router.post('/jobs/:jobId/claim', requirePermission(WEB_TERMINAL_PERMS), printBridgeCtrl.claimPrintJob);
router.post('/jobs/:jobId/complete', requirePermission(WEB_TERMINAL_PERMS), printBridgeCtrl.completePrintJob);

// Mobile app routes
const MOBILE_PRINT_PERMS = [
  Permission.INVOICE_CREATE,
  Permission.POS_ACCESS,
  Permission.INVOICE_VIEW,
];
router.post('/pair', pairLimiter, requirePermission(MOBILE_PRINT_PERMS), printBridgeCtrl.pairMobileDevice);
router.get('/mobile/status', requirePermission(MOBILE_PRINT_PERMS), printBridgeCtrl.getMobileBridgeStatus);
router.delete('/mobile/unpair', requirePermission(MOBILE_PRINT_PERMS), printBridgeCtrl.unpairMobileDevice);
router.post('/print-invoice', printDispatchLimiter, requirePermission(MOBILE_PRINT_PERMS), printBridgeCtrl.requestRemoteInvoicePrint);
router.get('/jobs/:jobId', requirePermission(MOBILE_PRINT_PERMS), printBridgeCtrl.getPrintJobStatus);

export default router;
