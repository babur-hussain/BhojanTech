import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { requireAuth } from '../middleware/auth.middleware';
import { RedisRateLimitStore } from '../utils/redisCluster';
import {
    submitFeedback,
    getFeedbackAlerts,
    resolveFeedback,
    getFeedbackStats,
} from '../controllers/feedback.controller';

const router: Router = Router();

const feedbackLimiter = rateLimit({
    windowMs: 60 * 1000,
    limit: 10,
    store: new RedisRateLimitStore('rl:feedback'),
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: { error: 'Too many feedback submissions. Please wait a moment.' },
});

// Public — customer submits via SMS link (no auth)
router.post('/:orderId', feedbackLimiter, submitFeedback);

// Protected — staff/management
router.get('/alerts', requireAuth, getFeedbackAlerts);
router.get('/stats', requireAuth, getFeedbackStats);
router.post('/:id/resolve', requireAuth, resolveFeedback);

export default router;
