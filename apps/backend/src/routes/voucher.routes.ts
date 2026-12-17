import { Router } from 'express';
import { Permission } from '@restaurant/types';
import { requireAuth, requirePermission } from '../middleware/auth.middleware';
import { adminVoidVoucher, listAdminVouchers } from '../controllers/reward.controller';

const router: Router = Router();
router.use(requireAuth);

const manage = requirePermission([Permission.LOYALTY_MANAGE, Permission.SETTINGS_MANAGE]);

router.get('/', requirePermission([Permission.LOYALTY_MANAGE, Permission.SETTINGS_MANAGE, Permission.CUSTOMER_VIEW]), listAdminVouchers);
router.post('/:id/void', manage, adminVoidVoucher);

export default router;
