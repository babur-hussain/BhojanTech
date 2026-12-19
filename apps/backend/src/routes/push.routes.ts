import { Router, Request, Response } from 'express';
import { requireAuth } from '../middleware/auth.middleware';
import { registerDeviceToken, unregisterDeviceToken } from '../services/pushNotificationService';

const router: Router = Router();

router.post('/register-token', requireAuth, async (req: Request, res: Response) => {
    try {
        const { token, platform, branchId } = req.body || {};
        if (!token || typeof token !== 'string') {
            return res.status(400).json({ error: 'Valid FCM token is required' });
        }

        const user = (req as any).user;
        const doc = await registerDeviceToken({
            userId: user.id || user._id || user.userId,
            restaurantId: user.restaurantId,
            branchId: branchId || user.branchId,
            role: user.role,
            token,
            platform: platform || 'android',
        });

        return res.json({ success: true, tokenId: doc._id });
    } catch (err: any) {
        return res.status(500).json({ error: err?.message || 'Failed to register FCM token' });
    }
});

router.post('/unregister-token', requireAuth, async (req: Request, res: Response) => {
    try {
        const { token } = req.body || {};
        if (!token || typeof token !== 'string') {
            return res.status(400).json({ error: 'FCM token is required' });
        }
        await unregisterDeviceToken(token);
        return res.json({ success: true });
    } catch (err: any) {
        return res.status(500).json({ error: err?.message || 'Failed to unregister FCM token' });
    }
});

export default router;
