import { Router } from 'express';
import { Permission } from '@restaurant/types';
import { requireAuth, requirePermission } from '../middleware/auth.middleware';
import { auditAdminMutation } from '../utils/audit';
import {
  createMilestone,
  deleteMilestone,
  listMilestones,
  triggerMilestoneBackfill,
  updateMilestone,
} from '../controllers/reward.controller';

const router: Router = Router();
router.use(requireAuth);
router.use(auditAdminMutation({ targetType: 'MILESTONE' }));

const manage = requirePermission([Permission.LOYALTY_MANAGE, Permission.SETTINGS_MANAGE]);

router.get('/', manage, listMilestones);
router.post('/', manage, createMilestone);
router.put('/:id', manage, updateMilestone);
router.delete('/:id', manage, deleteMilestone);
router.post('/:id/backfill', manage, triggerMilestoneBackfill);

export default router;
