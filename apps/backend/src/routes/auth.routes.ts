import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import {
  login,
  logout,
  logoutAll,
  getSessions,
  revokeSession,
  getCsrfToken,
  inviteStaff,
  customerLogin,
  refreshAccessToken,
  releaseUnlinkedAccount,
  getPreferences,
  updatePreferences,
} from '../controllers/auth.controller';
import { requireAuth, requirePermission } from '../middleware/auth.middleware';
import { verifyCookieCsrf } from '../middleware/csrf.middleware';
import { validate } from '../middleware/validate.middleware';
import { loginSchema, inviteStaffSchema } from '../validations/schemas';
import { RedisRateLimitStore } from '../utils/redisCluster';
import { Permission } from '@restaurant/types';

const router: Router = Router();

const loginRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  store: new RedisRateLimitStore('rl:auth:login'),
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'Too many login requests. Please try again later.' },
});

router.get('/csrf', getCsrfToken);
router.post('/login', loginRateLimiter, validate(loginSchema), login);
router.post('/customer-login', loginRateLimiter, validate(loginSchema), customerLogin);
router.post('/refresh', verifyCookieCsrf, refreshAccessToken);
router.post('/logout', verifyCookieCsrf, requireAuth, logout);
router.post('/logout-all', verifyCookieCsrf, requireAuth, logoutAll);
router.post('/release-unlinked', requireAuth, releaseUnlinkedAccount);
router.get('/sessions', requireAuth, getSessions);
router.delete('/sessions/:sessionId', requireAuth, revokeSession);
router.post(
  '/invite-staff',
  loginRateLimiter,
  requireAuth,
  requirePermission(Permission.STAFF_MANAGE),
  validate(inviteStaffSchema),
  inviteStaff
);
router.get('/preferences', requireAuth, getPreferences);
router.put('/preferences', requireAuth, updatePreferences);

export default router;
