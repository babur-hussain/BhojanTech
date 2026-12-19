import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { requireAuth, requirePermission } from '../middleware/auth.middleware';
import { Permission } from '@restaurant/types';
import {
    lookupCustomerByPhone,
    listCustomers,
    getCustomerDetail,
    updateCustomer,
    getSegmentSummary,
    getBirthdayList,
    customerAnalytics,
    getCustomerConsentLedger,
    updateCustomerConsent,
    exportCustomerDataHandler,
    anonymizeCustomerHandler,
} from '../controllers/customer.controller';
import { adminIssueManualVoucher } from '../controllers/reward.controller';
import { auditAdminMutation } from '../utils/audit';

const router: Router = Router();
router.use(requireAuth);

const dsrRateLimiter = rateLimit({
    windowMs: 60 * 1000,
    limit: 15,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: { error: 'Too many data subject requests. Please wait a minute.' },
});

const memberReadPerms = [
    Permission.CUSTOMER_VIEW,
    Permission.LOYALTY_MANAGE,
    Permission.WALLET_MANAGE,
    Permission.ANALYTICS_VIEW,
    Permission.SETTINGS_MANAGE,
];

router.get('/lookup/:phone', requirePermission([Permission.CUSTOMER_VIEW, Permission.INVOICE_CREATE, Permission.POS_ACCESS]), lookupCustomerByPhone);
router.get('/analytics', requirePermission([Permission.CUSTOMER_ANALYTICS_VIEW, Permission.CUSTOMER_VIEW]), customerAnalytics);
router.get('/segments/summary', requirePermission(memberReadPerms), getSegmentSummary);
router.get('/birthdays/this-month', requirePermission(Permission.CUSTOMER_VIEW), getBirthdayList);
router.get('/', requirePermission(memberReadPerms), listCustomers);
router.get('/:id', requirePermission(memberReadPerms), getCustomerDetail);
router.put('/:id', requirePermission(Permission.CUSTOMER_VIEW), updateCustomer);
router.get('/:id/consent', requirePermission([...memberReadPerms, Permission.MARKETING_MANAGE]), getCustomerConsentLedger);
router.post('/:id/consent', requirePermission([Permission.MARKETING_MANAGE, Permission.SETTINGS_MANAGE, Permission.INVOICE_CREATE, Permission.POS_ACCESS]), updateCustomerConsent);
router.get('/:id/data-export', requirePermission([Permission.LOYALTY_MANAGE]), dsrRateLimiter, exportCustomerDataHandler);
router.post('/:id/anonymize', requirePermission([Permission.LOYALTY_MANAGE]), dsrRateLimiter, anonymizeCustomerHandler);
router.post('/:customerId/vouchers/issue', requirePermission([Permission.LOYALTY_MANAGE, Permission.SETTINGS_MANAGE]), auditAdminMutation({ targetType: 'VOUCHER_ISSUE' }), adminIssueManualVoucher);

export default router;
