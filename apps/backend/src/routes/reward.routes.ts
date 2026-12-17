import { Router } from 'express';
import { Permission } from '@restaurant/types';
import { requireAuth, requirePermission } from '../middleware/auth.middleware';
import {
  createReward,
  deleteReward,
  getRewardsOverview,
  listRewards,
  updateReward,
} from '../controllers/reward.controller';

const router: Router = Router();
router.use(requireAuth);

const manage = requirePermission([Permission.LOYALTY_MANAGE, Permission.SETTINGS_MANAGE]);

router.get('/overview', manage, getRewardsOverview);
router.get('/', requirePermission([Permission.LOYALTY_MANAGE, Permission.SETTINGS_MANAGE, Permission.POS_ACCESS, Permission.INVOICE_CREATE]), listRewards);
router.post('/', manage, createReward);
router.put('/:id', manage, updateReward);
router.delete('/:id', manage, deleteReward);

export default router;
