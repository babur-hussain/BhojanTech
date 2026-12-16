import { Router } from 'express';
import { requireAuth, requirePermission } from '../middleware/auth.middleware';
import { Permission } from '@restaurant/types';
import {
    getLoyaltySettings,
    updateLoyaltySettings,
    getCustomerTransactions,
    redeemCustomerPoints,
    getPointsLiability,
    reverseOrderLoyalty,
} from '../controllers/loyalty.controller';

const router: Router = Router();
router.use(requireAuth);

router.get('/settings', requirePermission([Permission.SETTINGS_MANAGE, Permission.INVOICE_CREATE, Permission.CUSTOMER_VIEW]), getLoyaltySettings);
router.put('/settings', requirePermission(Permission.SETTINGS_MANAGE), updateLoyaltySettings);
router.get('/liability', requirePermission([Permission.REPORTS_VIEW, Permission.CUSTOMER_VIEW]), getPointsLiability);
router.get('/:customerId/transactions', requirePermission(Permission.CUSTOMER_VIEW), getCustomerTransactions);
router.post('/:customerId/redeem', requirePermission([Permission.INVOICE_CREATE, Permission.POS_ACCESS, Permission.SETTINGS_MANAGE]), redeemCustomerPoints);
router.post('/reverse/:orderId', requirePermission(Permission.SETTINGS_MANAGE), reverseOrderLoyalty);

export default router;
