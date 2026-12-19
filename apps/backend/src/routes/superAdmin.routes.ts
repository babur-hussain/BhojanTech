import { Router, Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import { PushDeviceToken } from '../models/PushDeviceToken';
import { PushNotificationRule } from '../models/PushNotificationRule';
import { PushNotificationLog } from '../models/PushNotificationLog';
import { Restaurant } from '../models/Restaurant';
import { ensureDefaultPushRules, sendPushNotification } from '../services/pushNotificationService';

const router: Router = Router();

const IS_PROD = process.env.NODE_ENV === 'production';
const SUPER_ADMIN_SECRET =
    process.env.SUPER_ADMIN_JWT_SECRET || process.env.JWT_SECRET || (IS_PROD ? '' : 'super-admin-dev-secret');
const SUPER_ADMIN_EMAIL = process.env.SUPER_ADMIN_EMAIL || 'superadmin@restaurantsos.lfvs.in';
const SUPER_ADMIN_PASSWORD = process.env.SUPER_ADMIN_PASSWORD || 'SuperAdmin@2026!';
if (IS_PROD && !process.env.SUPER_ADMIN_PASSWORD) {
    console.warn('[SuperAdmin] WARNING: SUPER_ADMIN_PASSWORD env var is not set; using fallback password.');
}

function requireSuperAdmin(req: Request, res: Response, next: NextFunction) {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
        return res.status(401).json({ error: 'Unauthorized: Super Admin token required' });
    }
    try {
        const token = authHeader.slice(7);
        const decoded = jwt.verify(token, SUPER_ADMIN_SECRET) as { role?: string; email?: string };
        if (decoded.role !== 'SUPER_ADMIN') {
            return res.status(403).json({ error: 'Forbidden: Super Admin role required' });
        }
        (req as any).superAdmin = decoded;
        return next();
    } catch {
        return res.status(401).json({ error: 'Invalid or expired Super Admin token' });
    }
}

router.post('/auth/login', async (req: Request, res: Response) => {
    if (!SUPER_ADMIN_SECRET || !SUPER_ADMIN_PASSWORD) {
        return res.status(503).json({ error: 'Super Admin authentication is not configured on this server' });
    }
    const { email, password } = req.body || {};
    if (email !== SUPER_ADMIN_EMAIL || password !== SUPER_ADMIN_PASSWORD) {
        return res.status(401).json({ error: 'Invalid Super Admin credentials' });
    }
    const token = jwt.sign({ email, role: 'SUPER_ADMIN' }, SUPER_ADMIN_SECRET, { expiresIn: '12h' });
    return res.json({ token, admin: { email, role: 'SUPER_ADMIN' } });
});

router.get('/overview', requireSuperAdmin, async (_req: Request, res: Response) => {
    try {
        await ensureDefaultPushRules();
        const [totalRestaurants, activeDevices, totalSentLogs, rulesCount] = await Promise.all([
            Restaurant.countDocuments(),
            PushDeviceToken.countDocuments({ active: true }),
            PushNotificationLog.countDocuments(),
            PushNotificationRule.countDocuments({ enabled: true }),
        ]);
        return res.json({ totalRestaurants, activeDevices, totalSentLogs, enabledRules: rulesCount });
    } catch (err: any) {
        return res.status(500).json({ error: err?.message || 'Failed to load overview' });
    }
});

router.get('/restaurants', requireSuperAdmin, async (_req: Request, res: Response) => {
    try {
        const restaurants = await Restaurant.find().select('_id name email phone').limit(200).lean();
        return res.json({ restaurants });
    } catch (err: any) {
        return res.status(500).json({ error: err?.message || 'Failed to load restaurants' });
    }
});

router.get('/push/rules', requireSuperAdmin, async (_req: Request, res: Response) => {
    try {
        await ensureDefaultPushRules();
        const rules = await PushNotificationRule.find().sort({ key: 1 }).lean();
        return res.json({ rules });
    } catch (err: any) {
        return res.status(500).json({ error: err?.message || 'Failed to load push rules' });
    }
});

router.patch('/push/rules/:key', requireSuperAdmin, async (req: Request, res: Response) => {
    try {
        const { key } = req.params;
        const { enabled, defaultTitle, defaultBody, channelId } = req.body || {};
        const update: Record<string, unknown> = {
            updatedBy: (req as any).superAdmin?.email || 'super-admin',
        };
        if (typeof enabled === 'boolean') update.enabled = enabled;
        if (typeof defaultTitle === 'string') update.defaultTitle = defaultTitle;
        if (typeof defaultBody === 'string') update.defaultBody = defaultBody;
        if (typeof channelId === 'string') update.channelId = channelId;

        const rule = await PushNotificationRule.findOneAndUpdate({ key }, { $set: update }, { new: true });
        if (!rule) return res.status(404).json({ error: 'Notification rule not found' });
        return res.json({ rule });
    } catch (err: any) {
        return res.status(500).json({ error: err?.message || 'Failed to update rule' });
    }
});

router.get('/push/logs', requireSuperAdmin, async (_req: Request, res: Response) => {
    try {
        const logs = await PushNotificationLog.find().sort({ createdAt: -1 }).limit(100).lean();
        return res.json({ logs });
    } catch (err: any) {
        return res.status(500).json({ error: err?.message || 'Failed to load logs' });
    }
});

router.post('/push/send', requireSuperAdmin, async (req: Request, res: Response) => {
    try {
        const { title, body, imageUrl, channelId, targetType, targetValue, data } = req.body || {};
        if (!title || !body || !targetType) {
            return res.status(400).json({ error: 'title, body, and targetType are required' });
        }
        const allowedTargets = ['all', 'restaurant', 'role', 'user', 'topic'];
        if (!allowedTargets.includes(targetType)) {
            return res.status(400).json({ error: 'Invalid targetType' });
        }
        if (targetType !== 'all' && (!targetValue || typeof targetValue !== 'string' || !targetValue.trim())) {
            return res.status(400).json({ error: 'targetValue is required for the selected targetType' });
        }
        if ((targetType === 'restaurant' || targetType === 'user') && !mongoose.Types.ObjectId.isValid(targetValue)) {
            return res.status(400).json({ error: `Invalid ${targetType} ID` });
        }
        if (imageUrl && !/^https?:\/\/.+/i.test(String(imageUrl).trim())) {
            return res.status(400).json({ error: 'imageUrl must be a valid http(s) URL' });
        }
        const log = await sendPushNotification({
            title: String(title).trim(),
            body: String(body).trim(),
            imageUrl: imageUrl ? String(imageUrl).trim() : undefined,
            channelId: channelId || 'general',
            targetType,
            targetValue: targetValue ? String(targetValue).trim() : undefined,
            data,
            sentBy: (req as any).superAdmin?.email || 'super-admin',
        });
        return res.json({ log });
    } catch (err: any) {
        return res.status(500).json({ error: err?.message || 'Failed to send push notification' });
    }
});

export default router;
