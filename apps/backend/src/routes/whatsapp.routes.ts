/**
 * WhatsApp Webhook Routes — receives delivery status callbacks from LoomiFlow.
 *
 * LoomiFlow sends POST requests to this endpoint when WhatsApp message
 * delivery status changes (delivered, read, failed).
 *
 * Security: HMAC-SHA256 signature verification using LOOMIFLOW_WEBHOOK_SECRET.
 */
import { Router, Request, Response } from 'express';
import type { Router as RouterType } from 'express';
import rateLimit from 'express-rate-limit';
import logger from '../utils/logger';
import { verifyHmacSignature, maskPhoneNumber } from '../utils/security';
import { RedisRateLimitStore } from '../utils/redisCluster';
import {
    handleInboundWhatsAppMessage,
    updateMessageLogFromWebhook,
} from '../services/messaging';

const router: RouterType = Router();

const REPLAY_WINDOW_MS = 5 * 60 * 1000;

const whatsappWebhookLimiter = rateLimit({
    windowMs: 60 * 1000,
    limit: 300,
    store: new RedisRateLimitStore('rl:wa_webhook'),
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: { error: 'Too many webhook requests' },
});

/**
 * POST /whatsapp/status-webhook
 * Receives delivery status updates from LoomiFlow.
 *
 * Headers: x-webhook-signature (HMAC-SHA256 of the body)
 * Body: { event, messageId, metaMessageId, to, status, correlationId, timestamp }
 */
router.post('/status-webhook', whatsappWebhookLimiter, async (req: Request, res: Response) => {
    try {
        // 1. Always read secret dynamically and enforce HMAC signature verification
        const webhookSecret = process.env.LOOMIFLOW_WEBHOOK_SECRET;
        if (!webhookSecret) {
            logger.error('[WhatsApp Webhook] LOOMIFLOW_WEBHOOK_SECRET is not configured');
            return res.status(500).json({ error: 'Webhook secret not configured' });
        }

        const signature = req.headers['x-webhook-signature'] as string | undefined;
        const rawPayload = (req as any).rawBody || JSON.stringify(req.body);
        if (!verifyHmacSignature(rawPayload, signature, webhookSecret, 'hex')) {
            logger.warn('[WhatsApp Webhook] Missing or invalid signature — rejecting');
            return res.status(401).json({ error: 'Invalid webhook signature' });
        }

        const headerTs = req.headers['x-webhook-timestamp'] as string | undefined;
        if (headerTs) {
            const parsedNum = Number(headerTs);
            const tsMs = Number.isFinite(parsedNum)
                ? parsedNum < 1e12 ? parsedNum * 1000 : parsedNum
                : Date.parse(headerTs);
            if (!Number.isFinite(tsMs) || Math.abs(Date.now() - tsMs) > REPLAY_WINDOW_MS) {
                return res.status(401).json({ error: 'Webhook timestamp outside allowed replay window' });
            }
        }

        // 2. Process inbound replies or delivery status updates
        const {
            event,
            messageId,
            metaMessageId,
            to,
            from,
            text,
            buttonPayload,
            restaurantId,
            status,
            correlationId,
            errorCode,
            errorMessage,
            timestamp,
        } = req.body;

        const maskedTarget = maskPhoneNumber(String(from || to || ''));
        logger.info(`[WhatsApp Webhook] ${event || 'status'}: ${status || 'inbound'} for ${maskedTarget} (correlationId: ${correlationId}, meta: ${metaMessageId || messageId})`);

        if (event === 'message.inbound' || (!status && from && (text || buttonPayload))) {
            await handleInboundWhatsAppMessage({
                from: String(from || ''),
                text: text ? String(text) : undefined,
                buttonPayload: buttonPayload ? String(buttonPayload) : undefined,
                restaurantId: restaurantId ? String(restaurantId) : undefined,
                messageId: messageId ? String(messageId) : undefined,
                timestamp,
            });
        } else {
            await updateMessageLogFromWebhook({
                event,
                messageId,
                metaMessageId,
                correlationId,
                status,
                errorCode,
                errorMessage,
                timestamp,
            });
        }

        // Respond immediately — LoomiFlow needs a 200 within 10s
        return res.status(200).json({ received: true });
    } catch (error: any) {
        logger.error(`[WhatsApp Webhook] Error: ${error.message}`);
        return res.status(500).json({ error: 'Webhook processing failed' });
    }
});

export default router;
