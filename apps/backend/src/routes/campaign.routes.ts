import { Router } from 'express';
import { requireAuth, requirePermission } from '../middleware/auth.middleware';
import { Permission } from '@restaurant/types';
import { auditAdminMutation } from '../utils/audit';
import {
  listCampaigns,
  createCampaign,
  previewCampaignAudience,
  sendCampaign,
  getCampaignStats,
} from '../controllers/campaign.controller';

const router: Router = Router();
router.use(requireAuth);
router.use(auditAdminMutation({ targetType: 'CAMPAIGN' }));

router.get(
  '/',
  requirePermission([Permission.MARKETING_MANAGE, Permission.SETTINGS_MANAGE, Permission.REPORTS_VIEW]),
  listCampaigns
);
router.post(
  '/',
  requirePermission([Permission.MARKETING_MANAGE, Permission.SETTINGS_MANAGE]),
  createCampaign
);
router.get(
  '/preview-audience',
  requirePermission([Permission.MARKETING_MANAGE, Permission.SETTINGS_MANAGE]),
  previewCampaignAudience
);
router.post(
  '/:id/send',
  requirePermission([Permission.MARKETING_MANAGE, Permission.SETTINGS_MANAGE]),
  sendCampaign
);
router.get(
  '/:id/stats',
  requirePermission([Permission.MARKETING_MANAGE, Permission.SETTINGS_MANAGE, Permission.REPORTS_VIEW]),
  getCampaignStats
);

export default router;
