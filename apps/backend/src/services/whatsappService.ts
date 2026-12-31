/**
 * WhatsApp Service — sends messages via LoomiFlow's secured external API.
 *
 * LoomiFlow is a production WhatsApp CRM built on Meta Cloud API.
 * RestaurantSystem calls LoomiFlow's API to send WhatsApp messages
 * (order confirmations, feedback, campaigns, documents).
 *
 * Security:
 *   - HMAC-SHA256 request signing (x-signature header)
 *   - Timestamp replay protection (x-timestamp header)
 *   - API key authentication (x-api-key header)
 *
 * Resilience:
 *   - Exponential backoff retry (3 attempts)
 *   - Circuit breaker pattern (opens after 5 consecutive failures)
 *
 * Required env vars:
 *   LOOMIFLOW_API_URL    — e.g. https://api.loomiflow.com/api/v1/external
 *   LOOMIFLOW_API_KEY    — the factory's public apiKey from LoomiFlow
 *   LOOMIFLOW_API_SECRET — the factory's apiSecret for HMAC signing
 */

import crypto from 'crypto';
import { formatISTDateIN } from '../utils/istDate';
import logger from '../utils/logger';
import { Integration } from '../models/Integration';
import { redis } from '../config/redis';

export const DEFAULT_LOOMIFLOW_API_URL = 'https://whatsappapi.lfvs.in/api/v1/external';
const LOOMIFLOW_URL = process.env.LOOMIFLOW_API_URL || DEFAULT_LOOMIFLOW_API_URL;
const LOOMIFLOW_API_KEY = process.env.LOOMIFLOW_API_KEY;
const LOOMIFLOW_API_SECRET = process.env.LOOMIFLOW_API_SECRET;

// ─── Distributed Circuit Breaker State (Redis-backed + local fallback) ────────

interface CircuitBreakerState {
    consecutiveFailures: number;
    lastFailureTime: number;
    isOpen: boolean;
}

const CIRCUIT_BREAKER_THRESHOLD = 5; // Open circuit after 5 consecutive failures
const CIRCUIT_BREAKER_RESET_MS = 60_000; // Try again after 60 seconds
const CB_FAILURES_KEY = 'loomiflow:cb:failures';
const CB_OPEN_UNTIL_KEY = 'loomiflow:cb:open_until';
const CB_LAST_FAILURE_KEY = 'loomiflow:cb:last_failure_at';

const circuitBreaker: CircuitBreakerState = {
    consecutiveFailures: 0,
    lastFailureTime: 0,
    isOpen: false,
};

async function isCircuitOpen(): Promise<boolean> {
    if (redis.status === 'ready') {
        try {
            const [openUntilRaw, failuresRaw, lastFailRaw] = await redis.mget(
                CB_OPEN_UNTIL_KEY,
                CB_FAILURES_KEY,
                CB_LAST_FAILURE_KEY
            );
            const openUntil = Number(openUntilRaw || 0);
            const failures = Number(failuresRaw || 0);
            const lastFail = Number(lastFailRaw || 0);
            circuitBreaker.consecutiveFailures = Number.isFinite(failures) ? failures : 0;
            circuitBreaker.lastFailureTime = Number.isFinite(lastFail) ? lastFail : 0;

            if (openUntil > Date.now()) {
                circuitBreaker.isOpen = true;
                return true;
            }
            if (circuitBreaker.isOpen && openUntil > 0 && openUntil <= Date.now()) {
                circuitBreaker.isOpen = false;
                logger.info('[WhatsApp] Circuit breaker half-open — retrying LoomiFlow');
                return false;
            }
            circuitBreaker.isOpen = false;
            return false;
        } catch {
            // Fall back to in-memory mirror if Redis call fails
        }
    }

    if (!circuitBreaker.isOpen) return false;
    if (Date.now() - circuitBreaker.lastFailureTime > CIRCUIT_BREAKER_RESET_MS) {
        circuitBreaker.isOpen = false;
        logger.info('[WhatsApp] Circuit breaker half-open — retrying LoomiFlow');
        return false;
    }
    return true;
}

export function resetLoomiFlowCircuitBreaker(): void {
    circuitBreaker.consecutiveFailures = 0;
    circuitBreaker.lastFailureTime = 0;
    circuitBreaker.isOpen = false;
    if (redis.status === 'ready') {
        redis.del(CB_FAILURES_KEY, CB_OPEN_UNTIL_KEY, CB_LAST_FAILURE_KEY).catch(() => {});
    }
}

export function getLoomiFlowCircuitState() {
    const halfOpenReady =
        circuitBreaker.isOpen &&
        Date.now() - circuitBreaker.lastFailureTime > CIRCUIT_BREAKER_RESET_MS;
    return {
        configured: isConfigured(),
        isOpen: halfOpenReady ? false : circuitBreaker.isOpen,
        consecutiveFailures: circuitBreaker.consecutiveFailures,
        lastFailureAt: circuitBreaker.lastFailureTime ? new Date(circuitBreaker.lastFailureTime).toISOString() : null,
    };
}

function recordSuccess(): void {
    resetLoomiFlowCircuitBreaker();
}

async function recordFailure(): Promise<void> {
    const now = Date.now();
    circuitBreaker.consecutiveFailures++;
    circuitBreaker.lastFailureTime = now;

    if (redis.status === 'ready') {
        try {
            const failures = await redis.incr(CB_FAILURES_KEY);
            await redis.set(CB_LAST_FAILURE_KEY, String(now), 'PX', CIRCUIT_BREAKER_RESET_MS * 2);
            await redis.pexpire(CB_FAILURES_KEY, CIRCUIT_BREAKER_RESET_MS * 2);
            circuitBreaker.consecutiveFailures = failures;

            if (failures >= CIRCUIT_BREAKER_THRESHOLD) {
                const openUntil = now + CIRCUIT_BREAKER_RESET_MS;
                await redis.set(CB_OPEN_UNTIL_KEY, String(openUntil), 'PX', CIRCUIT_BREAKER_RESET_MS);
                circuitBreaker.isOpen = true;
                logger.warn(`[WhatsApp] Shared circuit breaker OPEN after ${failures} consecutive failures. Will retry in ${CIRCUIT_BREAKER_RESET_MS / 1000}s.`);
            }
            return;
        } catch {
            // Fall back to local counter
        }
    }

    if (circuitBreaker.consecutiveFailures >= CIRCUIT_BREAKER_THRESHOLD) {
        circuitBreaker.isOpen = true;
        logger.warn(`[WhatsApp] Circuit breaker OPEN after ${CIRCUIT_BREAKER_THRESHOLD} consecutive failures. Will retry in ${CIRCUIT_BREAKER_RESET_MS / 1000}s.`);
    }
}

// ─── Configuration Check ──────────────────────────────────────────────────────

const getLoomiFlowUrl = (): string =>
    (process.env.LOOMIFLOW_API_URL || LOOMIFLOW_URL).replace(/\/$/, '');
const getLoomiFlowKey = (): string | undefined => process.env.LOOMIFLOW_API_KEY || LOOMIFLOW_API_KEY;
const getLoomiFlowSecret = (): string | undefined => process.env.LOOMIFLOW_API_SECRET || LOOMIFLOW_API_SECRET;

const isConfigured = (): boolean => {
    return !!(getLoomiFlowUrl() && getLoomiFlowKey() && getLoomiFlowSecret());
};

// ─── HMAC Signing ─────────────────────────────────────────────────────────────

function signRequest(
    method: string,
    path: string,
    body: string,
    timestamp: string
): string {
    const stringToSign = `${timestamp}${method}${path}${body}`;
    return crypto
        .createHmac('sha256', LOOMIFLOW_API_SECRET!)
        .update(stringToSign)
        .digest('hex');
}

// ─── Retry with Exponential Backoff ───────────────────────────────────────────

async function sleep(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms));
}

interface LoomiFlowResponse {
    success: boolean;
    messageId?: string | null;
    logId?: string;
    error?: string;
    fallback?: boolean;
}

async function callLoomiFlow(
    endpoint: string,
    payload: Record<string, unknown> | null,
    maxRetries = 3,
    customApiKey?: string,
    customApiSecret?: string
): Promise<LoomiFlowResponse> {
    const activeUrl = getLoomiFlowUrl();
    const activeApiKey = customApiKey || getLoomiFlowKey();
    const activeApiSecret = customApiSecret || getLoomiFlowSecret();

    if (!activeUrl || !activeApiKey || !activeApiSecret) {
        const rawTo = String((payload as any)?.to || '');
        const maskedTo = rawTo.length > 4 ? `***${rawTo.slice(-4)}` : '***';
        logger.info(`[WhatsApp] LoomiFlow not configured — dry-run skipped`, {
            to: maskedTo,
            endpoint,
            correlationId: (payload as any)?.correlationId,
        });
        return { success: false, messageId: null, fallback: true };
    }

    if (await isCircuitOpen()) {
        logger.warn('[WhatsApp] Circuit breaker is OPEN — skipping LoomiFlow call');
        return { success: false, error: 'Service temporarily unavailable (circuit open)', fallback: true };
    }

    const url = `${activeUrl}${endpoint}`;
    const method = payload ? 'POST' : 'GET';
    const bodyStr = payload ? JSON.stringify(payload) : '';

    for (let attempt = 1; attempt <= maxRetries; attempt++) {
        try {
            const timestamp = new Date().toISOString();
            const path = `/api/v1/external${endpoint}`;
            const stringToSign = `${timestamp}${method}${path}${bodyStr}`;
            const signature = crypto
                .createHmac('sha256', activeApiSecret!)
                .update(stringToSign)
                .digest('hex');

            const headers: Record<string, string> = {
                'x-api-key': activeApiKey!,
                'x-timestamp': timestamp,
                'x-signature': signature,
            };
            if (payload) headers['Content-Type'] = 'application/json';

            const response = await fetch(url, {
                method,
                headers,
                body: payload ? bodyStr : undefined,
                signal: AbortSignal.timeout(15000), // 15s timeout per attempt
            });

            if (!response.ok) {
                const errorBody = await response.text().catch(() => 'Unable to read error body');

                // Don't retry on client errors (4xx) — these won't fix themselves.
                // Do not trip the global circuit breaker on 4xx (e.g. expired tenant keys).
                if (response.status >= 400 && response.status < 500) {
                    logger.error(`[WhatsApp] LoomiFlow client error ${response.status}: ${errorBody}`);
                    return { success: false, error: `LoomiFlow API error: ${response.status}` };
                }

                // Server error (5xx) — worth retrying
                throw new Error(`LoomiFlow ${response.status}: ${errorBody}`);
            }

            const data = await response.json();
            recordSuccess();
            return data;
        } catch (error: any) {
            const isLastAttempt = attempt === maxRetries;

            if (isLastAttempt) {
                logger.error(`[WhatsApp] All ${maxRetries} attempts failed for ${endpoint}: ${error.message}`);
                await recordFailure();
                return { success: false, error: error.message };
            }

            // Exponential backoff: 1s, 2s, 4s...
            const delay = Math.pow(2, attempt - 1) * 1000;
            logger.warn(`[WhatsApp] Attempt ${attempt}/${maxRetries} failed for ${endpoint}. Retrying in ${delay}ms...`);
            await sleep(delay);
        }
    }

    // Should not reach here, but just in case
    return { success: false, error: 'Unknown error during retry loop' };
}

// ─── Public API ───────────────────────────────────────────────────────────────

/**
 * Ensures phone number has a country code (defaults to 91 for India if 10 digits)
 */
const formatPhoneNumber = (phone: string): string => {
    const digits = phone.replace(/\D/g, '');
    if (digits.length === 10) return `91${digits}`;
    return digits;
};

/**
 * Send a plain text WhatsApp message via LoomiFlow.
 */
export const sendWhatsAppNotification = async (
    phoneNumber: string,
    message: string,
    correlationId?: string
): Promise<LoomiFlowResponse> => {
    if (!phoneNumber) return { success: false, error: 'No phone number provided' };

    return callLoomiFlow('/send-message', {
        to: formatPhoneNumber(phoneNumber),
        message,
        correlationId: correlationId || crypto.randomUUID(),
    });
};

export const fetchLoomiFlowTemplates = async (apiKey: string, apiSecret: string): Promise<any> => {
    const res = await callLoomiFlow('/templates', null, 3, apiKey, apiSecret);
    return res;
};

/**
 * Send a template WhatsApp message via LoomiFlow.
 * Templates are required for business-initiated conversations (outside the 24h window).
 */
export const sendWhatsAppTemplate = async (
    phoneNumber: string,
    templateName: string,
    languageCode: string = 'en',
    components?: any[],
    correlationId?: string,
    customApiKey?: string,
    customApiSecret?: string
): Promise<LoomiFlowResponse> => {
    if (!phoneNumber) return { success: false, error: 'No phone number provided' };

    return callLoomiFlow('/send-template', {
        to: formatPhoneNumber(phoneNumber),
        templateName,
        languageCode,
        components,
        correlationId: correlationId || crypto.randomUUID(),
    }, 3, customApiKey, customApiSecret);
};

/**
 * Send a document WhatsApp message via LoomiFlow.
 */
export const sendWhatsAppDocument = async (
    phoneNumber: string,
    documentUrl: string,
    caption: string = '',
    correlationId?: string,
    customApiKey?: string,
    customApiSecret?: string
): Promise<LoomiFlowResponse> => {
    if (!phoneNumber) return { success: false, error: 'No phone number provided' };

    return callLoomiFlow('/send-document', {
        to: formatPhoneNumber(phoneNumber),
        documentUrl,
        caption,
        correlationId: correlationId || crypto.randomUUID(),
    }, 3, customApiKey, customApiSecret);
};

// ─── Convenience wrappers for specific restaurant events ──────────────────────

export const sendOrderConfirmationWA = async (phone: string, orderId: string, estimatedTime: number) => {
    const msg = `🍽️ Thank you for your order! Your Order ID is #${orderId.slice(-6).toUpperCase()}. Estimated preparation time: ${estimatedTime} mins. We'll notify you when it's ready!`;
    return sendWhatsAppNotification(phone, msg, `order-confirm-${orderId}`);
};

export const sendOrderReadyWA = async (phone: string, orderId: string) => {
    const msg = `🎉 Your order #${orderId.slice(-6).toUpperCase()} is ready! Please collect it from the counter.`;
    return sendWhatsAppNotification(phone, msg, `order-ready-${orderId}`);
};

export const sendFeedbackRequestWA = async (phone: string, feedbackLink: string) => {
    const msg = `How was your dining experience? We'd love your feedback! Rate us here: ${feedbackLink}`;
    return sendWhatsAppNotification(phone, msg);
};

export const sendCampaignWA = async (phone: string, restaurantName: string, offerText: string, validUntil: string) => {
    const msg = `${restaurantName}: ${offerText}. Valid until ${validUntil}. Reply STOP to unsubscribe.`;
    return sendWhatsAppNotification(phone, msg);
};

export const sendStaffInviteWA = async (phone: string, restaurantName: string, inviteLink: string) => {
    const msg = `You've been invited to join ${restaurantName} on BhojanTech POS! Accept your invitation here: ${inviteLink}`;
    return sendWhatsAppNotification(phone, msg, `staff-invite-${phone}`);
};

export async function findActiveLoomiFlowIntegration(restaurantId: string, branchId?: string) {
    if (branchId) {
        const branchIntegration = await Integration.findOne({
            restaurantId,
            branchId,
            platform: 'LOOMIFLOW',
            status: 'ACTIVE'
        });
        if (branchIntegration) return branchIntegration;
    }

    // Fallback: use restaurant-wide integration (branchId: null), never another branch's keys
    const restaurantIntegration = await Integration.findOne({
        restaurantId,
        branchId: null,
        platform: 'LOOMIFLOW',
        status: 'ACTIVE'
    });
    if (restaurantIntegration || branchId) {
        return restaurantIntegration;
    }

    return Integration.findOne({
        restaurantId,
        platform: 'LOOMIFLOW',
        status: 'ACTIVE'
    }).sort({ updatedAt: -1 });
}

export const sendInvoiceWA = async (
    phone: string,
    invoiceUrl: string,
    invoiceNumber: string,
    context?: { restaurantId?: string, branchId?: string, customerName?: string, amount?: number, date?: Date, restaurantName?: string, paymentStatus?: string }
) => {
    let apiKey: string | undefined;
    let apiSecret: string | undefined;

    if (context?.restaurantId) {
        try {
            const integration = await findActiveLoomiFlowIntegration(context.restaurantId, context.branchId);

            if (integration) {
                apiKey = integration.apiKey;
                apiSecret = integration.apiSecret;
            }

            if (integration && integration.whatsappConfig?.invoiceTemplateName) {
                const config = integration.whatsappConfig;
                const mapping = config.invoiceTemplateMapping || {};

                // Map the variables based on the DB mapping config
                const parameters = [];
                for (let i = 1; i <= 10; i++) {
                    // Support both plain objects and Mongoose Maps
                    const mappingAny = mapping as any;
                    const mappedField = typeof mappingAny.get === 'function' ? mappingAny.get(i.toString()) : mappingAny[i.toString()];
                    if (!mappedField) break;

                    let text = '';
                    switch (mappedField) {
                        case 'CustomerName': text = context.customerName || 'Customer'; break;
                        case 'CustomerPhone': text = phone; break;
                        case 'InvoiceNumber': text = invoiceNumber; break;
                        case 'InvoiceUrl': text = invoiceUrl; break;
                        case 'Amount': text = context.amount ? context.amount.toString() : '0'; break;
                        case 'Date': text = context.date ? formatISTDateIN(context.date) : formatISTDateIN(new Date()); break;
                        case 'RestaurantName': text = context.restaurantName || 'Our Restaurant'; break;
                        case 'PaymentStatus': text = context.paymentStatus || 'Completed'; break;
                        default: text = 'N/A';
                    }
                    parameters.push({ type: 'text', text });
                }

                let components: any[] = [];

                // Invoice templates generally require a document header
                if (invoiceUrl) {
                    components.push({
                        type: 'header',
                        parameters: [{
                            type: 'document',
                            document: {
                                link: invoiceUrl,
                                filename: `Invoice-${invoiceNumber}.pdf`
                            }
                        }]
                    });
                }

                if (parameters.length > 0) {
                    components.push({ type: 'body', parameters });
                }

                try {
                    const templateRes = await sendWhatsAppTemplate(
                        phone,
                        config.invoiceTemplateName!,
                        'en',
                        components,
                        `invoice-${invoiceNumber}`,
                        apiKey,
                        apiSecret
                    );

                    // User requested to strictly use template if configured.
                    if (templateRes && templateRes.success === false) {
                        logger.warn(`[WhatsApp] Invoice template sending failed: ${templateRes.error}`);
                    }

                    return templateRes;
                } catch (templateError: any) {
                    logger.warn(`[WhatsApp] Template sending threw error: ${templateError.message}`);
                    return { success: false, error: templateError.message };
                }
            }
        } catch (err) {
            logger.error(`[WhatsApp] Error fetching integration for invoice: ${err}`);
        }
    }

    // Only fallback to raw document if NO template integration is configured
    return sendWhatsAppDocument(phone, invoiceUrl, `Invoice ${invoiceNumber}`, `invoice-${invoiceNumber}`, apiKey, apiSecret);
};

export const sendBookingWA = async (
    phone: string,
    context: { restaurantId: string, branchId: string, customerName?: string, bookingDate?: Date, bookingTime?: string, guests?: number, tableNumber?: string, restaurantName?: string, bookingStatus?: string }
) => {
    try {
        const integration = await findActiveLoomiFlowIntegration(context.restaurantId, context.branchId);

        if (integration && integration.whatsappConfig?.bookingTemplateName) {
            const config = integration.whatsappConfig;
            const mapping = config.bookingTemplateMapping || {};

            // Map the variables based on the DB mapping config
            const parameters = [];
            for (let i = 1; i <= 10; i++) {
                // Support both plain objects and Mongoose Maps
                const mappingAny = mapping as any;
                const mappedField = typeof mappingAny.get === 'function' ? mappingAny.get(i.toString()) : mappingAny[i.toString()];
                if (!mappedField) break;

                let text = '';
                switch (mappedField) {
                    case 'CustomerName': text = context.customerName || 'Customer'; break;
                    case 'CustomerPhone': text = phone; break;
                    case 'BookingDate': text = context.bookingDate ? formatISTDateIN(context.bookingDate) : formatISTDateIN(new Date()); break;
                    case 'BookingTime': text = context.bookingTime || 'N/A'; break;
                    case 'Guests': text = context.guests ? context.guests.toString() : '1'; break;
                    case 'TableNumber': text = context.tableNumber || 'N/A'; break;
                    case 'RestaurantName': text = context.restaurantName || 'Our Restaurant'; break;
                    case 'BookingStatus': text = context.bookingStatus || 'Confirmed'; break;
                    default: text = 'N/A';
                }
                parameters.push({ type: 'text', text });
            }

            let components: any[] = [];
            if (parameters.length > 0) {
                components = [{ type: 'body', parameters }];
            }

            return sendWhatsAppTemplate(
                phone,
                config.bookingTemplateName!,
                'en',
                components,
                `booking-${context.customerName}`,
                integration.apiKey,
                integration.apiSecret
            );
        }
    } catch (err) {
        logger.error(`[WhatsApp] Error fetching integration for booking: ${err}`);
    }

    return { success: false, error: 'No booking template configured' };
};


export const sendLowStockAlertWA = async (phone: string, items: string[]) => {
    const itemList = items.slice(0, 10).join('\n• ');
    const msg = `⚠️ Low Stock Alert!\n\nThe following items are running low:\n• ${itemList}\n\nPlease restock soon.`;
    return sendWhatsAppNotification(phone, msg);
};
