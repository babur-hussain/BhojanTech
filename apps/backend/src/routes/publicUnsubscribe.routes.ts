import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import {
  getPublicUnsubscribeInfo,
  postPublicUnsubscribe,
} from '../controllers/publicUnsubscribe.controller';

const router: Router = Router();

const publicUnsubLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many requests, please wait a moment' },
});

router.get('/unsubscribe', publicUnsubLimiter, getPublicUnsubscribeInfo);
router.post('/unsubscribe', publicUnsubLimiter, postPublicUnsubscribe);

export default router;
