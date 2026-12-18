import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import {
  getPublicUnsubscribeInfo,
  postPublicUnsubscribe,
} from '../controllers/publicUnsubscribe.controller';
import { RedisRateLimitStore } from '../utils/redisCluster';

const router: Router = Router();

const publicUnsubLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 20,
  store: new RedisRateLimitStore('rl:public:unsub'),
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many requests, please wait a moment' },
});

router.get('/unsubscribe', publicUnsubLimiter, getPublicUnsubscribeInfo);
router.post('/unsubscribe', publicUnsubLimiter, postPublicUnsubscribe);

export default router;
