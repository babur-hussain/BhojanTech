import express from 'express';
import mongoose from 'mongoose';
import { redis } from '../config/redis';
import { s3Client } from '../config/s3';
import { ListBucketsCommand } from '@aws-sdk/client-s3';
import {
    getCronHeartbeats,
    getWorkerHeartbeats,
    inspectBullMQQueuesFromRedis,
    requireMetricsToken,
} from '../utils/metrics';
import { getTransactionVisibilityStatus, probeTransactionSupport } from '../utils/transaction';
import { getLoomiFlowCircuitState } from '../services/whatsappService';

const router: express.Router = express.Router();

router.get('/', async (req, res) => {
    const status: any = {
        timestamp: new Date().toISOString(),
        status: 'ok',
        services: {
            mongodb: 'unknown',
            redis: 'unknown',
            s3: 'unknown'
        }
    };

    let hasError = false;

    // Check MongoDB
    try {
        const state = mongoose.connection.readyState;
        // 0 = disconnected, 1 = connected, 2 = connecting, 3 = disconnecting
        if (state === 1) {
            status.services.mongodb = 'connected';
        } else {
            status.services.mongodb = 'disconnected';
            hasError = true;
        }
    } catch (err) {
        status.services.mongodb = 'error';
        hasError = true;
    }

    // Check Redis
    try {
        const ping = await redis.ping();
        if (ping === 'PONG') {
            status.services.redis = 'connected';
        } else {
            status.services.redis = 'disconnected';
            hasError = true;
        }
    } catch (err) {
        status.services.redis = 'error';
        hasError = true;
    }

    // Check S3 (just check if client is instantiated and we can build a command)
    // Usually we'd check if we can list buckets, but that requires broad permissions.
    // We'll just verify the AWS config is somewhat present.
    try {
        if (process.env.AWS_ACCESS_KEY_ID) {
            status.services.s3 = 'configured';
        } else {
            status.services.s3 = 'missing_credentials';
        }
    } catch (err) {
        status.services.s3 = 'error';
    }

    if (hasError) {
        status.status = 'degraded';
        res.status(503).json(status);
    } else {
        res.status(200).json(status);
    }
});

const REQUIRED_ENV_FLAGS = [
    'MONGO_URI',
    'REDIS_URL',
    'JWT_SECRET',
    'FIELD_ENCRYPTION_SECRET',
    'GIFTCARD_HMAC_SECRET',
    'GIFTCARD_REVEAL_KEY',
    'RAZORPAY_WEBHOOK_SECRET',
    'LOOMIFLOW_WEBHOOK_SECRET',
    'METRICS_TOKEN',
    'JOURNEYS_ENABLED',
    'IDEMPOTENCY_FAIL_OPEN',
    'SENTRY_DSN',
] as const;

const ENV_VAR_ALIASES: Partial<Record<(typeof REQUIRED_ENV_FLAGS)[number], string[]>> = {
    MONGO_URI: ['MONGO_URI', 'MONGODB_URI'],
    FIELD_ENCRYPTION_SECRET: ['FIELD_ENCRYPTION_SECRET', 'ENCRYPTION_KEY'],
    LOOMIFLOW_WEBHOOK_SECRET: ['LOOMIFLOW_WEBHOOK_SECRET', 'WHATSAPP_WEBHOOK_SECRET'],
};

router.get('/deep', requireMetricsToken, async (_req, res) => {
    let mongoOk = false;
    try {
        if (mongoose.connection.readyState === 1 && mongoose.connection.db) {
            await mongoose.connection.db.admin().ping();
            mongoOk = true;
        }
    } catch {
        mongoOk = false;
    }

    let redisOk = false;
    try {
        redisOk = (await redis.ping()) === 'PONG';
    } catch {
        redisOk = false;
    }

    let txStatus = getTransactionVisibilityStatus();
    if (mongoOk && txStatus.transactionsSupported === null) {
        await probeTransactionSupport();
        txStatus = getTransactionVisibilityStatus();
    }
    const [workerHeartbeats, cronHeartbeats, queues] = await Promise.all([
        getWorkerHeartbeats(),
        getCronHeartbeats(),
        inspectBullMQQueuesFromRedis(),
    ]);

    const loomiflowCircuit = getLoomiFlowCircuitState();
    const envPresence: Record<string, boolean> = {};
    for (const k of REQUIRED_ENV_FLAGS) {
        const aliases = ENV_VAR_ALIASES[k] || [k];
        envPresence[k] = aliases.some((name) => Boolean(process.env[name] && String(process.env[name]).trim().length > 0));
    }

    const healthy = mongoOk && redisOk;
    return res.status(healthy ? 200 : 503).json({
        status: healthy ? 'ok' : 'degraded',
        timestamp: new Date().toISOString(),
        mongo: {
            ok: mongoOk,
            readyState: mongoose.connection.readyState,
            transactionsSupported: txStatus.transactionsSupported,
            checkedAt: txStatus.checkedAt,
            fallbackCount: txStatus.fallbackCount,
        },
        redis: {
            ok: redisOk,
            status: redis.status,
        },
        workers: workerHeartbeats,
        crons: cronHeartbeats,
        queues,
        loomiflow: loomiflowCircuit,
        envPresence,
    });
});

export default router;
