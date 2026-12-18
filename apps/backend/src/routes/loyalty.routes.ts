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
    listLoyaltyRules,
    createLoyaltyRule,
    updateLoyaltyRule,
    deleteLoyaltyRule,
    simulateLoyalty,
    getExpiringLoyaltyPoints,
    adjustCustomerPoints,
    getLoyaltyOverview,
    listLoyaltyIncidents,
    resolveLoyaltyIncident,
    requestPointsRedeemOtp,
    verifyPointsRedeemOtp,
} from '../controllers/loyalty.controller';

const router: Router = Router();
router.use(requireAuth);

router.get('/settings', requirePermission([Permission.SETTINGS_MANAGE, Permission.INVOICE_CREATE, Permission.CUSTOMER_VIEW]), getLoyaltySettings);
router.put('/settings', requirePermission(Permission.SETTINGS_MANAGE), updateLoyaltySettings);
router.get('/liability', requirePermission([Permission.REPORTS_VIEW, Permission.CUSTOMER_VIEW]), getPointsLiability);
router.get('/:customerId/transactions', requirePermission(Permission.CUSTOMER_VIEW), getCustomerTransactions);
router.post('/:customerId/redeem', requirePermission([Permission.INVOICE_CREATE, Permission.POS_ACCESS, Permission.SETTINGS_MANAGE]), redeemCustomerPoints);
router.post('/otp/request', requirePermission([Permission.INVOICE_CREATE, Permission.POS_ACCESS, Permission.SETTINGS_MANAGE]), requestPointsRedeemOtp);
router.post('/otp/verify', requirePermission([Permission.INVOICE_CREATE, Permission.POS_ACCESS, Permission.SETTINGS_MANAGE]), verifyPointsRedeemOtp);
router.post('/:customerId/adjust', requirePermission([Permission.LOYALTY_MANAGE, Permission.SETTINGS_MANAGE]), adjustCustomerPoints);
router.post('/reverse/:orderId', requirePermission(Permission.SETTINGS_MANAGE), reverseOrderLoyalty);

router.get('/overview', requirePermission([Permission.LOYALTY_MANAGE, Permission.SETTINGS_MANAGE]), getLoyaltyOverview);
router.get('/incidents', requirePermission([Permission.LOYALTY_MANAGE, Permission.SETTINGS_MANAGE]), listLoyaltyIncidents);
router.post('/incidents/:id/resolve', requirePermission([Permission.LOYALTY_MANAGE, Permission.SETTINGS_MANAGE]), resolveLoyaltyIncident);
router.get('/rules', requirePermission([Permission.LOYALTY_MANAGE, Permission.SETTINGS_MANAGE]), listLoyaltyRules);
router.post('/rules', requirePermission([Permission.LOYALTY_MANAGE, Permission.SETTINGS_MANAGE]), createLoyaltyRule);
router.put('/rules/:id', requirePermission([Permission.LOYALTY_MANAGE, Permission.SETTINGS_MANAGE]), updateLoyaltyRule);
router.delete('/rules/:id', requirePermission([Permission.LOYALTY_MANAGE, Permission.SETTINGS_MANAGE]), deleteLoyaltyRule);
router.post('/simulate', requirePermission([Permission.LOYALTY_MANAGE, Permission.SETTINGS_MANAGE]), simulateLoyalty);
router.get('/expiring', requirePermission([Permission.LOYALTY_MANAGE, Permission.SETTINGS_MANAGE, Permission.CUSTOMER_VIEW]), getExpiringLoyaltyPoints);

export default router;
