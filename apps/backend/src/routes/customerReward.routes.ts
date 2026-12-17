import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { CustomerAuthRequest, requireCustomerAuth } from '../controllers/customerLoyalty.controller';
import {
  claimCustomerReward,
  listCustomerRewards,
  listCustomerStamps,
  listCustomerVouchers,
} from '../controllers/reward.controller';
import { RedisRateLimitStore } from '../utils/redisCluster';

const router: Router = Router();
router.use(requireCustomerAuth);

const claimLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 10,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  store: new RedisRateLimitStore('rl:cust:reward-claim'),
  keyGenerator: (req) =>
    (req as CustomerAuthRequest).customerAuth?.customerId || req.ip || 'anon',
  message: { error: 'Too many reward claim requests. Please wait a minute.' },
});

router.get('/rewards', listCustomerRewards);
router.post('/rewards/:id/claim', claimLimiter, claimCustomerReward);
router.get('/vouchers', listCustomerVouchers);
router.get('/stamps', listCustomerStamps);

export default router;
