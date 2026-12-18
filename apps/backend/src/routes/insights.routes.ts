import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { Permission } from '@restaurant/types';
import { requireAuth, requirePermission } from '../middleware/auth.middleware';
import { RedisRateLimitStore } from '../utils/redisCluster';
import { auditAdminMutation } from '../utils/audit';
import * as insights from '../controllers/insights.controller';

const router: Router = Router();
router.use(requireAuth);
router.use(auditAdminMutation({ targetType: 'INSIGHTS', onlyPaths: /^\/(snapshots\/rebuild|alerts|ai\/acknowledge)/ }));

const exportLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  keyGenerator: (req: any) => `${req.user?.restaurantId || 'anon'}:${req.user?.userId || req.ip}`,
  store: new RedisRateLimitStore('rl:insights_export'),
  message: 'Too many analytics CSV exports. Please retry later.',
});

router.get('/overview', requirePermission(Permission.ANALYTICS_VIEW), insights.overview);
router.get('/cohorts', requirePermission(Permission.ANALYTICS_VIEW), insights.cohorts);
router.get('/segments', requirePermission(Permission.ANALYTICS_VIEW), insights.segments);
router.get('/customers/export', requirePermission(Permission.ANALYTICS_EXPORT), exportLimiter, insights.exportCustomersCsv);
router.get('/customers/:customerId', requirePermission(Permission.ANALYTICS_VIEW), insights.customerDetailInsights);
router.get('/customers', requirePermission(Permission.ANALYTICS_VIEW), insights.customers);
router.get('/tiers', requirePermission(Permission.ANALYTICS_VIEW), insights.tiers);
router.get('/branches', requirePermission(Permission.ANALYTICS_VIEW), insights.branches);
router.get('/offers', requirePermission(Permission.ANALYTICS_VIEW), insights.offers);

router.post(
  '/snapshots/rebuild',
  requirePermission([Permission.SETTINGS_MANAGE, Permission.LOYALTY_MANAGE]),
  insights.rebuildSnapshotsController
);

router.get('/alerts', requirePermission(Permission.ANALYTICS_VIEW), insights.listAlerts);
router.post('/alerts/scan', requirePermission([Permission.ANALYTICS_VIEW, Permission.LOYALTY_MANAGE]), insights.scanAlerts);
router.patch('/alerts/:id', requirePermission([Permission.ANALYTICS_VIEW, Permission.LOYALTY_MANAGE]), insights.updateAlertStatus);

router.get('/staff', requirePermission(Permission.LOYALTY_MANAGE), insights.staffActivity);

router.get('/ai/summary', requirePermission(Permission.ANALYTICS_VIEW), insights.getAiSummary);
router.post('/ai/summary/generate', requirePermission(Permission.ANALYTICS_VIEW), insights.generateAiSummary);
router.post(
  '/ai/acknowledge',
  requirePermission([Permission.SETTINGS_MANAGE, Permission.LOYALTY_MANAGE]),
  insights.acknowledgeAiConsentController
);
router.post(
  '/ai/copy-assistant',
  requirePermission([Permission.MARKETING_MANAGE, Permission.SETTINGS_MANAGE, Permission.ANALYTICS_VIEW]),
  insights.copyAssistant
);

export default router;
