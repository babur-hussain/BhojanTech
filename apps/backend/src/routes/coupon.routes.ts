import { Router } from 'express';
import { Permission } from '@restaurant/types';
import { requireAuth, requirePermission } from '../middleware/auth.middleware';
import { auditAdminMutation } from '../utils/audit';
import {
  createCoupon,
  deleteCoupon,
  generateCouponCodesHandler,
  getCouponOverview,
  listCouponCodesHandler,
  listCouponRedemptionsHandler,
  listCoupons,
  simulateCouponHandler,
  toggleCouponActive,
  updateCoupon,
} from '../controllers/coupon.controller';

const router: Router = Router();
router.use(requireAuth);
router.use(requirePermission([Permission.COUPON_MANAGE, Permission.SETTINGS_MANAGE]));
router.use(auditAdminMutation({ targetType: 'COUPON', skipPaths: /^\/simulate/ }));

router.get('/', listCoupons);
router.get('/overview', getCouponOverview);
router.post('/simulate', simulateCouponHandler);
router.post('/', createCoupon);
router.put('/:id', updateCoupon);
router.patch('/:id/toggle', toggleCouponActive);
router.delete('/:id', deleteCoupon);
router.post('/:id/generate-codes', generateCouponCodesHandler);
router.get('/:id/codes', listCouponCodesHandler);
router.get('/:id/redemptions', listCouponRedemptionsHandler);

export default router;
