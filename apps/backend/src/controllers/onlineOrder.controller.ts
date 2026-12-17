import { Request, Response } from 'express';
import crypto from 'crypto';
import mongoose from 'mongoose';
import { Order } from '../models/Order';
import { KOT } from '../models/KOT';
import { Table } from '../models/Table';
import { Customer } from '../models/Customer';
import { Branch } from '../models/Branch';
import { MenuItem } from '../models/MenuItem';
import { razorpay } from '../config/razorpay';
import { sendOrderConfirmationWA } from '../services/whatsappService';
import { emitToRoom } from '../utils/socket';
import { verifyHmacSignature } from '../utils/security';
import { clearAnalyticsCache } from './analytics.controller';
import jwt from 'jsonwebtoken';
import {
    commit as commitLoyalty,
    evaluate as evaluateLoyalty,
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

export const lookupCustomerForOnlineOrder = async (req: Request, res: Response) => {
    try {
        const { restaurantId, phone } = req.params;
        if (!mongoose.Types.ObjectId.isValid(restaurantId) || !/^[6-9]\d{9}$/.test(phone)) {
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
        const { restaurantId, tableId, items, customerName, customerPhone, pickupTime, paymentMode, redeemPoints, couponCode, voucherCode } = req.body;

        if (!mongoose.Types.ObjectId.isValid(restaurantId)) {
            return res.status(400).json({ error: 'Invalid restaurantId' });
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
            const table = await Table.findOne({ _id: tableId, restaurantId });
            if (!table) {
                return res.status(404).json({ error: 'Table not found for this restaurant' });
            }
            resolvedTableNumber = table.number;
            branchId = table.branchId;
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

                return res.status(200).json({ orderId: existingOrder._id, message: 'Added to existing table order.' });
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
        const preGeneratedOrderId = new mongoose.Types.ObjectId();

        if (paymentMode === 'RAZORPAY' && (requestedRedeemPoints > 0 || requestedCouponStr || requestedVoucherStr)) {
            const auth = req.headers.authorization?.split(' ')[1];
            const JWT_SECRET = process.env.JWT_SECRET;
            let decoded: any = null;
            if (auth && JWT_SECRET) {
                try {
                    decoded = jwt.verify(auth, JWT_SECRET);
                } catch {
                    if (requestedRedeemPoints > 0 || requestedVoucherStr) {
                        return res.status(401).json({ error: 'Invalid customer token' });
                    }
                }
            }
            if (requestedRedeemPoints > 0 || requestedVoucherStr) {
                if (!decoded?.customerId || String(decoded.restaurantId) !== String(restaurantId)) {
                    return res.status(401).json({ error: 'Customer authentication required to redeem points or vouchers' });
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
                    return res.status(400).json({ error: holdRes.error });
                }
                scheduleHoldExpiry(
                    holdRes.hold._id.toString(),
                    restaurantId.toString(),
                    preGeneratedOrderId.toString(),
                    HOLD_TTL_MS
                );
            } else if (reservedCoupon) {
                scheduleHoldExpiry(
                    `coupon-${preGeneratedOrderId.toString()}`,
                    restaurantId.toString(),
                    preGeneratedOrderId.toString(),
                    HOLD_TTL_MS
                );
            } else if (reservedVoucher) {
                scheduleHoldExpiry(
                    `voucher-${preGeneratedOrderId.toString()}`,
                    restaurantId.toString(),
                    preGeneratedOrderId.toString(),
                    HOLD_TTL_MS
                );
            }
        } else if (requestedRedeemPoints > 0) {
            return res.status(400).json({ error: 'Points redemption is only available for Razorpay online payments' });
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
            paymentStatus: paymentMode === 'PAY_AT_COUNTER' ? 'PENDING' : 'AWAITING_PAYMENT',
            items: sanitizedItems,
            totalAmountINR,
            ...(paymentMode !== 'RAZORPAY' && requestedCouponStr ? { requestedCouponCode: requestedCouponStr } : {}),
            ...(paymentMode !== 'RAZORPAY' && requestedVoucherStr ? { requestedVoucherCode: requestedVoucherStr } : {}),
            status: 'OPEN'
        });

        try {
            await newOrder.save();
        } catch (saveErr) {
            if (heldRedeemPoints > 0) {
                await releaseHoldForOrder({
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
        }

        if (paymentMode === 'RAZORPAY' && razorpay) {
            const payableINR = Math.max(
                0,
                +(totalAmountINR - couponDiscountINR - voucherDiscountINR - loyaltyDiscountINR).toFixed(2)
            );
            // Create Razorpay order with order_id in notes for webhook correlation
            const options = {
                amount: Math.round(payableINR * 100), // paise
                currency: 'INR',
                receipt: newOrder._id.toString(),
                notes: {
                    order_id: newOrder._id.toString(),
                    restaurant_id: restaurantId.toString(),
                },
            };
            const rpOrder = await razorpay.orders.create(options);

            return res.status(200).json({
                orderId: newOrder._id,
                razorpayOrderId: rpOrder.id,
                amount: options.amount,
                loyaltyDiscountINR,
                redeemedPoints: heldRedeemPoints,
                couponDiscountINR,
                voucherDiscountINR,
            });
        }

        // Pay at counter
        if (paymentMode === 'PAY_AT_COUNTER') {
            // Create KOT instantly
            await createKOTForOnlineOrder(newOrder);
            return res.status(200).json({ orderId: newOrder._id, message: 'Order created, pay at counter.' });
        }

        return res.status(500).json({ error: 'Invalid payment mode or Razorpay not configured' });

    } catch (error) {
        console.error('Create Online Order Error:', error);
        res.status(500).json({ error: 'Internal Server Error' });
    }
};

export const verifyPaymentWebhook = async (req: Request, res: Response) => {
    try {
        const secret = process.env.RAZORPAY_WEBHOOK_SECRET;
        if (!secret) {
            return res.status(500).json({ error: 'Razorpay webhook secret not configured' });
        }

        // Validate signature using raw request body and safe timing-equal check
        const rawPayload = (req as any).rawBody || JSON.stringify(req.body);
        const signature = req.headers['x-razorpay-signature'] as string | undefined;

        if (!verifyHmacSignature(rawPayload, signature, secret, 'hex')) {
            return res.status(401).json({ error: 'Invalid Signature' });
        }

        // signature is valid
        const event = req.body.event;

        if (event === 'payment.captured') {
            const paymentEntity = req.body.payload.payment.entity;
            // In razorpay order response, we stored our orderId in 'notes' or we correlate via razorpay order ID.
            // Easiest is to lookup via Razorpay order ID if we saved it, but here we can just assume 
            // the order ID is passed in notes.order_id for this setup.
            const orderId = paymentEntity.notes?.order_id;

            if (!orderId) {
                return res.status(400).json({ error: 'Missing order_id in notes' });
            }

            const order = await Order.findById(orderId);
            if (!order) {
                return res.status(404).json({ error: 'Order not found' });
            }

            order.paymentStatus = 'PAID';
            await order.save();
            await clearAnalyticsCache(order.restaurantId);

            // Capture any active/expired loyalty hold, reserved coupon, and reserved voucher idempotently
            let holdDiscountINR = 0;
            let couponDiscountINR = 0;
            let voucherDiscountINR = 0;
            try {
                const settings = await getOrInitSettings(order.restaurantId.toString());
                const [captureRes, couponCapRes, voucherCapRes] = await Promise.all([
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
            } catch (captureErr) {
                console.error('[Loyalty] Hold/coupon/voucher capture failed (non-fatal to webhook):', captureErr);
            }

            // Credit spend, visit & idempotent loyalty points upon Razorpay payment confirmation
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
                        at: new Date(),
                        skipRedemption: true,
                    });
                } catch (loyaltyErr) {
                    console.error('[Loyalty] Online payment loyalty update failed:', loyaltyErr);
                }
            }

            // Create KOT to send to Kitchen
            await createKOTForOnlineOrder(order);

            // Send WhatsApp confirmation
            if (order.customerPhone) {
                // Assume 30 min prep
                await sendOrderConfirmationWA(order.customerPhone, order._id.toString(), 30);
            }

            return res.status(200).json({ status: 'ok' });
        }

        if (event === 'payment.failed') {
            const paymentEntity = req.body.payload?.payment?.entity;
            const orderId = paymentEntity?.notes?.order_id;
            if (orderId && mongoose.Types.ObjectId.isValid(orderId)) {
                const order = await Order.findById(orderId);
                if (order) {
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
                    ]);
                }
            }
            return res.status(200).json({ status: 'failed_handled' });
        }

        return res.status(200).json({ status: 'ignored' });
    } catch (error) {
        console.error('Razorpay Webhook Error:', error);
        res.status(500).json({ error: 'Internal Server Error' });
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
        // Exclude customer PII from unauthenticated table status lookups
        const order = await Order.findOne({ tableId, status: { $in: ['OPEN', 'BILLED'] } })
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
        const table = await Table.findById(tableId).select('_id restaurantId branchId number capacity status');
        if (!table) {
            return res.status(404).json({ message: 'Table not found' });
        }
        res.status(200).json(table);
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
        if (!['OPEN', 'BILLED'].includes(order.status) || order.paymentStatus === 'PAID') {
            return res.status(400).json({ error: 'Order is already paid or closed' });
        }
        
        if (!razorpay) return res.status(500).json({ error: 'Razorpay not configured' });
        
        const options = {
            amount: Math.round(order.totalAmountINR * 100), // paise
            currency: 'INR',
            receipt: order._id.toString(),
            notes: {
                order_id: order._id.toString(),
                restaurant_id: order.restaurantId.toString(),
            },
        };
        const rpOrder = await razorpay.orders.create(options);
        
        res.status(200).json({
            orderId: order._id,
            razorpayOrderId: rpOrder.id,
            amount: options.amount
        });
    } catch (error) {
        console.error('payOnlineOrder Error:', error);
        res.status(500).json({ error: 'Internal Server Error' });
    }
};

export const getOrderStatus = async (req: Request, res: Response) => {
    try {
        const { orderId } = req.params;
        const order = await Order.findById(orderId).select('status paymentStatus restaurantId');
        
        if (!order) {
            return res.status(404).json({ error: 'Order not found' });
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
