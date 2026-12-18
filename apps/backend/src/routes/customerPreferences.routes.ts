import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { requireCustomerAuth } from '../controllers/customerLoyalty.controller';
import {
  getCustomerPreferences,
  updateCustomerPreferences,
} from '../controllers/customerPreferences.controller';
import { RedisRateLimitStore } from '../utils/redisCluster';

const router: Router = Router();
router.use(requireCustomerAuth);

const prefsLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 30,
  store: new RedisRateLimitStore('rl:cust_prefs'),
  keyGenerator: (req: any) => req.customerAuth?.customerId || req.ip || 'anon',
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'Too many preference requests. Please wait a minute.' },
});

router.get('/', prefsLimiter, getCustomerPreferences);
router.put('/', prefsLimiter, updateCustomerPreferences);

export default router;
