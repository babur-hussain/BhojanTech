import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import {
  CustomerAuthRequest,
  requireCustomerAuth,
} from '../controllers/customerLoyalty.controller';
import {
  listCustomerCoupons,
  validateCustomerCoupon,
} from '../controllers/coupon.controller';
import { RedisRateLimitStore } from '../utils/redisCluster';

const router: Router = Router();
router.use(requireCustomerAuth);

const validateLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 30,
  store: new RedisRateLimitStore('rl:cust:coupon-validate'),
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) =>
    (req as CustomerAuthRequest).customerAuth?.customerId || req.ip || 'anon',
  message: { error: 'Too many coupon validation requests, please wait a moment' },
});

router.get('/', listCustomerCoupons);
router.post('/validate', validateLimiter, validateCustomerCoupon);

export default router;
