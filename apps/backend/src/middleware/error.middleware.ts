import { Request, Response, NextFunction } from 'express';
import { AppError } from '../utils/AppError';
import logger from '../utils/logger';
import { captureMoneyError } from '../config/sentry';

function inferModuleFromPath(pathStr: string): string {
    const p = (pathStr || '').toLowerCase();
    if (p.includes('wallet')) return 'wallet';
    if (p.includes('giftcard')) return 'giftcards';
    if (p.includes('coupon')) return 'coupons';
    if (p.includes('reward') || p.includes('stamp') || p.includes('milestone')) return 'rewards';
    if (p.includes('loyalty')) return 'loyalty';
    if (p.includes('billing') || p.includes('order')) return 'billing';
    if (p.includes('messaging') || p.includes('campaign') || p.includes('whatsapp')) return 'messaging';
    if (p.includes('insights')) return 'insights';
    return 'api';
}

export const errorHandler = (err: any, req: Request, res: Response, next: NextFunction) => {
    let statusCode = 500;
    let message = 'Internal Server Error';
    let code = 'UNKNOWN_ERROR';
    const mod = inferModuleFromPath(`${req.baseUrl || ''}${req.path || ''}`);
    const restaurantId = (req as any).user?.restaurantId || (req as any).customerAuth?.restaurantId;

    if (err instanceof AppError) {
        statusCode = err.statusCode;
        message = err.message;
        code = err.errorCode || 'APP_ERROR';
        // Only report unexpected 5xx errors; never report business validation/limit/OTP errors
        if (statusCode >= 500) {
            captureMoneyError(err, { module: mod, restaurantId, errorCode: code });
        }
    } else if (err.name === 'ValidationError' || err.name === 'CastError' || err.name === 'ZodError') {
        // Mongoose / Zod validation errors — never report to Sentry
        statusCode = 400;
        message = 'Invalid request data';
        code = 'DATABASE_VALIDATION_ERROR';
    } else if (err.type === 'entity.too.large' || err.status === 413 || err.statusCode === 413 || err.name === 'PayloadTooLargeError') {
        // Express body-parser limit exceeded — never report to Sentry
        statusCode = 413;
        message = 'Request payload too large';
        code = 'PAYLOAD_TOO_LARGE';
    } else {
        // Unknown / programmer error — always report, grouped by module + error code without PII
        captureMoneyError(err, { module: mod, restaurantId, errorCode: code });
        message = 'An unexpected error occurred';
    }

    const requestId = (req as any).requestId;

    // Log non-operational (unhandled) errors with request ID for correlation
    if (!(err instanceof AppError) || !err.isOperational) {
        logger.error(`Error 💥: ${err.message}`, { stack: err.stack, path: req.path, method: req.method, requestId });
    } else if (statusCode >= 500) {
        logger.error(`Operational Error 💥: ${err.message}`, { path: req.path, method: req.method, requestId });
    }

    res.status(statusCode).json({
        success: false,
        error: {
            code,
            message
        },
        ...(requestId ? { requestId } : {}),
    });
};
