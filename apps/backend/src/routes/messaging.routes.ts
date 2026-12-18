import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { requireAuth, requirePermission } from '../middleware/auth.middleware';
import { Permission } from '@restaurant/types';
import { AuthRequest } from '../middleware/auth.middleware';
import {
  deleteSuppression,
  getConsentAndSuppressions,
  getEnrollments,
  getJourneyPreview,
  getJourneys,
  getMessageLogs,
  getMessagingOverview,
  getSettings,
  getTemplateExportForMeta,
  getTemplates,
  postMarkTemplateApproved,
  postMarkTemplateSubmitted,
  postPauseToggle,
  postSyncTemplates,
  postTestSend,
  putJourney,
  putSettings,
  putTemplate,
} from '../controllers/messaging.controller';
import { auditAdminMutation } from '../utils/audit';

const router: Router = Router();
router.use(requireAuth);
router.use(auditAdminMutation({ targetType: 'MESSAGING' }));

const requireMessagingPerm = requirePermission([
  Permission.MARKETING_MANAGE,
  Permission.SETTINGS_MANAGE,
]);

const testSendLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => (req as AuthRequest).user?.userId?.toString() || req.ip || 'anon',
  message: { error: 'Maximum 5 test sends per hour reached' },
});

router.get('/settings', requireMessagingPerm, getSettings);
router.put('/settings', requireMessagingPerm, putSettings);
router.post('/pause', requireMessagingPerm, postPauseToggle);

router.get('/templates', requireMessagingPerm, getTemplates);
router.put('/templates/:key', requireMessagingPerm, putTemplate);
router.get('/templates/:key/export-for-meta', requireMessagingPerm, getTemplateExportForMeta);
router.post('/templates/sync-status', requireMessagingPerm, postSyncTemplates);
router.post('/templates/:key/mark-submitted', requireMessagingPerm, postMarkTemplateSubmitted);
router.post('/templates/:key/mark-approved', requireMessagingPerm, postMarkTemplateApproved);

router.get('/journeys', requireMessagingPerm, getJourneys);
router.put('/journeys/:key', requireMessagingPerm, putJourney);
router.get('/journeys/:key/preview', requireMessagingPerm, getJourneyPreview);
router.post('/test-send', requireMessagingPerm, testSendLimiter, postTestSend);

router.get('/log', requireMessagingPerm, getMessageLogs);
router.get('/enrollments', requireMessagingPerm, getEnrollments);
router.get('/overview', requireMessagingPerm, getMessagingOverview);
router.get('/consents', requireMessagingPerm, getConsentAndSuppressions);
router.delete('/suppressions/:id', requireMessagingPerm, deleteSuppression);

export default router;
