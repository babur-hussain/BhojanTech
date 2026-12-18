import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import {
    CustomerAuthRequest,
    getCustomerLoyaltyHistory,
    getCustomerLoyaltySummary,
    quoteCustomerLoyalty,
    requireCustomerAuth,
} from '../controllers/customerLoyalty.controller';
import { RedisRateLimitStore } from '../utils/redisCluster';

const router: Router = Router();
router.use(requireCustomerAuth);

const quoteLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 30,
    store: new RedisRateLimitStore('rl:cust:loyalty-quote'),
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: (req) =>
        (req as CustomerAuthRequest).customerAuth?.customerId || req.ip || 'anon',
    message: { error: 'Too many loyalty quote requests, please wait a moment' },
});

router.get('/summary', getCustomerLoyaltySummary);
router.get('/history', getCustomerLoyaltyHistory);
router.post('/quote', quoteLimiter, quoteCustomerLoyalty);

export default router;
