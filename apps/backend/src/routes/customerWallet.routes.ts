import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { CustomerAuthRequest, requireCustomerAuth } from '../controllers/customerLoyalty.controller';
import {
  customerPurchaseGiftCard,
  customerRedeemGiftCard,
  customerRevealGiftCard,
  customerStartWalletTopup,
  getCustomerWalletHistory,
  getCustomerWalletPlans,
  getCustomerWalletSummary,
} from '../controllers/wallet.controller';
import { RedisRateLimitStore } from '../utils/redisCluster';

const router: Router = Router();
router.use(requireCustomerAuth);

const customerReadLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 60,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  store: new RedisRateLimitStore('rl:cust:wallet-read'),
  keyGenerator: (req) =>
    (req as CustomerAuthRequest).customerAuth?.customerId || req.ip || 'anon',
  message: { error: 'Too many wallet requests. Please wait a minute.' },
});

const topupCreateLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 10,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  store: new RedisRateLimitStore('rl:cust:wallet-topup'),
  keyGenerator: (req) =>
    (req as CustomerAuthRequest).customerAuth?.customerId || req.ip || 'anon',
  message: { error: 'Too many wallet top-up attempts. Please try again later.' },
});

const giftCardRedeemLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 10,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  store: new RedisRateLimitStore('rl:cust:gc-redeem'),
  keyGenerator: (req) =>
    `${(req as CustomerAuthRequest).customerAuth?.customerId || 'anon'}:${req.ip || ''}`,
  message: { error: 'Too many gift card redemption attempts. Please wait before retrying.' },
});

const giftCardRevealLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 15,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  store: new RedisRateLimitStore('rl:cust:gc-reveal'),
  keyGenerator: (req) =>
    `${(req as CustomerAuthRequest).customerAuth?.customerId || 'anon'}:${req.ip || ''}`,
  message: { error: 'Too many gift card reveal attempts. Please wait a minute.' },
});

router.get('/wallet', customerReadLimiter, getCustomerWalletSummary);
router.get('/wallet/history', customerReadLimiter, getCustomerWalletHistory);
router.get('/wallet/plans', customerReadLimiter, getCustomerWalletPlans);
router.post('/wallet/topup', topupCreateLimiter, customerStartWalletTopup);

router.post('/giftcards/purchase', topupCreateLimiter, customerPurchaseGiftCard);
router.get('/giftcards/:id/reveal', giftCardRevealLimiter, customerRevealGiftCard);
router.post('/giftcards/redeem', giftCardRedeemLimiter, customerRedeemGiftCard);

export default router;
