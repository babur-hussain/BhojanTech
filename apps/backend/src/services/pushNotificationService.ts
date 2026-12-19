import { firebaseMessaging } from '../config/firebase';
import { PushDeviceToken } from '../models/PushDeviceToken';
import { PushNotificationRule } from '../models/PushNotificationRule';
import { PushNotificationLog, PushTargetType } from '../models/PushNotificationLog';

const DEFAULT_RULES = [
    {
        key: 'ORDER_ALERT',
        name: 'New Order & Table Alerts',
        description: 'Notify staff when a new dine-in, takeaway, or online order arrives.',
        channelId: 'orders',
        enabled: true,
        defaultTitle: 'New Order Received',
        defaultBody: 'A new order is waiting for confirmation.',
    },
    {
        key: 'KITCHEN_READY',
        name: 'Kitchen Ready (KDS)',
        description: 'Notify waiters when a kitchen order ticket is marked ready to serve.',
        channelId: 'kitchen',
        enabled: true,
        defaultTitle: 'Order Ready to Serve',
        defaultBody: 'Kitchen has completed an order.',
    },
    {
        key: 'INVENTORY_ALERT',
        name: 'Low Inventory Alerts',
        description: 'Notify managers when stock falls below threshold.',
        channelId: 'inventory',
        enabled: true,
        defaultTitle: 'Low Stock Alert',
        defaultBody: 'One or more inventory items are running low.',
    },
    {
        key: 'LOYALTY_REWARD',
        name: 'Loyalty & Wallet Updates',
        description: 'Notify on points earned, tier upgrades, and wallet top-ups.',
        channelId: 'loyalty',
        enabled: true,
        defaultTitle: 'Loyalty Update',
        defaultBody: 'Your loyalty points or wallet balance was updated.',
    },
    {
        key: 'SYSTEM_ANNOUNCEMENT',
        name: 'Platform & Custom Announcements',
        description: 'Super-admin broadcasts, maintenance notices, and custom push campaigns.',
        channelId: 'general',
        enabled: true,
        defaultTitle: 'Restaurant OS Update',
        defaultBody: 'Important announcement from Restaurant OS.',
    },
];

export async function ensureDefaultPushRules() {
    for (const rule of DEFAULT_RULES) {
        await PushNotificationRule.updateOne(
            { key: rule.key },
            { $setOnInsert: rule },
            { upsert: true }
        );
    }
}

export async function registerDeviceToken(params: {
    userId: string;
    restaurantId?: string;
    branchId?: string;
    role?: string;
    token: string;
    platform?: 'android' | 'ios' | 'web';
}) {
    return PushDeviceToken.findOneAndUpdate(
        { token: params.token },
        {
            userId: params.userId,
            restaurantId: params.restaurantId || undefined,
            branchId: params.branchId || undefined,
            role: params.role || undefined,
            platform: params.platform || 'android',
            active: true,
            lastSeenAt: new Date(),
        },
        { upsert: true, new: true }
    );
}

export async function unregisterDeviceToken(token: string) {
    return PushDeviceToken.updateOne({ token }, { $set: { active: false } });
}

export async function sendPushNotification(params: {
    title: string;
    body: string;
    imageUrl?: string;
    channelId?: string;
    targetType: PushTargetType;
    targetValue?: string;
    data?: Record<string, string>;
    sentBy?: string;
}) {
    const {
        title,
        body,
        imageUrl,
        channelId = 'general',
        targetType,
        targetValue,
        data = {},
        sentBy = 'super-admin',
    } = params;

    const payloadData: Record<string, string> = {
        ...data,
        channelId,
        sentAt: new Date().toISOString(),
    };

    try {
        if (targetType === 'topic') {
            if (!targetValue) throw new Error('targetValue (topic name) is required for topic target');
            await firebaseMessaging.send({
                topic: targetValue,
                notification: { title, body, ...(imageUrl ? { imageUrl } : {}) },
                data: payloadData,
                android: {
                    priority: 'high',
                    notification: { channelId, sound: 'default' },
                },
                apns: {
                    payload: { aps: { sound: 'default' } },
                },
            });

            return PushNotificationLog.create({
                title,
                body,
                imageUrl,
                channelId,
                targetType,
                targetValue,
                data: payloadData,
                sentCount: 1,
                failureCount: 0,
                status: 'sent',
                sentBy,
            });
        }

        const query: Record<string, unknown> = { active: true };
        if (targetType === 'restaurant' && targetValue) query.restaurantId = targetValue;
        if (targetType === 'role' && targetValue) query.role = targetValue;
        if (targetType === 'user' && targetValue) query.userId = targetValue;

        const docs = await PushDeviceToken.find(query).select('token').lean();
        const tokens = Array.from(new Set(docs.map((d) => d.token).filter(Boolean)));

        if (tokens.length === 0) {
            return PushNotificationLog.create({
                title,
                body,
                imageUrl,
                channelId,
                targetType,
                targetValue,
                data: payloadData,
                sentCount: 0,
                failureCount: 0,
                status: 'failed',
                errorMessage: 'No active device tokens matched the target.',
                sentBy,
            });
        }

        let sentCount = 0;
        let failureCount = 0;
        const invalidTokens: string[] = [];

        // FCM sendEachForMulticast supports up to 500 tokens per batch
        for (let i = 0; i < tokens.length; i += 500) {
            const batch = tokens.slice(i, i + 500);
            const res = await firebaseMessaging.sendEachForMulticast({
                tokens: batch,
                notification: { title, body, ...(imageUrl ? { imageUrl } : {}) },
                data: payloadData,
                android: {
                    priority: 'high',
                    notification: { channelId, sound: 'default' },
                },
                apns: {
                    payload: { aps: { sound: 'default' } },
                },
            });

            sentCount += res.successCount;
            failureCount += res.failureCount;

            res.responses.forEach((r, idx) => {
                if (!r.success && r.error) {
                    const code = r.error.code;
                    if (
                        code === 'messaging/registration-token-not-registered' ||
                        code === 'messaging/invalid-registration-token'
                    ) {
                        invalidTokens.push(batch[idx]);
                    }
                }
            });
        }

        if (invalidTokens.length > 0) {
            await PushDeviceToken.updateMany(
                { token: { $in: invalidTokens } },
                { $set: { active: false } }
            );
        }

        const status =
            sentCount > 0 && failureCount === 0
                ? 'sent'
                : sentCount > 0 && failureCount > 0
                  ? 'partial'
                  : 'failed';

        return PushNotificationLog.create({
            title,
            body,
            imageUrl,
            channelId,
            targetType,
            targetValue,
            data: payloadData,
            sentCount,
            failureCount,
            status,
            sentBy,
        });
    } catch (err: any) {
        return PushNotificationLog.create({
            title,
            body,
            imageUrl,
            channelId,
            targetType,
            targetValue,
            data: payloadData,
            sentCount: 0,
            failureCount: 0,
            status: 'failed',
            errorMessage: err?.message || 'FCM send error',
            sentBy,
        });
    }
}
