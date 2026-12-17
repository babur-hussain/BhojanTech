import { Router } from 'express';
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
} from '../controllers/customer.controller';
import { adminIssueManualVoucher } from '../controllers/reward.controller';

const router: Router = Router();
router.use(requireAuth);

router.get('/lookup/:phone', requirePermission([Permission.CUSTOMER_VIEW, Permission.INVOICE_CREATE, Permission.POS_ACCESS]), lookupCustomerByPhone);
router.get('/analytics', requirePermission([Permission.CUSTOMER_ANALYTICS_VIEW, Permission.CUSTOMER_VIEW]), customerAnalytics);
router.get('/segments/summary', requirePermission(Permission.CUSTOMER_VIEW), getSegmentSummary);
router.get('/birthdays/this-month', requirePermission(Permission.CUSTOMER_VIEW), getBirthdayList);
router.get('/', requirePermission(Permission.CUSTOMER_VIEW), listCustomers);
router.get('/:id', requirePermission(Permission.CUSTOMER_VIEW), getCustomerDetail);
router.put('/:id', requirePermission(Permission.CUSTOMER_VIEW), updateCustomer);
router.get('/:id/consent', requirePermission([Permission.CUSTOMER_VIEW, Permission.MARKETING_MANAGE, Permission.SETTINGS_MANAGE]), getCustomerConsentLedger);
router.post('/:id/consent', requirePermission([Permission.MARKETING_MANAGE, Permission.SETTINGS_MANAGE, Permission.INVOICE_CREATE, Permission.POS_ACCESS]), updateCustomerConsent);
router.post('/:customerId/vouchers/issue', requirePermission([Permission.LOYALTY_MANAGE, Permission.SETTINGS_MANAGE]), adminIssueManualVoucher);

export default router;
