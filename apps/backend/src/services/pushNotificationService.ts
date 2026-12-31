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

export async function dispatchKitchenReadyPush(params: {
    restaurantId: string;
    branchId?: string | null;
    kotId: string;
    orderId?: string | null;
    tableId?: string | null;
    tableNumber?: string | null;
    itemName?: string | null;
    waiterId?: string | null;
    waiterName?: string | null;
    message: string;
}): Promise<void> {
    try {
        const rule = await PushNotificationRule.findOne({ key: 'KITCHEN_READY' }).select('enabled').lean();
        if (rule && rule.enabled === false) {
            return;
        }

        const andClauses: Record<string, unknown>[] = [];
        if (params.branchId) {
            andClauses.push({
                $or: [
                    { branchId: String(params.branchId) },
                    { branchId: { $exists: false } },
                    { branchId: null },
                    { branchId: '' },
                ],
            });
        }
        if (params.waiterId) {
            andClauses.push({
                $or: [
                    { userId: String(params.waiterId) },
                    { role: { $in: ['BRANCH_MANAGER', 'MANAGER', 'OWNER', 'SUPER_OWNER'] } },
                ],
            });
        }

        const query: Record<string, unknown> = {
            active: true,
            restaurantId: String(params.restaurantId),
            role: { $in: ['WAITER', 'BRANCH_MANAGER', 'MANAGER', 'OWNER', 'SUPER_OWNER'] },
            ...(andClauses.length > 0 ? { $and: andClauses } : {}),
        };

        const docs = await PushDeviceToken.find(query).select('token').lean();
        const tokens = Array.from(new Set(docs.map((d) => d.token).filter(Boolean)));
        if (tokens.length === 0) return;

        const title = params.tableNumber
            ? `Ready to Serve · ${params.tableNumber === 'TAKEAWAY' ? 'Takeaway' : `Table ${params.tableNumber}`}`
            : 'Order Ready to Serve';
        const payloadData: Record<string, string> = {
            type: 'KOT_READY',
            channelId: 'kitchen',
            kotId: String(params.kotId),
            orderId: params.orderId ? String(params.orderId) : '',
            tableId: params.tableId ? String(params.tableId) : '',
            tableNumber: params.tableNumber ? String(params.tableNumber) : '',
            itemName: params.itemName ? String(params.itemName) : '',
            waiterName: params.waiterName ? String(params.waiterName) : '',
            branchId: params.branchId ? String(params.branchId) : '',
            sentAt: new Date().toISOString(),
        };

        let sentCount = 0;
        let failureCount = 0;
        const invalidTokens: string[] = [];

        for (let i = 0; i < tokens.length; i += 500) {
            const batch = tokens.slice(i, i + 500);
            const res = await firebaseMessaging.sendEachForMulticast({
                tokens: batch,
                notification: { title, body: params.message },
                data: payloadData,
                android: {
                    priority: 'high',
                    notification: { channelId: 'kitchen', sound: 'default' },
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

        await PushNotificationLog.create({
            title,
            body: params.message,
            channelId: 'kitchen',
            targetType: 'restaurant',
            targetValue: String(params.restaurantId),
            data: payloadData,
            sentCount,
            failureCount,
            status: sentCount > 0 ? (failureCount > 0 ? 'partial' : 'sent') : 'failed',
            sentBy: 'kitchen-kds',
        }).catch(() => {});
    } catch (err: any) {
        console.warn('[Push] dispatchKitchenReadyPush skipped:', err?.message || err);
    }
}
