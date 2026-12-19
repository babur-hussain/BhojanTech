import { Request, Response } from 'express';
import crypto from 'crypto';
import { Integration } from '../models/Integration';
import { Order } from '../models/Order';
import { normalizeZomatoOrder, normalizeSwiggyOrder, normalizeOndcOrder } from '../services/orderNormalizer.service';
import { getIO } from '../utils/socket';
import { AuthRequest } from '../middleware/auth.middleware';
import mongoose from 'mongoose';
import { getBaseQuery } from '../utils/queryHelpers';
import { menuSyncQueue } from '../config/queue';
import { fetchLoomiFlowTemplates, resetLoomiFlowCircuitBreaker } from '../services/whatsappService';
import { verifyHmacSignature } from '../utils/security';

export const handleZomatoWebhook = async (req: Request, res: Response): Promise<any> => {
    try {
        const signature = req.headers['x-zomato-signature'] as string;
        const branchIdStr = req.params.branchId;

        if (!branchIdStr || !mongoose.Types.ObjectId.isValid(branchIdStr)) {
            return res.status(400).json({ error: 'Valid branchId parameter is required' });
        }

        const integration = await Integration.findOne({
            branchId: branchIdStr,
            platform: 'ZOMATO',
            status: 'ACTIVE'
        });

        if (!integration) {
            return res.status(404).json({ error: 'Zomato integration disabled or not found for this branch' });
        }

        // Verify HMAC signature (mandatory for active webhooks)
        if (!integration.webhookSecret) {
            return res.status(401).json({ error: 'Zomato webhook secret not configured for this integration' });
        }
        const rawPayload = (req as any).rawBody || JSON.stringify(req.body);
        if (!verifyHmacSignature(rawPayload, signature, integration.webhookSecret, 'hex')) {
            return res.status(401).json({ error: 'Invalid or missing HMAC signature' });
        }

        const payload = req.body;

        if (payload.event === 'order.placed') {
            const normalizedData = await normalizeZomatoOrder(
                payload,
                integration.restaurantId.toString(),
                integration.branchId!.toString()
            );

            const newOrder = await Order.create(normalizedData);

            if (integration.autoAccept) {
                // In real world: Call Zomato API back to accept the order
                console.log(`[ZOMATO] Auto-accepted order ${normalizedData.externalOrderId}`);
            }

            // Notify KDS via sockets
            const room = `restaurant_${integration.restaurantId}_branch_${integration.branchId}`;
            getIO()?.to(room).emit('delivery_order_placed', {
                order: newOrder,
                platform: 'ZOMATO',
                badgeColor: 'red'
            });

            return res.status(200).json({
                status: 'Accepted',
                prepTime: integration.prepTimeMinutes
            });
        }

        if (payload.event === 'order.cancelled') {
            // Handle cancellation (scoped to restaurant + branch)
            await Order.findOneAndUpdate(
                {
                    restaurantId: integration.restaurantId,
                    branchId: integration.branchId,
                    externalOrderId: payload.orderId,
                    deliveryPlatform: 'ZOMATO',
                },
                { status: 'CANCELLED' }
            );
            const room = `restaurant_${integration.restaurantId}_branch_${integration.branchId}`;
            getIO()?.to(room).emit('delivery_order_cancelled', { externalOrderId: payload.orderId });
            return res.status(200).json({ status: 'Cancelled' });
        }

        return res.status(200).json({ status: 'Event ignored' });

    } catch (error) {
        console.error('Zomato Webhook Error:', error);
        return res.status(500).json({ error: 'Internal Server Error' });
    }
};

export const handleSwiggyWebhook = async (req: Request, res: Response): Promise<any> => {
    try {
        const signature = req.headers['x-swiggy-signature'] as string;
        const branchIdStr = req.params.branchId;

        if (!branchIdStr || !mongoose.Types.ObjectId.isValid(branchIdStr)) {
            return res.status(400).json({ error: 'Valid branchId parameter is required' });
        }

        const integration = await Integration.findOne({
            branchId: branchIdStr,
            platform: 'SWIGGY',
            status: 'ACTIVE'
        });

        if (!integration) {
            return res.status(404).json({ error: 'Swiggy integration disabled or not found for this branch' });
        }

        // Verify HMAC signature (mandatory for active webhooks)
        if (!integration.webhookSecret) {
            return res.status(401).json({ error: 'Zomato webhook secret not configured for this integration' });
        }
        const rawPayload = (req as any).rawBody || JSON.stringify(req.body);
        if (!verifyHmacSignature(rawPayload, signature, integration.webhookSecret, 'hex')) {
            return res.status(401).json({ error: 'Invalid or missing HMAC signature' });
        }

        const payload = req.body;

        if (payload.status === 'placed') {
            const normalizedData = await normalizeSwiggyOrder(
                payload,
                integration.restaurantId.toString(),
                integration.branchId!.toString()
            );

            const newOrder = await Order.create(normalizedData);

            if (integration.autoAccept) {
                // In real world: Call Swiggy API back to accept the order
                console.log(`[SWIGGY] Auto-accepted order ${normalizedData.externalOrderId}`);
            }

            // Notify KDS via sockets
            const room = `restaurant_${integration.restaurantId}_branch_${integration.branchId}`;
            getIO()?.to(room).emit('delivery_order_placed', {
                order: newOrder,
                platform: 'SWIGGY',
                badgeColor: 'orange' // Distinct color for swiggy
            });

            return res.status(200).json({
                status: 'Accepted',
                prepTime: integration.prepTimeMinutes
            });
        }

        if (payload.status === 'cancelled') {
            await Order.findOneAndUpdate(
                {
                    restaurantId: integration.restaurantId,
                    branchId: integration.branchId,
                    externalOrderId: payload.order_id,
                    deliveryPlatform: 'SWIGGY',
                },
                { status: 'CANCELLED' }
            );
            const room = `restaurant_${integration.restaurantId}_branch_${integration.branchId}`;
            getIO()?.to(room).emit('delivery_order_cancelled', { externalOrderId: payload.order_id });
            return res.status(200).json({ status: 'Cancelled' });
        }

        return res.status(200).json({ status: 'Event ignored' });

    } catch (error) {
        console.error('Swiggy Webhook Error:', error);
        return res.status(500).json({ error: 'Internal Server Error' });
    }
};

export const handleOndcWebhook = async (req: Request, res: Response): Promise<any> => {
    try {
        const authorization = req.headers['authorization'] as string;
        const branchIdStr = req.params.branchId;

        if (!branchIdStr || !mongoose.Types.ObjectId.isValid(branchIdStr)) {
            return res.status(400).json({ error: 'Valid branchId parameter is required' });
        }

        const integration = await Integration.findOne({
            branchId: branchIdStr,
            platform: 'ONDC',
            status: 'ACTIVE'
        });

        if (!integration) {
            return res.status(404).json({ error: 'ONDC integration disabled or not found for this branch' });
        }

        // Require HMAC or signed authorization on ONDC webhooks
        const ondcSig = (req.headers['x-ondc-signature'] as string | undefined) || authorization;
        if (!integration.webhookSecret) {
            return res.status(401).json({ message: { ack: { status: 'NACK' } }, error: 'ONDC webhook secret not configured' });
        }
        const rawPayload = (req as any).rawBody || JSON.stringify(req.body);
        if (!verifyHmacSignature(rawPayload, ondcSig, integration.webhookSecret, 'hex')) {
            return res.status(401).json({ message: { ack: { status: 'NACK' } }, error: 'Invalid ONDC webhook signature' });
        }

        const payload = req.body;
        const action = payload.context?.action;

        if (action === 'confirm') {
            const normalizedData = await normalizeOndcOrder(
                payload,
                integration.restaurantId.toString(),
                integration.branchId!.toString()
            );

            const newOrder = await Order.create(normalizedData);

            if (integration.autoAccept) {
                // Send on_confirm payload back synchronously or asynchronously
                console.log(`[ONDC] Auto-accepted order ${normalizedData.externalOrderId}`);
            }

            const room = `restaurant_${integration.restaurantId}_branch_${integration.branchId}`;
            getIO()?.to(room).emit('delivery_order_placed', {
                order: newOrder,
                platform: 'ONDC',
                badgeColor: 'blue' // ONDC badge
            });

            return res.status(200).json({
                message: { ack: { status: "ACK" } }
            });
        }

        if (action === 'cancel') {
            const orderId = payload.message?.order_id;
            if (orderId) {
                await Order.findOneAndUpdate(
                    {
                        restaurantId: integration.restaurantId,
                        branchId: integration.branchId,
                        externalOrderId: orderId,
                        deliveryPlatform: 'ONDC',
                    },
                    { status: 'CANCELLED' }
                );
                const room = `restaurant_${integration.restaurantId}_branch_${integration.branchId}`;
                getIO()?.to(room).emit('delivery_order_cancelled', { externalOrderId: orderId });
            }
            return res.status(200).json({ message: { ack: { status: "ACK" } } });
        }

        return res.status(200).json({ message: { ack: { status: "ACK" } } });

    } catch (error) {
        console.error('ONDC Webhook Error:', error);
        return res.status(500).json({ message: { ack: { status: "NACK" } } });
    }
};

export const getIntegrations = async (req: AuthRequest, res: Response): Promise<any> => {
    try {
        const restaurantId = req.user!.restaurantId;
        const requestedBranchId = (req.query.branchId as string) || (req.query._b as string);
        
        let query: any = { restaurantId };
        
        if (requestedBranchId && requestedBranchId !== 'all') {
            // Show both branch-specific AND restaurant-wide (branchId=null) integrations
            query.$or = [
                { branchId: requestedBranchId },
                { branchId: null }
            ];
        }
        // If 'all', show everything (no branchId filter)

        const integrations = await Integration.find(query)
            .select('-webhookSecret -apiSecret')
            .populate('branchId', 'name')
            .sort({ platform: 1, createdAt: -1 });

        return res.json(integrations);
    } catch (error) {
        return res.status(500).json({ error: 'Server error' });
    }
};

export const syncMenu = async (req: AuthRequest, res: Response): Promise<any> => {
    try {
        const integration = await Integration.findOne({ 
            _id: req.params.id, 
            restaurantId: req.user!.restaurantId 
        });
        
        if (!integration) {
            return res.status(404).json({ error: 'Integration not found' });
        }

        // Add a job to BullMQ
        await menuSyncQueue.add('sync-menu', {
            integrationId: integration._id,
            restaurantId: integration.restaurantId,
            branchId: integration.branchId,
            platform: integration.platform
        });

        return res.json({ message: 'Menu sync queued' });
    } catch (error) {
        console.error('Menu sync error:', error);
        return res.status(500).json({ error: 'Server error' });
    }
};

const trimIfString = (val: unknown): string | undefined =>
    typeof val === 'string' ? val.trim() : undefined;

const sanitizeIntegration = (integration: any) => {
    if (!integration) return integration;
    const obj = typeof integration.toObject === 'function' ? integration.toObject() : { ...integration };
    delete obj.webhookSecret;
    delete obj.apiSecret;
    return obj;
};

const upsertScopedIntegration = async (
    restaurantId: string,
    branchId: string | null,
    platform: string,
    baseData: Record<string, any>
) => {
    const existing = await Integration.findOne({ restaurantId, branchId, platform });
    if (existing) {
        const updateFields: Record<string, any> = {
            status: 'ACTIVE',
            autoAccept: baseData.autoAccept,
            prepTimeMinutes: baseData.prepTimeMinutes,
        };
        if (baseData.restaurantIdOnPlatform) updateFields.restaurantIdOnPlatform = baseData.restaurantIdOnPlatform;
        if (baseData.storeId) updateFields.storeId = baseData.storeId;
        if (baseData.apiKey) updateFields.apiKey = baseData.apiKey;
        if (baseData.apiSecret) updateFields.apiSecret = baseData.apiSecret;
        if (baseData.webhookSecret) updateFields.webhookSecret = baseData.webhookSecret;
        if (baseData.whatsappConfig !== undefined) updateFields.whatsappConfig = baseData.whatsappConfig;

        const updated = await Integration.findByIdAndUpdate(
            existing._id,
            { $set: updateFields },
            { new: true }
        );
        return { integration: sanitizeIntegration(updated), updated: true };
    }

    const created = await Integration.create({ ...baseData, branchId });
    return { integration: sanitizeIntegration(created), updated: false };
};

export const createIntegration = async (req: AuthRequest, res: Response): Promise<any> => {
    try {
        const { platform, branchId, branchIds, scope, apiKey, apiSecret, webhookSecret, restaurantIdOnPlatform, storeId, isActive, whatsappConfig, autoAccept, prepTimeMinutes } = req.body;
        const restaurantId = req.user!.restaurantId;
        if (!restaurantId) {
            return res.status(400).json({ error: 'Restaurant context is required' });
        }

        const trimmedApiKey = trimIfString(apiKey);
        const trimmedApiSecret = trimIfString(apiSecret);
        const trimmedWebhookSecret = trimIfString(webhookSecret);
        const trimmedRestId = trimIfString(restaurantIdOnPlatform);
        const trimmedStoreId = trimIfString(storeId);

        const baseData = {
            platform,
            apiKey: trimmedApiKey,
            apiSecret: trimmedApiSecret,
            webhookSecret: trimmedWebhookSecret,
            restaurantIdOnPlatform: trimmedRestId || trimmedStoreId || trimmedApiKey,
            storeId: trimmedStoreId,
            whatsappConfig,
            autoAccept: autoAccept ?? true,
            prepTimeMinutes: prepTimeMinutes ?? 30,
            isActive: isActive ?? true,
            status: 'ACTIVE' as const,
            restaurantId,
        };

        if (platform === 'LOOMIFLOW') {
            resetLoomiFlowCircuitBreaker();
        }

        // Scope: 'all' — restaurant-wide integration (branchId = null)
        if (scope === 'all') {
            const result = await upsertScopedIntegration(restaurantId, null, platform, baseData);
            return res.status(result.updated ? 200 : 201).json({
                ...result.integration,
                updated: result.updated,
            });
        }

        // Scope: 'multiple' — create or update one per selected branch
        if (scope === 'multiple' && Array.isArray(branchIds) && branchIds.length > 0) {
            const created = [];
            const updated = [];
            for (const bid of branchIds) {
                const result = await upsertScopedIntegration(restaurantId, bid, platform, baseData);
                if (result.updated) {
                    updated.push(result.integration);
                } else {
                    created.push(result.integration);
                }
            }
            return res.status(created.length > 0 ? 201 : 200).json({
                created,
                updated,
                message: `Connected ${created.length} branch(es)${updated.length ? `, updated ${updated.length} existing` : ''}`
            });
        }

        // Scope: 'specific' (default) — single branch
        const targetBranchId = branchId;
        if (!targetBranchId) {
            return res.status(400).json({ error: 'branchId is required for specific scope' });
        }
        const result = await upsertScopedIntegration(restaurantId, targetBranchId, platform, baseData);
        return res.status(result.updated ? 200 : 201).json({
            ...result.integration,
            updated: result.updated,
        });
    } catch (error) {
        console.error('createIntegration error:', error);
        return res.status(500).json({ error: 'Server error' });
    }
};

export const updateIntegration = async (req: AuthRequest, res: Response): Promise<any> => {
    try {
        const { apiKey, apiSecret, webhookSecret, restaurantIdOnPlatform, storeId, status, autoAccept, prepTimeMinutes, isActive, whatsappConfig } = req.body;
        const updateData: any = {};

        const trimmedApiKey = trimIfString(apiKey);
        const trimmedApiSecret = trimIfString(apiSecret);
        const trimmedWebhookSecret = trimIfString(webhookSecret);
        const trimmedRestId = trimIfString(restaurantIdOnPlatform);
        const trimmedStoreId = trimIfString(storeId);

        if (trimmedApiKey) updateData.apiKey = trimmedApiKey;
        if (trimmedApiSecret) updateData.apiSecret = trimmedApiSecret;
        if (trimmedWebhookSecret) updateData.webhookSecret = trimmedWebhookSecret;
        if (trimmedRestId) updateData.restaurantIdOnPlatform = trimmedRestId;
        else if (trimmedApiKey) updateData.restaurantIdOnPlatform = trimmedApiKey;
        if (trimmedStoreId !== undefined) updateData.storeId = trimmedStoreId;
        if (status !== undefined && ['ACTIVE', 'PAUSED', 'ERROR'].includes(status)) updateData.status = status;
        if (autoAccept !== undefined) updateData.autoAccept = autoAccept;
        if (prepTimeMinutes !== undefined) updateData.prepTimeMinutes = prepTimeMinutes;
        if (isActive !== undefined) updateData.isActive = isActive;
        if (whatsappConfig !== undefined) updateData.whatsappConfig = whatsappConfig;

        const integration = await Integration.findOneAndUpdate(
            { _id: req.params.id, restaurantId: req.user!.restaurantId },
            { $set: updateData },
            { new: true }
        ).select('-webhookSecret -apiSecret').populate('branchId', 'name');

        if (!integration) return res.status(404).json({ error: 'Not found' });

        if (integration.platform === 'LOOMIFLOW' && (trimmedApiKey || trimmedApiSecret)) {
            resetLoomiFlowCircuitBreaker();
        }

        return res.json(integration);
    } catch (error) {
        return res.status(500).json({ error: 'Server error' });
    }
};

export const deleteIntegration = async (req: AuthRequest, res: Response): Promise<any> => {
    try {
        const integration = await Integration.findOneAndDelete({
            _id: req.params.id,
            restaurantId: req.user!.restaurantId
        });
        if (!integration) {
            return res.status(404).json({ error: 'Integration not found' });
        }
        if (integration.platform === 'LOOMIFLOW') {
            resetLoomiFlowCircuitBreaker();
        }
        return res.json({ message: 'Integration removed successfully' });
    } catch (error) {
        console.error('deleteIntegration error:', error);
        return res.status(500).json({ error: 'Server error' });
    }
};

// Operations API
export const toggleIntegrationStatus = async (req: AuthRequest, res: Response): Promise<any> => {
    try {
        const { status } = req.body; // ACTIVE or PAUSED
        const integration = await Integration.findOneAndUpdate(
            { _id: req.params.id, restaurantId: req.user!.restaurantId },
            { status },
            { new: true }
        );
        if (!integration) return res.status(404).json({ error: 'Not found' });

        // In reality, this should trigger an API call to Zomato/Swiggy to turn off restaurant
        if (status === 'PAUSED') {
            console.log(`[EXTERNAL] Sent pause branch signal for platform ${integration.platform}`);
        } else {
            console.log(`[EXTERNAL] Sent resume branch signal for platform ${integration.platform}`);
        }

        return res.json(integration);
    } catch (err) {
        return res.status(500).json({ error: 'Server error' });
    }
};

// Financial Reconciliation
export const getReconciliationReport = async (req: AuthRequest, res: Response): Promise<any> => {
    try {
        const { month, year, branchId } = req.query;

        // Default to current month if not provided
        const targetDate = new Date();
        const m = month ? parseInt(month as string) - 1 : targetDate.getMonth();
        const y = year ? parseInt(year as string) : targetDate.getFullYear();

        const startDate = new Date(y, m, 1);
        const endDate = new Date(y, m + 1, 0, 23, 59, 59);

        const matchStage: any = {
            restaurantId: new mongoose.Types.ObjectId(req.user!.restaurantId),
            createdAt: { $gte: startDate, $lte: endDate },
            deliveryPlatform: { $in: ['ZOMATO', 'SWIGGY', 'ONDC'] }
        };

        if (branchId) {
            matchStage.branchId = new mongoose.Types.ObjectId(branchId as string);
        }

        const report = await Order.aggregate([
            { $match: matchStage },
            {
                $group: {
                    _id: "$deliveryPlatform",
                    totalOrders: { $sum: 1 },
                    grossRevenue: { $sum: "$totalAmountINR" },
                    totalCommissionEstimated: { $sum: "$commissionEstimated" }
                }
            },
            {
                $project: {
                    platform: "$_id",
                    totalOrders: 1,
                    grossRevenue: 1,
                    totalCommissionEstimated: 1,
                    netPayoutEstimated: { $subtract: ["$grossRevenue", "$totalCommissionEstimated"] }
                }
            }
        ]);

        return res.json({
            period: { month: m + 1, year: y },
            report
        });
    } catch (error) {
        console.error('Reconciliation error:', error);
        return res.status(500).json({ error: 'Server error' });
    }
};

export const getWhatsappTemplates = async (req: AuthRequest, res: Response): Promise<any> => {
    try {
        const integration = await Integration.findOne({ _id: req.params.id, restaurantId: req.user!.restaurantId });
        if (!integration || integration.platform !== 'LOOMIFLOW') {
            return res.status(404).json({ error: 'LoomiFlow integration not found' });
        }
        
        // Use integration API keys, or fallback to environment variables
        const apiKey = integration.apiKey || process.env.LOOMIFLOW_API_KEY;
        const apiSecret = integration.apiSecret || process.env.LOOMIFLOW_API_SECRET;
        
        if (!apiKey || !apiSecret) {
            return res.status(400).json({ error: 'LoomiFlow credentials not configured' });
        }
        
        const templates = await fetchLoomiFlowTemplates(apiKey, apiSecret);
        if (!templates || templates.success === false) {
            return res.status(400).json({ error: templates?.error || 'Failed to fetch LoomiFlow templates' });
        }
        return res.json(templates);
    } catch (error: any) {
        console.error('getWhatsappTemplates error:', error);
        return res.status(500).json({ error: 'Server error fetching templates' });
    }
};
