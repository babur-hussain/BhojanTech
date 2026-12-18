import { Router } from 'express';
import { Permission } from '@restaurant/types';
import { requireAuth, requirePermission } from '../middleware/auth.middleware';
import { auditAdminMutation } from '../utils/audit';
import {
  createStampProgram,
  deleteStampProgram,
  listStampPrograms,
  updateStampProgram,
} from '../controllers/reward.controller';

const router: Router = Router();
router.use(requireAuth);
router.use(auditAdminMutation({ targetType: 'STAMP_PROGRAM' }));

const manage = requirePermission([Permission.LOYALTY_MANAGE, Permission.SETTINGS_MANAGE]);

router.get('/', requirePermission([Permission.LOYALTY_MANAGE, Permission.SETTINGS_MANAGE, Permission.POS_ACCESS, Permission.CUSTOMER_VIEW]), listStampPrograms);
router.post('/', manage, createStampProgram);
router.put('/:id', manage, updateStampProgram);
router.delete('/:id', manage, deleteStampProgram);

export default router;
