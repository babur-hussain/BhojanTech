import express, { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { validate } from '../middleware/validate.middleware';
import { createOnlineOrderSchema } from '../validations/schemas';
import {
    createOnlineOrder,
    verifyPaymentWebhook,
    verifyStripeWebhook,
    getLiveTableOrder,
    requestBill,
    payOnlineOrder,
    getTableInfo,
    lookupCustomerForOnlineOrder,
    getOrderStatus,
    verifyTableQrSession,
} from '../controllers/onlineOrder.controller';

const router: Router = express.Router();

// Rate limit public order creation to prevent DoS
const orderCreationLimiter = rateLimit({
    windowMs: 1 * 60 * 1000, // 1 minute
    limit: 10, // 10 orders per IP per minute
    message: { error: 'Too many order requests. Please wait.' },
    standardHeaders: 'draft-7',
    legacyHeaders: false,
});

// Rate limit customer lookup / QR verify to prevent mass enumeration
const lookupLimiter = rateLimit({
    windowMs: 1 * 60 * 1000,
    limit: 30,
    message: { error: 'Too many lookup requests.' },
});

// QR table session verification (issues signed x-table-token)
router.post('/table-session/verify', lookupLimiter, verifyTableQrSession);

// Public / session-scoped customer endpoints
router.get('/:restaurantId/customer/:phone', lookupLimiter, lookupCustomerForOnlineOrder);
router.post('/create', orderCreationLimiter, validate(createOnlineOrderSchema), createOnlineOrder);
router.get('/table-info/:tableId', lookupLimiter, getTableInfo);
router.get('/table/:tableId', lookupLimiter, getLiveTableOrder);
router.get('/:orderId/status', lookupLimiter, getOrderStatus);

// Webhooks — authenticated via HMAC signature (no JWT)
router.post('/webhook', verifyPaymentWebhook);
router.post('/stripe-webhook', verifyStripeWebhook);

// Order actions — protected via x-table-token, x-order-token, or customer JWT
router.post('/:orderId/request-bill', orderCreationLimiter, requestBill);
router.post('/:orderId/pay', orderCreationLimiter, payOnlineOrder);

export default router;
