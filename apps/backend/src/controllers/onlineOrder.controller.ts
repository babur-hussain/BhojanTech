import { Request, Response } from 'express';
import crypto from 'crypto';
import mongoose from 'mongoose';
import { Order } from '../models/Order';
import { resolveOutletContext } from '../utils/outletContext';
import { KOT } from '../models/KOT';
import { Table } from '../models/Table';
import { Customer } from '../models/Customer';
import { Branch } from '../models/Branch';
import { MenuItem } from '../models/MenuItem';
import { razorpay } from '../config/razorpay';
import {
    createStripeCheckoutSession,
    isStripeConfigured,
    verifyStripeWebhookSignature,
} from '../services/paymentGateway';
import { sendOrderConfirmationWA } from '../services/whatsappService';
import { emitToRoom } from '../utils/socket';
import {
    verifyHmacSignature,
    verifyTableQrSignature,
    mintTableSessionToken,
    verifyTableSessionToken,
    mintOrderSessionToken,
    verifyOrderSessionToken,
    TableSessionTokenPayload,
} from '../utils/security';
import { webhookDuration, webhookOutcomesCounter } from '../utils/metrics';
import {
    handleRazorpayRefundOrDisputeWebhook,
    RAZORPAY_DISPUTE_EVENTS,
    RAZORPAY_REFUND_EVENTS,
} from '../services/razorpayDisputeService';
import { clearAnalyticsCache } from './analytics.controller';
import jwt from 'jsonwebtoken';
import {
    commit as commitLoyalty,
    getOrInitSettings,
} from '../services/loyaltyEngine';
import {
    captureHoldForOrder,
    createOrReplaceHold,
    HOLD_TTL_MS,
    releaseHoldForOrder,
} from '../services/loyaltyEngine/holds';
import { scheduleHoldExpiry } from '../services/loyaltyEngine/events';
import { LoyaltyHold } from '../models/LoyaltyHold';
import { LoyaltyTransaction } from '../models/LoyaltyTransaction';
import {
    captureReservedCoupon,
    releaseOrReverseCoupon,
    reserveOrCommitCoupon,
    resolveAndEvaluateCoupon,
} from '../services/couponEngine';
import {
    captureReservedVoucher,
    releaseOrReverseVoucher,
    reserveOrCommitVoucher,
    resolveAndEvaluateVoucher,
} from '../services/rewardEngine';
import { computeDiscountPipeline } from '../services/discountPipeline';
import { AppError } from '../utils/AppError';
import { runInTransaction } from '../utils/transaction';
import { Wallet } from '../models/Wallet';
import {
    activateGiftCardFromWebhook,
    captureHold as captureWalletHold,
    computeWalletBalances,
    failGiftCardFromWebhook,
    fromMinorUnits,
    getOrInitWalletSettings,
    holdForOrder as holdWalletForOrder,
    inrToPaise,
    paiseToInr,
    releaseHold as releaseWalletHold,
    spend as spendFromWallet,
    spendReversal as reverseWalletSpend,
    toMinorUnits,
    topupConfirmFromWebhook,
    topupFailFromWebhook,
    WALLET_HOLD_TTL_MS,
} from '../services/walletService';

function isOnlineGatewayMode(mode?: string): boolean {
    return mode === 'RAZORPAY' || mode === 'STRIPE' || mode === 'ONLINE';
}

function sanitizeOrderReturnBase(url?: string): string {
    const fallback = (process.env.CUSTOMER_WEB_URL || process.env.FRONTEND_URL || 'https://bhojantech.lfvs.in').replace(/\/+$/, '');
    if (!url) return fallback;
    try {
        const parsed = new URL(url);
        if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
            return `${parsed.protocol}//${parsed.host}`;
        }
    } catch { /* ignore */ }
    return fallback;
}

function pickOrderGateway(
    requestedMode: string | undefined,
    activeGateway: 'RAZORPAY' | 'STRIPE'
): 'RAZORPAY' | 'STRIPE' {
    if (requestedMode === 'STRIPE' && isStripeConfigured()) return 'STRIPE';
    return activeGateway;
}

async function finalizePaidOnlineOrder(
    order: any,
    paymentMeta: {
        gateway: 'RAZORPAY' | 'STRIPE';
        razorpayPaymentId?: string;
        razorpayOrderId?: string;
        stripeSessionId?: string;
        stripePaymentIntentId?: string;
    }
): Promise<void> {
    if (order.paymentStatus === 'PAID') return;

    order.paymentStatus = 'PAID';
    order.paymentGateway = paymentMeta.gateway;
    if (paymentMeta.razorpayPaymentId && !order.razorpayPaymentId) {
        order.razorpayPaymentId = paymentMeta.razorpayPaymentId;
    }
    if (paymentMeta.razorpayOrderId && !order.razorpayOrderId) {
        order.razorpayOrderId = paymentMeta.razorpayOrderId;
    }
    if (paymentMeta.stripeSessionId && !order.stripeSessionId) {
        order.stripeSessionId = paymentMeta.stripeSessionId;
    }
    if (paymentMeta.stripePaymentIntentId && !order.stripePaymentIntentId) {
        order.stripePaymentIntentId = paymentMeta.stripePaymentIntentId;
    }

    let holdDiscountINR = 0;
    let couponDiscountINR = 0;
    let voucherDiscountINR = 0;
    let walletPaidINR = order.walletPaidINR || 0;
    try {
        const [settings, outletCtx] = await Promise.all([
            getOrInitSettings(order.restaurantId.toString()),
            resolveOutletContext(order.restaurantId.toString(), order.branchId ? order.branchId.toString() : null),
        ]);
        const [captureRes, couponCapRes, voucherCapRes, walletCapRes] = await Promise.all([
            captureHoldForOrder({
                restaurantId: order.restaurantId,
                orderId: order._id,
                pointsPerRupeeRedemption: settings.pointsPerRupeeRedemption,
                expiryMonths: settings.expiryMonths,
            }),
            captureReservedCoupon({
                restaurantId: order.restaurantId,
                orderId: order._id,
            }),
            captureReservedVoucher({
                restaurantId: order.restaurantId,
                orderId: order._id,
            }),
            captureWalletHold({
                restaurantId: order.restaurantId,
                orderId: order._id,
            }),
        ]);
        if (captureRes.captured) {
            const holdDoc = await LoyaltyHold.findOne({
                restaurantId: order.restaurantId,
                orderId: order._id,
            })
                .select('discountINR')
                .lean();
            holdDiscountINR = holdDoc?.discountINR || 0;
        }
        if (couponCapRes.captured) {
            couponDiscountINR = couponCapRes.discountINR || 0;
        }
        if (voucherCapRes.captured) {
            voucherDiscountINR = voucherCapRes.discountINR || 0;
        }
        if (walletCapRes.captured && walletCapRes.spentPaise > 0) {
            walletPaidINR = fromMinorUnits(walletCapRes.spentPaise, outletCtx.minorScale || 100);
            order.walletPaidINR = walletPaidINR;
        }
    } catch (captureErr) {
        console.error('[Loyalty] Hold/coupon/voucher/wallet capture failed (non-fatal to webhook):', captureErr);
    }

    await order.save();
    await clearAnalyticsCache(order.restaurantId);

    if (order.customerPhone && Number(order.totalAmountINR) > 0) {
        try {
            const menuIds = (order.items || [])
                .map((i: any) => i.menuItemId)
                .filter((id: any) => id && mongoose.Types.ObjectId.isValid(id));
            const menuDocs = menuIds.length > 0
                ? await MenuItem.find({ _id: { $in: menuIds } }).select('categoryId').lean()
                : [];
            const catMap = new Map(menuDocs.map((m: any) => [m._id.toString(), m.categoryId?.toString()]));

            const totalOnlineDiscounts = +(holdDiscountINR + couponDiscountINR + voucherDiscountINR).toFixed(2);
            const paidTotalINR = Math.max(0, +(Number(order.totalAmountINR) - totalOnlineDiscounts).toFixed(2));
            await commitLoyalty({
                restaurantId: order.restaurantId.toString(),
                branchId: order.branchId?.toString(),
                customer: { phone: order.customerPhone },
                customerName: order.customerName || 'Guest',
                orderId: order._id.toString(),
                channel: 'ONLINE',
                orderType: order.tableId ? 'DINE_IN' : 'DELIVERY',
                lines: (order.items || [])
                    .filter((i: any) => i.menuItemId && i.menuItemId.toString() !== '000000000000000000000000')
                    .map((i: any) => ({
                        menuItemId: i.menuItemId.toString(),
                        categoryId: catMap.get(i.menuItemId.toString()),
                        name: i.name,
                        quantity: i.quantity,
                        lineTotalINR: +(i.priceAtOrderTime * i.quantity).toFixed(2),
                    })),
                subtotalINR: Number(order.totalAmountINR),
                discountsINR: totalOnlineDiscounts,
                taxINR: 0,
                grandTotalINR: paidTotalINR,
                walletPaidINR,
                at: new Date(),
                skipRedemption: true,
            });
        } catch (loyaltyErr) {
            console.error('[Loyalty] Online payment loyalty update failed:', loyaltyErr);
        }
    }

    await createKOTForOnlineOrder(order);

    if (order.customerPhone) {
        await sendOrderConfirmationWA(order.customerPhone, order._id.toString(), 30).catch(() => {});
    }
}

async function handleFailedOnlineOrder(order: any): Promise<void> {
    if (!order) return;
    if (order.paymentStatus !== 'PAID') {
        order.paymentStatus = 'FAILED';
        await order.save();
    }
    await Promise.all([
        releaseHoldForOrder({
            restaurantId: order.restaurantId,
            orderId: order._id,
            newStatus: 'RELEASED',
        }).catch(() => {}),
        releaseOrReverseCoupon({
            restaurantId: order.restaurantId,
            orderId: order._id,
            reason: 'Payment failed',
            targetStatus: 'RELEASED',
        }).catch(() => {}),
        releaseOrReverseVoucher({
            restaurantId: order.restaurantId,
            orderId: order._id,
        }).catch(() => {}),
        releaseWalletHold({
            restaurantId: order.restaurantId,
            orderId: order._id,
            newStatus: 'RELEASED',
        }).catch(() => {}),
    ]);
}

async function verifyActiveTableSessionFromRequest(
    req: Request,
    expectedTableId?: string,
    expectedRestaurantId?: string
): Promise<{ decoded: TableSessionTokenPayload; table: any } | null> {
    const rawHeader = req.headers['x-table-token'];
    const rawToken =
        typeof rawHeader === 'string'
            ? rawHeader
            : Array.isArray(rawHeader)
              ? rawHeader[0]
              : typeof req.body?.tableSessionToken === 'string'
                ? req.body.tableSessionToken
                : undefined;

    const decoded = verifyTableSessionToken(rawToken);
    if (!decoded) return null;
    if (expectedTableId && String(decoded.tableId) !== String(expectedTableId)) return null;
    if (expectedRestaurantId && String(decoded.restaurantId) !== String(expectedRestaurantId)) return null;

    if (!mongoose.Types.ObjectId.isValid(decoded.tableId) || !mongoose.Types.ObjectId.isValid(decoded.restaurantId)) {
        return null;
    }

    const table = await Table.findOne({
        _id: decoded.tableId,
        restaurantId: decoded.restaurantId,
    })
        .select('_id restaurantId branchId number section capacity status qrVersion')
        .lean();

    if (!table) return null;
    if ((table.qrVersion ?? 1) !== decoded.qrVersion) return null;
    return { decoded, table };
}

async function authorizeOrderCustomerAccess(req: Request, order: any): Promise<boolean> {
    if (!order) return false;
    const orderIdStr = String(order._id);
    const restIdStr = String(order.restaurantId);

    // 1. Dine-in verified table session token matching this order's table
    if (order.tableId) {
        const tableSession = await verifyActiveTableSessionFromRequest(
            req,
            String(order.tableId),
            restIdStr
        );
        if (tableSession) return true;
    }

    // 2. Signed order capability token returned on order creation
    const rawOrderHeader = req.headers['x-order-token'];
    const rawOrderToken =
        typeof rawOrderHeader === 'string'
            ? rawOrderHeader
            : Array.isArray(rawOrderHeader)
              ? rawOrderHeader[0]
              : typeof req.query?.orderToken === 'string'
                ? req.query.orderToken
                : undefined;
    const decodedOrder = verifyOrderSessionToken(rawOrderToken);
    if (
        decodedOrder &&
        String(decodedOrder.orderId) === orderIdStr &&
        String(decodedOrder.restaurantId) === restIdStr
    ) {
        return true;
    }

    // 3. Authenticated customer JWT matching the customer phone/id on the order
    const authHeader = req.headers?.authorization?.split(' ')[1];
    const JWT_SECRET = process.env.JWT_SECRET;
    if (authHeader && JWT_SECRET) {
        try {
            const decoded: any = jwt.verify(authHeader, JWT_SECRET);
            if (decoded?.customerId && String(decoded.restaurantId) === restIdStr) {
                const customer = await Customer.findOne({
                    _id: decoded.customerId,
                    restaurantId: order.restaurantId,
                });
                if (
                    customer &&
                    order.customerPhone &&
                    customer.phone &&
                    String(customer.phone) === String(order.customerPhone)
                ) {
                    return true;
                }
            }
        } catch {
            // ignore invalid customer bearer token here
        }
    }

    return false;
}

export const verifyTableQrSession = async (req: Request, res: Response) => {
    try {
        const { restaurantId, tableId, v, sig } = req.body || {};
        if (
            typeof restaurantId !== 'string' ||
            typeof tableId !== 'string' ||
            !mongoose.Types.ObjectId.isValid(restaurantId) ||
            !mongoose.Types.ObjectId.isValid(tableId)
        ) {
            return res.status(400).json({
                error: 'Invalid restaurant or table link.',
                code: 'INVALID_TABLE_QR',
            });
        }

        const table = await Table.findOne({ _id: tableId, restaurantId })
            .select('_id restaurantId branchId number section capacity status qrVersion')
            .lean();
        if (!table) {
            return res.status(404).json({
                error: 'Table not found for this restaurant.',
                code: 'INVALID_TABLE_QR',
            });
        }

        const currentVersion = table.qrVersion ?? 1;
        const providedVersion = Number(v);
        if (
            !Number.isInteger(providedVersion) ||
            providedVersion !== currentVersion ||
            typeof sig !== 'string' ||
            !verifyTableQrSignature(restaurantId, tableId, providedVersion, sig)
        ) {
            return res.status(403).json({
                error: 'Invalid or tampered table QR link. Please scan the QR code on your table.',
                code: 'INVALID_TABLE_QR',
            });
        }

        const Restaurant = mongoose.model('Restaurant');
        const restaurant: any = await Restaurant.findById(restaurantId)
            .select('_id name logoUrl')
            .lean();

        const tableSessionToken = mintTableSessionToken({
            restaurantId: String(table.restaurantId),
            branchId: table.branchId ? String(table.branchId) : undefined,
            tableId: String(table._id),
            tableNumber: String(table.number),
            qrVersion: currentVersion,
        });

        return res.json({
            tableSessionToken,
            table: {
                _id: table._id,
                restaurantId: table.restaurantId,
                branchId: table.branchId,
                number: table.number,
                section: table.section || 'Main Hall',
                capacity: table.capacity,
                status: table.status,
            },
            restaurant: restaurant
                ? { _id: restaurant._id, name: restaurant.name, logoUrl: restaurant.logoUrl }
                : null,
        });
    } catch (error) {
        console.error('verifyTableQrSession Error:', error);
        return res.status(500).json({ error: 'Internal Server Error' });
    }
};

export const lookupCustomerForOnlineOrder = async (req: Request, res: Response) => {
    try {
        const { restaurantId, phone } = req.params;
        if (!mongoose.Types.ObjectId.isValid(restaurantId) || !/^(?:\+?[1-9]\d{6,14}|[6-9]\d{9})$/.test(phone)) {
            return res.status(400).json({ error: 'Invalid restaurantId or phone number' });
        }
        const customer = await Customer.findByPhone(restaurantId, phone);
        if (customer) {
            // Avoid leaking full PII to unauthenticated callers; return first initial/masked or first name only if needed
            const firstName = (customer.name || '').trim().split(/\s+/)[0] || 'Guest';
            const masked = firstName.length > 2
                ? `${firstName.slice(0, 2)}${'*'.repeat(firstName.length - 2)}`
                : firstName;
            return res.json({ exists: true, name: masked });
        }
        return res.json({ exists: false, name: null });
    } catch (error) {
        console.error('lookupCustomerForOnlineOrder Error:', error);
        return res.status(500).json({ error: 'Internal Server Error' });
    }
};

export const createOnlineOrder = async (req: Request, res: Response) => {
    try {
        const { restaurantId, tableId, items, customerName, customerPhone, pickupTime, paymentMode, redeemPoints, couponCode, voucherCode, walletAmountINR } = req.body;

        if (!mongoose.Types.ObjectId.isValid(restaurantId)) {
            return res.status(400).json({ error: 'Invalid restaurantId' });
        }
        if (!Array.isArray(items) || items.length === 0) {
            return res.status(400).json({ error: 'At least one item is required' });
        }

        // Server-side price validation: look up actual prices from DB (never fall back to client prices)
        const menuItemIds = items.map((item: any) => item.menuItemId).filter((id: string) => mongoose.Types.ObjectId.isValid(id));
        if (menuItemIds.length !== items.length) {
            return res.status(400).json({ error: 'All items must reference valid menu items' });
        }
        const menuItems = await MenuItem.find({ _id: { $in: menuItemIds }, restaurantId, isAvailable: true });

        const priceMap = new Map(menuItems.map((mi: any) => [mi._id.toString(), mi]));

        const sanitizedItems: any[] = [];
        for (const item of items) {
            const dbItem = priceMap.get(item.menuItemId);
            if (!dbItem || !dbItem.variants || dbItem.variants.length === 0) {
                return res.status(400).json({ error: `Menu item not found or unavailable: ${item.name || item.menuItemId}` });
            }
            const qty = Math.floor(Number(item.quantity));
            if (!Number.isFinite(qty) || qty < 1 || qty > 100) {
                return res.status(400).json({ error: `Invalid quantity for item ${dbItem.name}` });
            }
            const variant = dbItem.variants.find((v: any) => v.name === item.variantName) || dbItem.variants[0];
            const price = variant.specialPriceINR ?? variant.priceINR;

            sanitizedItems.push({
                _id: new mongoose.Types.ObjectId(),
                menuItemId: dbItem._id.toString(),
                categoryId: dbItem.categoryId?.toString() || dbItem._id.toString(),
                name: dbItem.name,
                variantName: variant.name,
                quantity: qty,
                priceAtOrderTime: price,
                notes: typeof item.notes === 'string' ? item.notes.slice(0, 500) : undefined,
                gstSlab: dbItem.gstSlab ?? 0,
                sentToKitchen: false,
            });
        }

        const totalAmountINR = +sanitizedItems.reduce((sum: number, item: any) => sum + (item.priceAtOrderTime * item.quantity), 0).toFixed(2);

        let resolvedTableNumber = undefined;
        let branchId = undefined;
        if (tableId) {
            if (!mongoose.Types.ObjectId.isValid(tableId)) {
                return res.status(400).json({ error: 'Invalid tableId' });
            }
            const verifiedSession = await verifyActiveTableSessionFromRequest(
                req,
                String(tableId),
                String(restaurantId)
            );
            if (!verifiedSession) {
                return res.status(403).json({
                    error: 'Table session is invalid or expired. Please scan the QR code on your table again.',
                    code: 'TABLE_SESSION_REQUIRED',
                });
            }
            resolvedTableNumber = verifiedSession.table.number;
            branchId = verifiedSession.table.branchId;
        }

        // If no tableId or table has no branchId, fallback to the first branch of the restaurant
        if (!branchId) {
            const firstBranch = await Branch.findOne({ restaurantId });
            if (firstBranch) {
                branchId = firstBranch._id;
            }
        }

        if (tableId && customerPhone) {
            // Find existing order for the SAME restaurant, table, and phone number
            const existingOrder = await Order.findOne({ restaurantId, tableId, status: 'OPEN', customerPhone });
            if (existingOrder) {
                const newOrderItemsCount = sanitizedItems.length;
                existingOrder.items.push(...sanitizedItems);
                existingOrder.totalAmountINR += totalAmountINR;
                await existingOrder.save();

                const newlyAddedItems = existingOrder.items.slice(-newOrderItemsCount);
                await createKOTForOnlineOrder(existingOrder, newlyAddedItems);
                await clearAnalyticsCache(restaurantId);

                const orderSessionToken = mintOrderSessionToken({
                    orderId: existingOrder._id.toString(),
                    restaurantId: String(restaurantId),
                    tableId: String(tableId),
                });
                return res.status(200).json({
                    orderId: existingOrder._id,
                    orderSessionToken,
                    message: 'Added to existing table order.',
                });
            }
        }

        const requestedRedeemPoints =
            typeof redeemPoints === 'number' && Number.isFinite(redeemPoints) && redeemPoints > 0
                ? Math.floor(redeemPoints)
                : 0;
        const requestedCouponStr =
            typeof couponCode === 'string' && couponCode.trim()
                ? couponCode.trim().toUpperCase()
                : '';
        const requestedVoucherStr =
            typeof voucherCode === 'string' && voucherCode.trim()
                ? voucherCode.trim().toUpperCase()
                : '';
        const requestedWalletINR =
            typeof walletAmountINR === 'number' && Number.isFinite(walletAmountINR) && walletAmountINR > 0
                ? +walletAmountINR.toFixed(2)
                : 0;

        if (requestedCouponStr && requestedVoucherStr) {
            return res.status(400).json({
                error: 'Only one coupon or voucher can be applied per order',
                code: 'OFFER_SLOT_EXCLUSIVE',
            });
        }

        let holdCustomerId: string | undefined;
        let loyaltyDiscountINR = 0;
        let heldRedeemPoints = 0;
        let couponDiscountINR = 0;
        let voucherDiscountINR = 0;
        let resolvedCouponRes: any = null;
        let resolvedVoucherRes: any = null;
        let reservedCoupon = false;
        let reservedVoucher = false;
        let walletHoldPaise = 0;
        let walletPayFullPaise = 0;
        let walletReserved = false;
        const preGeneratedOrderId = new mongoose.Types.ObjectId();

        const isOnlineImmediatePay = paymentMode === 'RAZORPAY' || paymentMode === 'WALLET';
        if (
            isOnlineImmediatePay &&
            (requestedRedeemPoints > 0 ||
                requestedCouponStr ||
                requestedVoucherStr ||
                requestedWalletINR > 0 ||
                paymentMode === 'WALLET')
        ) {
            const auth = req.headers?.authorization?.split(' ')[1];
            const JWT_SECRET = process.env.JWT_SECRET;
            let decoded: any = null;
            if (auth && JWT_SECRET) {
                try {
                    decoded = jwt.verify(auth, JWT_SECRET);
                } catch {
                    if (requestedRedeemPoints > 0 || requestedVoucherStr || requestedWalletINR > 0 || paymentMode === 'WALLET') {
                        return res.status(401).json({ error: 'Invalid customer token' });
                    }
                }
            }
            if (requestedRedeemPoints > 0 || requestedVoucherStr || requestedWalletINR > 0 || paymentMode === 'WALLET') {
                if (!decoded?.customerId || String(decoded.restaurantId) !== String(restaurantId)) {
                    return res.status(401).json({ error: 'Customer authentication required to redeem points, vouchers, or wallet' });
                }
            }
            if (decoded?.customerId && String(decoded.restaurantId) === String(restaurantId)) {
                holdCustomerId = String(decoded.customerId);
            }

            const evalLines = sanitizedItems
                .filter((i: any) => i.menuItemId)
                .map((i: any) => ({
                    menuItemId: i.menuItemId,
                    categoryId: i.categoryId,
                    name: i.name,
                    quantity: i.quantity,
                    lineTotalINR: +(i.priceAtOrderTime * i.quantity).toFixed(2),
                }));

            const now = new Date();
            if (requestedCouponStr) {
                resolvedCouponRes = await resolveAndEvaluateCoupon({
                    restaurantId: restaurantId.toString(),
                    code: requestedCouponStr,
                    orderContext: {
                        branchId: branchId?.toString(),
                        channel: 'ONLINE',
                        orderType: tableId ? 'DINE_IN' : 'DELIVERY',
                        subtotalINR: totalAmountINR,
                        lines: evalLines,
                    },
                    customerId: holdCustomerId,
                    customerPhone,
                    now,
                });
                if (!resolvedCouponRes.evaluation.eligible) {
                    return res.status(400).json({
                        error: resolvedCouponRes.evaluation.reasonMessage,
                        reasonCode: resolvedCouponRes.evaluation.reasonCode,
                    });
                }
            }

            if (requestedVoucherStr) {
                resolvedVoucherRes = await resolveAndEvaluateVoucher({
                    restaurantId: restaurantId.toString(),
                    code: requestedVoucherStr,
                    orderContext: {
                        channel: 'ONLINE',
                        orderType: tableId ? 'DINE_IN' : 'DELIVERY',
                        subtotalINR: totalAmountINR,
                        lines: evalLines,
                    },
                    customerId: holdCustomerId,
                    customerPhone,
                    now,
                });
                if (!resolvedVoucherRes.evaluation.eligible) {
                    return res.status(400).json({
                        error: resolvedVoucherRes.evaluation.reasonMessage,
                        reasonCode: resolvedVoucherRes.evaluation.reasonCode,
                        ...(resolvedVoucherRes.evaluation.suggestedAddition
                            ? { suggestedAddition: resolvedVoucherRes.evaluation.suggestedAddition }
                            : {}),
                    });
                }
            }

            const settings = await getOrInitSettings(restaurantId.toString());
            const customerDoc = holdCustomerId
                ? await Customer.findOne({ _id: holdCustomerId, restaurantId })
                      .select('loyaltyPoints heldPoints')
                      .lean()
                : null;
            const availableBalance = Math.max(
                0,
                (customerDoc?.loyaltyPoints || 0) - (customerDoc?.heldPoints || 0)
            );

            const pipeline = computeDiscountPipeline({
                subtotalINR: totalAmountINR,
                coupon: resolvedCouponRes
                    ? {
                          couponId: resolvedCouponRes.coupon?._id?.toString(),
                          code: resolvedCouponRes.resolvedCode,
                          name: resolvedCouponRes.coupon?.name,
                          type: resolvedCouponRes.coupon?.type,
                          evaluation: resolvedCouponRes.evaluation,
                          stacking: resolvedCouponRes.coupon?.stacking,
                      }
                    : null,
                voucher: resolvedVoucherRes?.voucher
                    ? {
                          voucherId: resolvedVoucherRes.voucher._id.toString(),
                          code: resolvedVoucherRes.resolvedCode,
                          name: resolvedVoucherRes.voucher.templateSnapshot?.name,
                          templateKind: resolvedVoucherRes.voucher.templateSnapshot?.kind,
                          evaluation: resolvedVoucherRes.evaluation,
                      }
                    : null,
                tierDiscountPercent: 0,
                applyTierDiscount: false,
                requestedRedeemPoints,
                customerAvailableBalance: availableBalance,
                customerExists: Boolean(customerDoc),
                loyaltySettings: settings,
                manualDiscountINR: 0,
            });

            if (requestedRedeemPoints > 0 && pipeline.redemptionError) {
                return res.status(400).json({
                    error: pipeline.redemptionError,
                    ...(pipeline.redemptionMaxAllowedPoints !== undefined
                        ? { maxAllowedPoints: pipeline.redemptionMaxAllowedPoints }
                        : {}),
                });
            }

            couponDiscountINR = pipeline.couponDiscountINR;
            voucherDiscountINR = pipeline.voucherDiscountINR;
            loyaltyDiscountINR = pipeline.pointsDiscountINR;
            heldRedeemPoints = pipeline.redeemedPoints;

            const payableAfterDiscountsINR = Math.max(
                0,
                +(totalAmountINR - couponDiscountINR - voucherDiscountINR - loyaltyDiscountINR).toFixed(2)
            );
            const payablePaise = inrToPaise(payableAfterDiscountsINR);

            if (paymentMode === 'WALLET' || requestedWalletINR > 0) {
                const walletOutletCtx = await resolveOutletContext(
                    restaurantId.toString(),
                    branchId ? branchId.toString() : null
                );
                const wScale = walletOutletCtx.minorScale || 100;
                const walletSettings = await getOrInitWalletSettings(restaurantId.toString());
                if (!walletSettings.walletEnabled) {
                    return res.status(400).json({ error: 'Store wallet is currently disabled', code: 'WALLET_DISABLED' });
                }
                if (
                    walletSettings.walletBranchRestriction &&
                    (!branchId || !(walletSettings.walletBranchIds || []).some((b: any) => b.toString() === branchId.toString()))
                ) {
                    return res.status(400).json({ error: 'Wallet redemption is not enabled for this branch', code: 'WALLET_BRANCH_RESTRICTED' });
                }
                const wDoc = await Wallet.findOne({ restaurantId, customerId: holdCustomerId }).lean();
                const wBal = wDoc ? computeWalletBalances(wDoc as any) : { available: 0 };
                if (wDoc?.status === 'FROZEN') {
                    return res.status(400).json({ error: 'Wallet is frozen and cannot be used', code: 'WALLET_FROZEN' });
                }

                const payableScaled = toMinorUnits(payableAfterDiscountsINR, wScale);
                if (paymentMode === 'WALLET') {
                    walletPayFullPaise = payableScaled;
                    if (walletPayFullPaise > wBal.available) {
                        return res.status(400).json({
                            error: `Insufficient wallet balance. Available ${walletOutletCtx.currencySymbol}${fromMinorUnits(wBal.available, wScale)}, required ${walletOutletCtx.currencySymbol}${payableAfterDiscountsINR}`,
                            code: 'INSUFFICIENT_WALLET_BALANCE',
                        });
                    }
                } else {
                    const reqWalletPaise = toMinorUnits(requestedWalletINR, wScale);
                    if (reqWalletPaise >= payableScaled) {
                        return res.status(400).json({
                            error: 'Wallet covers the full bill; please pay directly with Wallet instead of online split',
                            code: 'USE_FULL_WALLET',
                        });
                    }
                    const remPaise = payableScaled - reqWalletPaise;
                    const minSplitUnits = toMinorUnits(1, wScale);
                    if (remPaise > 0 && remPaise < minSplitUnits) {
                        return res.status(400).json({
                            error: `Remaining online payment must be at least ${walletOutletCtx.currencySymbol}1; adjust wallet amount or pay fully with Wallet`,
                            code: 'RAZORPAY_MIN_AMOUNT',
                        });
                    }
                    if (reqWalletPaise > wBal.available) {
                        return res.status(400).json({
                            error: 'Insufficient available wallet balance',
                            code: 'INSUFFICIENT_WALLET_BALANCE',
                        });
                    }
                    walletHoldPaise = reqWalletPaise;
                }
            }

            if (isOnlineGatewayMode(paymentMode)) {
                if (resolvedCouponRes?.coupon && couponDiscountINR > 0) {
                    await reserveOrCommitCoupon({
                        restaurantId,
                        coupon: resolvedCouponRes.coupon,
                        codeId: resolvedCouponRes.codeDoc?._id || null,
                        code: resolvedCouponRes.resolvedCode,
                        customerId: resolvedCouponRes.customerId || holdCustomerId || null,
                        orderId: preGeneratedOrderId,
                        channel: 'ONLINE',
                        discountINR: couponDiscountINR,
                        mode: 'RESERVE',
                        now,
                    });
                    reservedCoupon = true;
                }

                if (resolvedVoucherRes?.voucher && voucherDiscountINR > 0 && holdCustomerId) {
                    await reserveOrCommitVoucher({
                        restaurantId,
                        voucherId: resolvedVoucherRes.voucher._id,
                        customerId: holdCustomerId,
                        orderId: preGeneratedOrderId,
                        discountINR: voucherDiscountINR,
                        mode: 'RESERVE',
                        now,
                    });
                    reservedVoucher = true;
                }

                if (walletHoldPaise > 0 && holdCustomerId) {
                    try {
                        await holdWalletForOrder({
                            restaurantId,
                            customerId: holdCustomerId,
                            orderId: preGeneratedOrderId,
                            amountPaise: walletHoldPaise,
                            now,
                        });
                        walletReserved = true;
                    } catch (wErr: any) {
                        if (reservedCoupon) {
                            await releaseOrReverseCoupon({
                                restaurantId,
                                orderId: preGeneratedOrderId,
                                reason: 'Wallet hold placement failed',
                                targetStatus: 'RELEASED',
                            }).catch(() => {});
                        }
                        if (reservedVoucher) {
                            await releaseOrReverseVoucher({
                                restaurantId,
                                orderId: preGeneratedOrderId,
                            }).catch(() => {});
                        }
                        return res.status(wErr?.statusCode || 400).json({ error: wErr?.message || 'Wallet hold failed' });
                    }
                }

                if (heldRedeemPoints > 0 && holdCustomerId) {
                    const holdRes = await createOrReplaceHold({
                        restaurantId,
                        customerId: holdCustomerId,
                        orderId: preGeneratedOrderId,
                        points: heldRedeemPoints,
                        discountINR: loyaltyDiscountINR,
                    });
                    if ('error' in holdRes) {
                        if (reservedCoupon) {
                            await releaseOrReverseCoupon({
                                restaurantId,
                                orderId: preGeneratedOrderId,
                                reason: 'Hold placement failed',
                                targetStatus: 'RELEASED',
                            }).catch(() => {});
                        }
                        if (reservedVoucher) {
                            await releaseOrReverseVoucher({
                                restaurantId,
                                orderId: preGeneratedOrderId,
                            }).catch(() => {});
                        }
                        if (walletReserved) {
                            await releaseWalletHold({
                                restaurantId,
                                orderId: preGeneratedOrderId,
                                newStatus: 'RELEASED',
                            }).catch(() => {});
                        }
                        return res.status(400).json({ error: holdRes.error });
                    }
                    scheduleHoldExpiry(
                        holdRes.hold._id.toString(),
                        restaurantId.toString(),
                        preGeneratedOrderId.toString(),
                        HOLD_TTL_MS
                    );
                } else if (walletReserved || reservedCoupon || reservedVoucher) {
                    scheduleHoldExpiry(
                        `order-${preGeneratedOrderId.toString()}`,
                        restaurantId.toString(),
                        preGeneratedOrderId.toString(),
                        Math.min(HOLD_TTL_MS, WALLET_HOLD_TTL_MS)
                    );
                }
            }
        } else if (requestedRedeemPoints > 0 || requestedWalletINR > 0) {
            return res.status(400).json({ error: 'Points and wallet redemption are only available for online Razorpay/Wallet payments' });
        }

        const newOrder = new Order({
            _id: preGeneratedOrderId,
            restaurantId,
            branchId,
            tableId: tableId || undefined,
            tableNumber: resolvedTableNumber,
            isOnlineOrder: true,
            pickupTime,
            customerName,
            customerPhone,
            paymentMode,
            paymentStatus:
                paymentMode === 'WALLET'
                    ? 'PAID'
                    : paymentMode === 'PAY_AT_COUNTER'
                      ? 'PENDING'
                      : 'AWAITING_PAYMENT',
            items: sanitizedItems,
            totalAmountINR,
            walletPaidINR: paymentMode === 'WALLET' ? paiseToInr(walletPayFullPaise) : 0,
            walletHoldAmountINR: walletHoldPaise > 0 ? paiseToInr(walletHoldPaise) : 0,
            ...( !isOnlineGatewayMode(paymentMode) && paymentMode !== 'WALLET' && requestedCouponStr ? { requestedCouponCode: requestedCouponStr } : {}),
            ...( !isOnlineGatewayMode(paymentMode) && paymentMode !== 'WALLET' && requestedVoucherStr ? { requestedVoucherCode: requestedVoucherStr } : {}),
            status: 'OPEN'
        });

        try {
            if (paymentMode === 'WALLET') {
                await runInTransaction(async (session) => {
                    let standaloneWalletDebited = false;
                    let standaloneCouponCommitted = false;
                    let standaloneVoucherCommitted = false;

                    if (resolvedCouponRes?.coupon && couponDiscountINR > 0) {
                        const cRes = await reserveOrCommitCoupon({
                            restaurantId,
                            coupon: resolvedCouponRes.coupon,
                            codeId: resolvedCouponRes.codeDoc?._id || null,
                            code: resolvedCouponRes.resolvedCode,
                            customerId: resolvedCouponRes.customerId || holdCustomerId || null,
                            orderId: preGeneratedOrderId,
                            channel: 'ONLINE',
                            discountINR: couponDiscountINR,
                            mode: 'COMMIT',
                            session,
                        });
                        if (!session && !cRes.alreadyApplied) standaloneCouponCommitted = true;
                    }
                    if (resolvedVoucherRes?.voucher && voucherDiscountINR > 0 && holdCustomerId) {
                        const vRes = await reserveOrCommitVoucher({
                            restaurantId,
                            voucherId: resolvedVoucherRes.voucher._id,
                            customerId: holdCustomerId,
                            orderId: preGeneratedOrderId,
                            discountINR: voucherDiscountINR,
                            mode: 'COMMIT',
                            session,
                        });
                        if (!session && !vRes.alreadyApplied) standaloneVoucherCommitted = true;
                    }
                    if (walletPayFullPaise > 0 && holdCustomerId) {
                        const wSpend = await spendFromWallet({
                            restaurantId,
                            customerId: holdCustomerId,
                            amountPaise: walletPayFullPaise,
                            orderId: preGeneratedOrderId,
                            channel: 'ONLINE',
                            reason: 'Online full wallet checkout',
                            session,
                        });
                        if (!session && !wSpend.alreadyApplied) standaloneWalletDebited = true;
                    }
                    try {
                        await newOrder.save(session ? { session } : undefined);
                    } catch (saveTxErr) {
                        if (standaloneWalletDebited) {
                            await reverseWalletSpend({
                                restaurantId,
                                orderId: preGeneratedOrderId,
                                reason: 'Online order creation failed (standalone compensation)',
                                idempotencyKey: `walletcomp:${preGeneratedOrderId.toString()}`,
                            }).catch(() => {});
                        }
                        if (standaloneCouponCommitted) {
                            await releaseOrReverseCoupon({
                                restaurantId,
                                orderId: preGeneratedOrderId,
                                reason: 'Online order creation failed',
                                targetStatus: 'RELEASED',
                            }).catch(() => {});
                        }
                        if (standaloneVoucherCommitted) {
                            await releaseOrReverseVoucher({
                                restaurantId,
                                orderId: preGeneratedOrderId,
                            }).catch(() => {});
                        }
                        throw saveTxErr;
                    }
                });
            } else {
                await newOrder.save();
            }
        } catch (saveErr: any) {
            if (heldRedeemPoints > 0) {
                await releaseHoldForOrder({
                    restaurantId,
                    orderId: preGeneratedOrderId,
                    newStatus: 'RELEASED',
                }).catch(() => {});
            }
            if (walletReserved) {
                await releaseWalletHold({
                    restaurantId,
                    orderId: preGeneratedOrderId,
                    newStatus: 'RELEASED',
                }).catch(() => {});
            }
            if (reservedCoupon) {
                await releaseOrReverseCoupon({
                    restaurantId,
                    orderId: preGeneratedOrderId,
                    reason: 'Order creation failed',
                    targetStatus: 'RELEASED',
                }).catch(() => {});
            }
            if (reservedVoucher) {
                await releaseOrReverseVoucher({
                    restaurantId,
                    orderId: preGeneratedOrderId,
                }).catch(() => {});
            }
            if (saveErr instanceof AppError) {
                return res.status(saveErr.statusCode).json({ error: saveErr.message, code: saveErr.errorCode });
            }
            throw saveErr;
        }
        await clearAnalyticsCache(restaurantId);

        // Save/Update Customer profile without incrementing spend/visits yet (applied at payment confirmation)
        if (customerPhone) {
            let customer = await Customer.findByPhone(restaurantId, customerPhone);
            if (!customer) {
                let referralCode = crypto.randomBytes(4).toString('hex').toUpperCase();
                while (await Customer.findOne({ referralCode })) {
                    referralCode = crypto.randomBytes(4).toString('hex').toUpperCase();
                }
                customer = await Customer.create({
                    restaurantId,
                    phone: customerPhone,
                    name: customerName || 'Guest',
                    firstVisitDate: new Date(),
                    lastVisitDate: new Date(),
                    referralCode,
                    tier: 'BRONZE',
                    totalVisits: 0,
                    totalSpend: 0,
                    avgOrderValue: 0,
                });
            } else {
                if (customerName) customer.name = customerName;
                customer.lastVisitDate = new Date();
                await customer.save();
            }
            if (customer && req.body?.consent && typeof req.body.consent === 'object') {
                try {
                    const { recordConsentChangesBatch } = await import('../services/messaging');
                    if (req.body.consent.preferredLanguage === 'en' || req.body.consent.preferredLanguage === 'hi') {
                        customer.preferredLanguage = req.body.consent.preferredLanguage;
                        await customer.save();
                    }
                    await recordConsentChangesBatch({
                        restaurantId: restaurantId.toString(),
                        customer,
                        whatsappMarketing: req.body.consent.whatsappMarketing,
                        whatsappLoyaltyUpdates: req.body.consent.whatsappLoyaltyUpdates,
                        smsMarketing: req.body.consent.smsMarketing,
                        smsLoyaltyUpdates: req.body.consent.smsLoyaltyUpdates,
                        source: tableId ? 'QR_ORDER' : 'CUSTOMER_WEB',
                        onlyOnChange: true,
                    });
                } catch (consentErr) {
                    console.error('[Consent] Online order consent capture failed:', consentErr);
                }
            }
        }

        if (paymentMode === 'WALLET') {
            if (customerPhone && Number(totalAmountINR) > 0) {
                try {
                    const totalDiscounts = +(couponDiscountINR + voucherDiscountINR + loyaltyDiscountINR).toFixed(2);
                    const paidTotalINR = Math.max(0, +(totalAmountINR - totalDiscounts).toFixed(2));
                    await commitLoyalty({
                        restaurantId: restaurantId.toString(),
                        branchId: branchId?.toString(),
                        customer: { phone: customerPhone },
                        customerName: customerName || 'Guest',
                        orderId: newOrder._id.toString(),
                        channel: 'ONLINE',
                        orderType: tableId ? 'DINE_IN' : 'DELIVERY',
                        lines: sanitizedItems
                            .filter((i: any) => i.menuItemId)
                            .map((i: any) => ({
                                menuItemId: i.menuItemId,
                                categoryId: i.categoryId,
                                name: i.name,
                                quantity: i.quantity,
                                lineTotalINR: +(i.priceAtOrderTime * i.quantity).toFixed(2),
                            })),
                        subtotalINR: totalAmountINR,
                        discountsINR: totalDiscounts,
                        taxINR: 0,
                        grandTotalINR: paidTotalINR,
                        walletPaidINR: paiseToInr(walletPayFullPaise),
                        requestedRedeemPoints: heldRedeemPoints,
                        at: new Date(),
                        skipRedemption: heldRedeemPoints <= 0,
                    });
                } catch (loyaltyErr) {
                    console.error('[Loyalty] Wallet online order loyalty commit failed:', loyaltyErr);
                }
            }
            await createKOTForOnlineOrder(newOrder);
            if (customerPhone) {
                await sendOrderConfirmationWA(customerPhone, newOrder._id.toString(), 30).catch(() => {});
            }
            const orderSessionToken = mintOrderSessionToken({
                orderId: newOrder._id.toString(),
                restaurantId: String(restaurantId),
                tableId: tableId ? String(tableId) : undefined,
            });
            return res.status(200).json({
                orderId: newOrder._id,
                orderSessionToken,
                paymentMode: 'WALLET',
                walletPaidINR: paiseToInr(walletPayFullPaise),
                loyaltyDiscountINR,
                redeemedPoints: heldRedeemPoints,
                couponDiscountINR,
                voucherDiscountINR,
                message: 'Order paid via Store Wallet',
            });
        }

        if (isOnlineGatewayMode(paymentMode)) {
            const outletCtx = await resolveOutletContext(
                restaurantId.toString(),
                branchId ? branchId.toString() : null
            );
            const gateway = pickOrderGateway(paymentMode, outletCtx.activeOnlineGateway);
            const minorFactor = Math.pow(10, outletCtx.decimals);
            const walletHeldMajor = fromMinorUnits(walletHoldPaise, outletCtx.minorScale || 100);
            const payableINR = Math.max(
                0,
                +(totalAmountINR - couponDiscountINR - voucherDiscountINR - loyaltyDiscountINR - walletHeldMajor).toFixed(outletCtx.decimals)
            );
            const orderSessionToken = mintOrderSessionToken({
                orderId: newOrder._id.toString(),
                restaurantId: String(restaurantId),
                tableId: tableId ? String(tableId) : undefined,
            });

            if (gateway === 'STRIPE') {
                const base = sanitizeOrderReturnBase(req.body?.returnBaseUrl);
                const stripeSession = await createStripeCheckoutSession({
                    amountMajor: payableINR,
                    currencyCode: outletCtx.currencyCode,
                    productName: `Order #${newOrder._id.toString().slice(-6).toUpperCase()}`,
                    productDescription: `${sanitizedItems.length} item(s)`,
                    successUrl: `${base}/tracking/${newOrder._id.toString()}?payment=success`,
                    cancelUrl: `${base}/checkout?payment=cancelled&orderId=${newOrder._id.toString()}`,
                    clientReferenceId: newOrder._id.toString(),
                    metadata: {
                        kind: 'FOOD_ORDER',
                        order_id: newOrder._id.toString(),
                        restaurant_id: restaurantId.toString(),
                    },
                    idempotencyKey: `stripe:order:${newOrder._id.toString()}`,
                });
                await Order.updateOne(
                    { _id: newOrder._id },
                    { $set: { paymentGateway: 'STRIPE', stripeSessionId: stripeSession.id } }
                );
                return res.status(200).json({
                    orderId: newOrder._id,
                    orderSessionToken,
                    gateway: 'STRIPE',
                    checkoutUrl: stripeSession.url,
                    stripeSessionId: stripeSession.id,
                    amount: Math.round(payableINR * minorFactor),
                    currency: outletCtx.currencyCode,
                    walletPaidINR: walletHeldMajor,
                    loyaltyDiscountINR,
                    redeemedPoints: heldRedeemPoints,
                    couponDiscountINR,
                    voucherDiscountINR,
                });
            }

            if (razorpay) {
                const options = {
                    amount: Math.round(payableINR * minorFactor),
                    currency: outletCtx.currencyCode,
                    receipt: newOrder._id.toString(),
                    notes: {
                        kind: 'FOOD_ORDER',
                        order_id: newOrder._id.toString(),
                        restaurant_id: restaurantId.toString(),
                    },
                };
                const rpOrder = await razorpay.orders.create(options);
                await Order.updateOne(
                    { _id: newOrder._id },
                    { $set: { paymentGateway: 'RAZORPAY', razorpayOrderId: rpOrder.id } }
                );
                return res.status(200).json({
                    orderId: newOrder._id,
                    orderSessionToken,
                    gateway: 'RAZORPAY',
                    razorpayOrderId: rpOrder.id,
                    amount: options.amount,
                    currency: outletCtx.currencyCode,
                    walletPaidINR: walletHeldMajor,
                    loyaltyDiscountINR,
                    redeemedPoints: heldRedeemPoints,
                    couponDiscountINR,
                    voucherDiscountINR,
                });
            }
        }

        // Pay at counter
        if (paymentMode === 'PAY_AT_COUNTER') {
            // Create KOT instantly
            await createKOTForOnlineOrder(newOrder);
            const orderSessionToken = mintOrderSessionToken({
                orderId: newOrder._id.toString(),
                restaurantId: String(restaurantId),
                tableId: tableId ? String(tableId) : undefined,
            });
            return res.status(200).json({
                orderId: newOrder._id,
                orderSessionToken,
                message: 'Order created, pay at counter.',
            });
        }

        return res.status(500).json({ error: 'Invalid payment mode or Razorpay not configured' });

    } catch (error) {
        console.error('Create Online Order Error:', error);
        res.status(500).json({ error: 'Internal Server Error' });
    }
};

export const verifyPaymentWebhook = async (req: Request, res: Response) => {
    const startMs = Date.now();
    const recordWebhookMetric = (eventName: string, outcome: string) => {
        const ev = eventName || 'unknown';
        webhookOutcomesCounter.labels('razorpay', ev, outcome).inc();
        webhookDuration.labels('razorpay', ev).observe((Date.now() - startMs) / 1000);
    };
    try {
        const secret = process.env.RAZORPAY_WEBHOOK_SECRET;
        if (!secret) {
            recordWebhookMetric('unknown', 'misconfigured');
            return res.status(500).json({ error: 'Razorpay webhook secret not configured' });
        }

        // Validate signature using raw request body and safe timing-equal check
        const rawPayload = (req as any).rawBody || JSON.stringify(req.body);
        const signature = req.headers['x-razorpay-signature'] as string | undefined;

        if (!verifyHmacSignature(rawPayload, signature, secret, 'hex')) {
            recordWebhookMetric(String(req.body?.event || 'unknown'), 'invalid_signature');
            return res.status(401).json({ error: 'Invalid Signature' });
        }

        // signature is valid
        const event = req.body.event;
        const entityNotes = req.body.payload?.payment?.entity?.notes || {};

        // Dispatch external refund and dispute webhooks (topups, giftcards, online orders)
        if (RAZORPAY_REFUND_EVENTS.has(event) || RAZORPAY_DISPUTE_EVENTS.has(event)) {
            const outcome = await handleRazorpayRefundOrDisputeWebhook({
                event,
                payload: req.body.payload,
            });
            recordWebhookMetric(event, outcome.status || 'ok');
            return res.status(200).json(outcome);
        }

        // ─── Dispatch Wallet Top-ups & Gift Card Purchases before Food Orders ────
        if (entityNotes.kind === 'WALLET_TOPUP' && entityNotes.topup_id) {
            if (event === 'payment.captured') {
                const entity = req.body.payload.payment.entity;
                const r = await topupConfirmFromWebhook({
                    topupId: String(entityNotes.topup_id),
                    capturedAmountPaise: Number(entity.amount || 0),
                    razorpayPaymentId: entity.id,
                });
                return res.status(200).json({ status: 'ok', kind: 'WALLET_TOPUP', ...r });
            }
            if (event === 'payment.failed') {
                await topupFailFromWebhook(String(entityNotes.topup_id));
                return res.status(200).json({ status: 'failed_handled', kind: 'WALLET_TOPUP' });
            }
            return res.status(200).json({ status: 'ignored', kind: 'WALLET_TOPUP' });
        }

        if (entityNotes.kind === 'GIFTCARD_PURCHASE' && entityNotes.giftcard_id) {
            if (event === 'payment.captured') {
                const entity = req.body.payload.payment.entity;
                const r = await activateGiftCardFromWebhook({
                    giftCardId: String(entityNotes.giftcard_id),
                    capturedAmountPaise: Number(entity.amount || 0),
                    razorpayPaymentId: entity.id,
                });
                return res.status(200).json({ status: 'ok', kind: 'GIFTCARD_PURCHASE', ...r });
            }
            if (event === 'payment.failed') {
                await failGiftCardFromWebhook(String(entityNotes.giftcard_id));
                return res.status(200).json({ status: 'failed_handled', kind: 'GIFTCARD_PURCHASE' });
            }
            return res.status(200).json({ status: 'ignored', kind: 'GIFTCARD_PURCHASE' });
        }

        if (event === 'payment.captured') {
            const paymentEntity = req.body.payload.payment.entity;
            const orderId = paymentEntity.notes?.order_id;

            if (!orderId) {
                return res.status(400).json({ error: 'Missing order_id in notes' });
            }

            const order = await Order.findById(orderId);
            if (!order) {
                return res.status(404).json({ error: 'Order not found' });
            }

            await finalizePaidOnlineOrder(order, {
                gateway: 'RAZORPAY',
                razorpayPaymentId: paymentEntity.id ? String(paymentEntity.id) : undefined,
                razorpayOrderId: paymentEntity.order_id ? String(paymentEntity.order_id) : undefined,
            });

            return res.status(200).json({ status: 'ok' });
        }

        if (event === 'payment.failed') {
            const paymentEntity = req.body.payload?.payment?.entity;
            const orderId = paymentEntity?.notes?.order_id;
            const rzpOrderId = paymentEntity?.order_id;
            const order =
                orderId && mongoose.Types.ObjectId.isValid(orderId)
                    ? await Order.findById(orderId)
                    : rzpOrderId
                      ? await Order.findOne({ razorpayOrderId: rzpOrderId })
                      : null;
            await handleFailedOnlineOrder(order);
            return res.status(200).json({ status: 'failed_handled' });
        }

        recordWebhookMetric(String(event || 'unknown'), 'ignored');
        return res.status(200).json({ status: 'ignored' });
    } catch (error) {
        recordWebhookMetric(String(req.body?.event || 'unknown'), 'error');
        console.error('Razorpay Webhook Error:', error);
        res.status(500).json({ error: 'Internal Server Error' });
    }
};

export const verifyStripeWebhook = async (req: Request, res: Response) => {
    const startMs = Date.now();
    const recordWebhookMetric = (eventName: string, outcome: string) => {
        const ev = eventName || 'unknown';
        webhookOutcomesCounter.labels('stripe', ev, outcome).inc();
        webhookDuration.labels('stripe', ev).observe((Date.now() - startMs) / 1000);
    };
    try {
        const secret = process.env.STRIPE_WEBHOOK_SECRET;
        if (!secret) {
            recordWebhookMetric('unknown', 'misconfigured');
            return res.status(500).json({ error: 'Stripe webhook secret not configured' });
        }

        const rawPayload = (req as any).rawBody || JSON.stringify(req.body);
        const signature = req.headers['stripe-signature'] as string | undefined;

        if (!verifyStripeWebhookSignature(rawPayload, signature, secret)) {
            recordWebhookMetric(String(req.body?.type || 'unknown'), 'invalid_signature');
            return res.status(401).json({ error: 'Invalid Stripe Signature' });
        }

        const eventType = String(req.body?.type || '');
        const obj = req.body?.data?.object || {};
        const metadata = obj.metadata || {};

        if (eventType === 'checkout.session.completed' || eventType === 'payment_intent.succeeded') {
            const kind = String(metadata.kind || 'FOOD_ORDER');
            const stripePaymentIntentId =
                typeof obj.payment_intent === 'string'
                    ? obj.payment_intent
                    : typeof obj.id === 'string' && eventType === 'payment_intent.succeeded'
                      ? obj.id
                      : undefined;
            const capturedCurrencyCode = obj.currency ? String(obj.currency).toUpperCase() : undefined;
            const capturedAmount = Number(
                obj.amount_total ?? obj.amount_received ?? obj.amount ?? 0
            );

            if (kind === 'WALLET_TOPUP' && metadata.topup_id) {
                const r = await topupConfirmFromWebhook({
                    topupId: String(metadata.topup_id),
                    capturedAmountPaise: capturedAmount,
                    stripePaymentIntentId,
                    gateway: 'STRIPE',
                    currencyCode: capturedCurrencyCode,
                });
                recordWebhookMetric(eventType, 'ok');
                return res.status(200).json({ status: 'ok', kind: 'WALLET_TOPUP', ...r });
            }

            if (kind === 'GIFTCARD_PURCHASE' && metadata.giftcard_id) {
                const r = await activateGiftCardFromWebhook({
                    giftCardId: String(metadata.giftcard_id),
                    capturedAmountPaise: capturedAmount,
                    stripePaymentIntentId,
                    gateway: 'STRIPE',
                    currencyCode: capturedCurrencyCode,
                });
                recordWebhookMetric(eventType, 'ok');
                return res.status(200).json({ status: 'ok', kind: 'GIFTCARD_PURCHASE', ...r });
            }

            const orderId = metadata.order_id || obj.client_reference_id;
            const order =
                orderId && mongoose.Types.ObjectId.isValid(String(orderId))
                    ? await Order.findById(orderId)
                    : obj.id
                      ? await Order.findOne({ stripeSessionId: String(obj.id) })
                      : null;

            if (!order) {
                recordWebhookMetric(eventType, 'not_found');
                return res.status(404).json({ error: 'Order not found' });
            }

            await finalizePaidOnlineOrder(order, {
                gateway: 'STRIPE',
                stripeSessionId: eventType === 'checkout.session.completed' ? String(obj.id) : undefined,
                stripePaymentIntentId,
            });
            recordWebhookMetric(eventType, 'ok');
            return res.status(200).json({ status: 'ok' });
        }

        if (eventType === 'checkout.session.expired' || eventType === 'payment_intent.payment_failed') {
            const kind = String(metadata.kind || 'FOOD_ORDER');
            if (kind === 'WALLET_TOPUP' && metadata.topup_id) {
                await topupFailFromWebhook(String(metadata.topup_id));
                return res.status(200).json({ status: 'failed_handled', kind: 'WALLET_TOPUP' });
            }
            if (kind === 'GIFTCARD_PURCHASE' && metadata.giftcard_id) {
                await failGiftCardFromWebhook(String(metadata.giftcard_id));
                return res.status(200).json({ status: 'failed_handled', kind: 'GIFTCARD_PURCHASE' });
            }
            const orderId = metadata.order_id || obj.client_reference_id;
            const order =
                orderId && mongoose.Types.ObjectId.isValid(String(orderId))
                    ? await Order.findById(orderId)
                    : obj.id
                      ? await Order.findOne({ stripeSessionId: String(obj.id) })
                      : null;
            await handleFailedOnlineOrder(order);
            recordWebhookMetric(eventType, 'failed_handled');
            return res.status(200).json({ status: 'failed_handled' });
        }

        recordWebhookMetric(eventType || 'unknown', 'ignored');
        return res.status(200).json({ status: 'ignored' });
    } catch (error) {
        recordWebhookMetric(String(req.body?.type || 'unknown'), 'error');
        console.error('Stripe Webhook Error:', error);
        return res.status(500).json({ error: 'Internal Server Error' });
    }
};

const createKOTForOnlineOrder = async (order: any, specificItems?: any[]) => {
    const itemsToProcess = specificItems || order.items;
    const kotItems = itemsToProcess.map((item: any) => ({
        orderItemId: item._id,
        menuItemId: item.menuItemId,
        categoryId: item.categoryId || item.menuItemId, // Assuming category structure
        name: item.name,
        variantName: item.variantName,
        quantity: item.quantity,
        notes: item.notes,
        status: 'PENDING'
    }));

    const newKOT = new KOT({
        restaurantId: order.restaurantId,
        branchId: order.branchId,
        orderId: order._id,
        tableNumber: order.tableNumber,
        isOnlineOrder: true,
        customerName: order.customerName,
        items: kotItems,
        status: 'PENDING'
    });

    await newKOT.save();

    // Mark items as sent to kitchen
    if (order.items) {
        order.items.forEach((item: any) => {
            if (itemsToProcess.some((i: any) => i._id.toString() === item._id.toString())) {
                item.sentToKitchen = true;
            }
        });
        await order.save();
    }

    // Notify Kitchen via Socket.io
    const emitRoom = `restaurant_${order.restaurantId}_branch_${order.branchId}`;
    console.log(`[Socket Emit] Emitting kot_created to room: ${emitRoom}`);
    emitToRoom(emitRoom, 'kot_created', newKOT);
    emitToRoom(emitRoom, 'order_update', { type: 'KOT_SENT', order });
};

export const getLiveTableOrder = async (req: Request, res: Response) => {
    try {
        const { tableId } = req.params;
        if (!mongoose.Types.ObjectId.isValid(tableId)) {
            return res.status(400).json({ error: 'Invalid tableId' });
        }
        const verifiedSession = await verifyActiveTableSessionFromRequest(req, tableId);
        if (!verifiedSession) {
            return res.status(403).json({
                error: 'Unauthorized table access. Please scan the QR code on your table.',
                code: 'TABLE_SESSION_REQUIRED',
            });
        }
        // Exclude customer PII from table status lookups
        const order = await Order.findOne({
            tableId,
            restaurantId: verifiedSession.table.restaurantId,
            status: { $in: ['OPEN', 'BILLED'] },
        })
            .select('_id restaurantId branchId tableId tableNumber items status totalAmountINR paymentStatus createdAt updatedAt')
            .populate('items.menuItemId', 'name variants');
        if (!order) {
            return res.status(404).json({ message: 'No live order found for this table' });
        }
        res.status(200).json(order);
    } catch (error) {
        console.error('getLiveTableOrder Error:', error);
        res.status(500).json({ error: 'Internal Server Error' });
    }
};

export const getTableInfo = async (req: Request, res: Response) => {
    try {
        const { tableId } = req.params;
        if (!mongoose.Types.ObjectId.isValid(tableId)) {
            return res.status(400).json({ error: 'Invalid tableId' });
        }
        const verifiedSession = await verifyActiveTableSessionFromRequest(req, tableId);
        if (!verifiedSession) {
            return res.status(403).json({
                error: 'Unauthorized table access. Please scan the QR code on your table.',
                code: 'TABLE_SESSION_REQUIRED',
            });
        }
        const table = verifiedSession.table;
        res.status(200).json({
            _id: table._id,
            restaurantId: table.restaurantId,
            branchId: table.branchId,
            number: table.number,
            section: table.section || 'Main Hall',
            capacity: table.capacity,
            status: table.status,
        });
    } catch (error) {
        console.error('getTableInfo Error:', error);
        res.status(500).json({ error: 'Internal Server Error' });
    }
};

export const requestBill = async (req: Request, res: Response) => {
    try {
        const { orderId } = req.params;
        if (!mongoose.Types.ObjectId.isValid(orderId)) {
            return res.status(400).json({ error: 'Invalid orderId' });
        }
        const order = await Order.findById(orderId);
        if (!order) return res.status(404).json({ error: 'Order not found' });
        const allowed = await authorizeOrderCustomerAccess(req, order);
        if (!allowed) {
            return res.status(403).json({
                error: 'Forbidden: Scan the matching table QR code to manage this order.',
                code: 'ORDER_ACCESS_DENIED',
            });
        }
        if (order.status !== 'OPEN') {
            return res.status(400).json({ error: `Cannot request bill for order in ${order.status} state` });
        }
        
        order.status = 'BILLED';
        await order.save();
        await clearAnalyticsCache(order.restaurantId);
        
        // Notify Waiter via Socket.io
        emitToRoom(`restaurant_${order.restaurantId}_branch_${order.branchId}`, 'bill_requested', { tableNumber: order.tableNumber, orderId: order._id });
        emitToRoom(`restaurant_${order.restaurantId}_branch_${order.branchId}`, 'order_update', { type: 'BILL_REQUESTED', order });
        emitToRoom(`order_${order._id}`, 'order_update', { type: 'BILL_REQUESTED', order });
        
        res.status(200).json({ message: 'Bill requested successfully', orderId: order._id, status: order.status });
    } catch (error) {
        console.error('requestBill Error:', error);
        res.status(500).json({ error: 'Internal Server Error' });
    }
};

export const payOnlineOrder = async (req: Request, res: Response) => {
    try {
        const { orderId } = req.params;
        if (!mongoose.Types.ObjectId.isValid(orderId)) {
            return res.status(400).json({ error: 'Invalid orderId' });
        }
        const order = await Order.findById(orderId);
        if (!order) return res.status(404).json({ error: 'Order not found' });
        const allowed = await authorizeOrderCustomerAccess(req, order);
        if (!allowed) {
            return res.status(403).json({
                error: 'Forbidden: Scan the matching table QR code to pay for this order.',
                code: 'ORDER_ACCESS_DENIED',
            });
        }
        if (!['OPEN', 'BILLED'].includes(order.status) || order.paymentStatus === 'PAID') {
            return res.status(400).json({ error: 'Order is already paid or closed' });
        }
        
        const outletCtx = await resolveOutletContext(
            order.restaurantId.toString(),
            order.branchId ? order.branchId.toString() : null
        );
        const gateway = outletCtx.activeOnlineGateway;
        const minorFactor = Math.pow(10, outletCtx.decimals);

        if (gateway === 'STRIPE') {
            const base = sanitizeOrderReturnBase(req.body?.returnBaseUrl);
            const stripeSession = await createStripeCheckoutSession({
                amountMajor: Number(order.totalAmountINR),
                currencyCode: outletCtx.currencyCode,
                productName: `Table Bill #${order._id.toString().slice(-6).toUpperCase()}`,
                successUrl: `${base}/table-order?payment=success&orderId=${order._id.toString()}`,
                cancelUrl: `${base}/table-order?payment=cancelled&orderId=${order._id.toString()}`,
                clientReferenceId: order._id.toString(),
                metadata: {
                    kind: 'FOOD_ORDER',
                    order_id: order._id.toString(),
                    restaurant_id: order.restaurantId.toString(),
                },
                idempotencyKey: `stripe:tablepay:${order._id.toString()}`,
            });
            await Order.updateOne(
                { _id: order._id },
                { $set: { paymentGateway: 'STRIPE', stripeSessionId: stripeSession.id } }
            );
            return res.status(200).json({
                orderId: order._id,
                gateway: 'STRIPE',
                checkoutUrl: stripeSession.url,
                stripeSessionId: stripeSession.id,
                amount: Math.round(order.totalAmountINR * minorFactor),
                currency: outletCtx.currencyCode,
            });
        }

        if (!razorpay) return res.status(500).json({ error: 'Razorpay not configured' });

        const options = {
            amount: Math.round(order.totalAmountINR * minorFactor),
            currency: outletCtx.currencyCode,
            receipt: order._id.toString(),
            notes: {
                order_id: order._id.toString(),
                restaurant_id: order.restaurantId.toString(),
            },
        };
        const rpOrder = await razorpay.orders.create(options);

        return res.status(200).json({
            orderId: order._id,
            gateway: 'RAZORPAY',
            razorpayOrderId: rpOrder.id,
            amount: options.amount,
            currency: outletCtx.currencyCode,
        });
    } catch (error) {
        console.error('payOnlineOrder Error:', error);
        res.status(500).json({ error: 'Internal Server Error' });
    }
};

export const getOrderStatus = async (req: Request, res: Response) => {
    try {
        const { orderId } = req.params;
        if (!mongoose.Types.ObjectId.isValid(orderId)) {
            return res.status(400).json({ error: 'Invalid orderId' });
        }
        const order = await Order.findById(orderId).select('status paymentStatus restaurantId tableId customerPhone');
        
        if (!order) {
            return res.status(404).json({ error: 'Order not found' });
        }
        const allowed = await authorizeOrderCustomerAccess(req, order);
        if (!allowed) {
            return res.status(403).json({
                error: 'Forbidden: Unauthorized order status access.',
                code: 'ORDER_ACCESS_DENIED',
            });
        }

        let loyaltyPointsEarned = 0;
        if (order.paymentStatus === 'PAID') {
            const earnTx = await LoyaltyTransaction.findOne({
                orderId: order._id,
                restaurantId: order.restaurantId,
                type: { $in: ['EARNED', 'BONUS'] },
            })
                .select('points')
                .lean();
            loyaltyPointsEarned = earnTx?.points || 0;
        }

        return res.json({
            status: order.status,
            paymentStatus: order.paymentStatus,
            loyaltyPointsEarned,
        });
    } catch (error) {
        console.error('Error fetching order status:', error);
        return res.status(500).json({ error: 'Internal server error' });
    }
};
