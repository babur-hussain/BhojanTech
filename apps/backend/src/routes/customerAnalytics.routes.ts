import { Router } from 'express';
import { Permission } from '@restaurant/types';
import { requireAuth, requirePermission } from '../middleware/auth.middleware';
import { getCustomerAnalytics } from '../controllers/customerAnalytics.controller';

const router: Router = Router();
router.use(requireAuth);

router.get(
  '/',
  requirePermission([Permission.CUSTOMER_ANALYTICS_VIEW, Permission.CUSTOMER_VIEW, Permission.ANALYTICS_VIEW]),
  getCustomerAnalytics
);

export default router;
