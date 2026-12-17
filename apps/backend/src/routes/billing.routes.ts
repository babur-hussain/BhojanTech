import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { AuthRequest, requireAuth, requirePermission } from '../middleware/auth.middleware';
import { validate } from '../middleware/validate.middleware';
import { createRazorpayOrderSchema, finalizeBillSchema } from '../validations/schemas';
import { Permission } from '@restaurant/types';
import * as billingCtrl from '../controllers/billing.controller';
import { getEligiblePosCoupons, validatePosCoupon } from '../controllers/coupon.controller';
import { posClaimReward, validatePosVoucher } from '../controllers/reward.controller';
import { RedisRateLimitStore } from '../utils/redisCluster';

const router: Router = Router();

const staffCouponValidateLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 120,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => (req as AuthRequest).user?.userId || req.ip || 'anon',
  message: { error: 'Too many coupon validation requests, please slow down' },
});

const staffVoucherValidateLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 120,
  standardHeaders: true,
  legacyHeaders: false,
  store: new RedisRateLimitStore('rl:pos:voucher-validate'),
  keyGenerator: (req) => (req as AuthRequest).user?.userId || req.ip || 'anon',
  message: { error: 'Too many voucher validation requests, please slow down' },
});

// Webhook is unauthenticated (Razorpay signs with HMAC, production should verify)
router.post('/razorpay/webhook', billingCtrl.razorpayWebhook);

router.use(requireAuth);

router.post('/coupon/validate', staffCouponValidateLimiter, requirePermission([Permission.INVOICE_CREATE, Permission.POS_ACCESS]), validatePosCoupon);
router.post('/voucher/validate', staffVoucherValidateLimiter, requirePermission([Permission.INVOICE_CREATE, Permission.POS_ACCESS]), validatePosVoucher);
router.post('/rewards/:rewardId/claim', requirePermission([Permission.INVOICE_CREATE, Permission.POS_ACCESS]), posClaimReward);
router.get('/coupons/eligible', requirePermission([Permission.INVOICE_CREATE, Permission.POS_ACCESS]), getEligiblePosCoupons);
router.get('/preview/:orderId', requirePermission(Permission.INVOICE_VIEW), billingCtrl.previewBill);
router.get('/invoice/:id', requirePermission(Permission.INVOICE_VIEW), billingCtrl.getInvoice);
router.put('/invoice/:id', requirePermission(Permission.INVOICE_EDIT), billingCtrl.updateInvoice);
router.get('/customer/:phone', requirePermission([Permission.INVOICE_CREATE, Permission.INVOICE_VIEW, Permission.POS_ACCESS]), billingCtrl.billingCustomerLookup);
router.post('/razorpay/order', validate(createRazorpayOrderSchema), requirePermission(Permission.INVOICE_CREATE), billingCtrl.createRazorpayOrder);
router.post('/generate/:orderId', requirePermission(Permission.INVOICE_CREATE), billingCtrl.generateBill);
router.post('/pay', validate(finalizeBillSchema), requirePermission(Permission.INVOICE_CREATE), billingCtrl.processPayment);
router.post('/direct', requirePermission(Permission.INVOICE_CREATE), billingCtrl.createDirectBill);
router.post('/whatsapp/:orderId', requirePermission(Permission.INVOICE_VIEW), billingCtrl.resendWhatsApp);
router.get('/eod', requirePermission(Permission.EOD_REPORT_VIEW), billingCtrl.eodSummary);

export default router;
