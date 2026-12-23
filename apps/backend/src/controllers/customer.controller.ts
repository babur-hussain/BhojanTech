import { Response } from 'express';
import mongoose from 'mongoose';
import { Permission } from '@restaurant/types';
import { AuthRequest } from '../middleware/auth.middleware';
import { Customer, computePhoneHash, decryptCustomerList, decryptCustomerRecord, withEncryptedPhoneSelect } from '../models/Customer';
import { CustomerMetrics } from '../models/CustomerMetrics';
import { LoyaltyTransaction } from '../models/LoyaltyTransaction';
import { Order } from '../models/Order';
import { Wallet } from '../models/Wallet';
import { computeWalletBalances, getOrInitWalletSettings, paiseToInr } from '../services/walletService';
import { resolveSegment } from '../services/loyaltyService';
import { escapeRegex, maskPhoneNumber } from '../utils/security';
import { resolveBranchActivityRefs, resolveScopedBranchFilter } from '../utils/branchScope';
import { CustomerConsent } from '../models/CustomerConsent';
import { MessageSuppression } from '../models/MessageSuppression';
import { recordConsentChangesBatch, suppressPhone } from '../services/messaging';
import { getCustomerInsightsAndSuggestions } from '../services/insights/customerInsights';
import { getZonedDateParts, getZonedMonthISO, getZonedMonthRange, shiftZonedMonthISO } from '../utils/timezoneDate';
import { resolveOutletContext } from '../utils/outletContext';
import { z } from 'zod';
import { AppError } from '../utils/AppError';
import { anonymizeCustomerData, exportCustomerData } from '../services/dpdpService';

// ─── Lookup by phone (for billing screen) ────────────────────────────────────

export const lookupCustomerByPhone = async (req: AuthRequest, res: Response) => {
    try {
        const { phone } = req.params;
        const restaurantId = req.user!.restaurantId;

        const customer = await Customer.findByPhone(restaurantId, phone);
        if (!customer) return res.status(404).json({ found: false });

        // Get last order items for "Welcome back" message
        const lastOrder = await Order.findOne({ restaurantId, customerPhone: phone, status: 'PAID' })
            .sort({ createdAt: -1 })
            .select('items createdAt');

        const lastOrdered = lastOrder?.items.map((i) => i.name).join(', ') || '';
        const insightsPayload = await getCustomerInsightsAndSuggestions({
            restaurantId: String(restaurantId),
            customerId: customer._id.toString(),
        }).catch(() => ({ insights: null, suggestions: [] }));

        return res.json({
            found: true,
            customer: {
                _id: customer._id,
                name: customer.name,
                phone: customer.phone,
                tier: customer.tier,
                segment: customer.segment,
                loyaltyPoints: customer.loyaltyPoints,
                totalVisits: customer.totalVisits,
                totalSpend: customer.totalSpend,
                notes: customer.notes,
                birthdayMonth: customer.birthdayMonth,
                smsOptIn: customer.smsOptIn,
            },
            lastOrdered,
            lastVisitDate: customer.lastVisitDate,
            insights: insightsPayload.insights,
            suggestions: insightsPayload.suggestions,
        });
    } catch (err) {
        return res.status(500).json({ error: 'Server error' });
    }
};

// ─── List customers (CRM dashboard) ──────────────────────────────────────────

export const listCustomers = async (req: AuthRequest, res: Response) => {
    try {
        const scope = await resolveScopedBranchFilter(req);
        const refs = await resolveBranchActivityRefs(scope);
        const restaurantId = scope.restaurantId;
        const {
            q,
            segment,
            tier,
            rfmSegment,
            risk,
            consent,
            maskPhones,
            mode,
            includeInsights,
            limit: rawLimit = 50,
            cursor,
            sortBy = 'totalSpend',
            order = 'desc',
        } = req.query;
        const limit = Math.min(100, Math.max(1, Number(rawLimit) || 50));

        const filter: any = { restaurantId };
        if (segment) filter.segment = segment;
        if (tier) filter.tier = tier;

        const consentKey = typeof consent === 'string' ? consent.trim().toUpperCase() : '';
        if (consentKey === 'WA_MARKETING_GRANTED') {
            filter['consentState.WHATSAPP.MARKETING'] = 'GRANTED';
        } else if (consentKey === 'WA_MARKETING_WITHDRAWN') {
            filter['consentState.WHATSAPP.MARKETING'] = 'WITHDRAWN';
        } else if (consentKey === 'WA_LOYALTY_GRANTED') {
            filter['consentState.WHATSAPP.LOYALTY_UPDATES'] = 'GRANTED';
        } else if (consentKey === 'SMS_MARKETING_GRANTED') {
            filter['consentState.SMS.MARKETING'] = 'GRANTED';
        } else if (consentKey === 'NOT_RECORDED') {
            filter['consentState.WHATSAPP.MARKETING'] = { $exists: false };
        }

        let constrainedIds: mongoose.Types.ObjectId[] | null = refs ? refs.customerIds : null;

        const rfmStr = typeof rfmSegment === 'string' ? rfmSegment.trim() : '';
        const riskStr = typeof risk === 'string' ? risk.trim().toUpperCase() : '';
        if (rfmStr || (riskStr && ['LOW', 'MEDIUM', 'HIGH', 'LAPSED'].includes(riskStr))) {
            const metricsQuery: Record<string, any> = { restaurantId: scope.rid };
            if (rfmStr) metricsQuery['rfm.segment'] = rfmStr;
            if (riskStr && ['LOW', 'MEDIUM', 'HIGH', 'LAPSED'].includes(riskStr)) {
                metricsQuery['churn.level'] = riskStr;
            }
            if (constrainedIds !== null) {
                metricsQuery.customerId = { $in: constrainedIds };
            }
            const metricRows = await CustomerMetrics.find(metricsQuery).select('customerId').lean();
            constrainedIds = metricRows.map((m: any) => m.customerId);
        }

        if (constrainedIds !== null) {
            if (constrainedIds.length === 0) {
                return res.json({ customers: [], total: 0, nextCursor: null, hasMore: false });
            }
            filter._id = cursor
                ? { $in: constrainedIds, $lt: new mongoose.Types.ObjectId(String(cursor)) }
                : { $in: constrainedIds };
        } else if (cursor) {
            filter._id = { $lt: cursor };
        }

        const sortOrder = order === 'asc' ? 1 : -1;
        const sortField = ['totalSpend', 'totalVisits', 'lastVisitDate', 'loyaltyPoints'].includes(sortBy as string)
            ? (sortBy as string)
            : 'totalSpend';

        // If searching by query, check if it's numeric (phone search)
        const qStr = typeof q === 'string' ? q.trim() : '';
        const isPhoneSearch = qStr.length > 0 && /^\d+$/.test(qStr);

        if (qStr && !isPhoneSearch) {
            filter.name = { $regex: escapeRegex(qStr), $options: 'i' };
        }

        let customers;
        let total;
        let hasMore = false;

        if (isPhoneSearch) {
            // Use indexed blind hash for exact 10-digit search or last-4 index for >=4 digits
            let indexedMatches: any[] = [];
            if (qStr.length >= 10) {
                indexedMatches = await Customer.find({ ...filter, phoneHash: computePhoneHash(qStr) })
                    .limit(limit)
                    .select('-otp -otpExpiresAt');
            } else if (qStr.length >= 4) {
                indexedMatches = await Customer.find({ ...filter, phoneLast4: qStr.slice(-4) })
                    .limit(limit)
                    .select('-otp -otpExpiresAt');
            }

            if (indexedMatches.length > 0) {
                customers = indexedMatches;
                total = indexedMatches.length;
            } else {
                // Bounded legacy fallback (max 500 docs) for records created before phoneHash existed
                const recentCandidates = await Customer.find(filter)
                    .sort({ [sortField]: sortOrder })
                    .limit(500)
                    .select('-otp -otpExpiresAt');

                const matchedCustomers = [];
                for (const c of recentCandidates) {
                    if (c.decryptFieldsSync) c.decryptFieldsSync();
                    if (c.phone && c.phone.includes(qStr)) {
                        matchedCustomers.push(c);
                    }
                }
                total = matchedCustomers.length;
                hasMore = matchedCustomers.length > limit;
                customers = matchedCustomers.slice(0, limit);
            }
        } else {
            // Standard DB query
            const [dbCustomers, dbTotal] = await Promise.all([
                Customer.find(filter)
                    .sort({ _id: -1 }) // Sort exactly by ID for cursor approach
                    .limit(limit + 1)
                    .select('-otp -otpExpiresAt'),
                Customer.countDocuments(filter),
            ]);
            hasMore = dbCustomers.length > limit;
            customers = hasMore ? dbCustomers.slice(0, limit) : dbCustomers;
            total = dbTotal;
        }

        const phones = customers.map((c: any) => c.phone).filter(Boolean);
        const custObjectIds = customers.map((c: any) => c._id);
        const orderStatsMatch: Record<string, any> = {
            restaurantId: scope.rid,
            customerPhone: { $in: phones },
            status: { $in: ['PAID', 'COMPLETED'] },
        };
        if (refs) orderStatsMatch.branchId = refs.branchMatch;

        const wantMetrics = includeInsights === '1' || mode === 'directory';
        const [orderStats, metricsRows] = await Promise.all([
            Order.aggregate([
                { $match: orderStatsMatch },
                { $group: { _id: '$customerPhone', totalSpent: { $sum: '$totalAmountINR' }, visits: { $sum: 1 } } },
            ]),
            wantMetrics && custObjectIds.length > 0
                ? CustomerMetrics.find({ restaurantId: scope.rid, customerId: { $in: custObjectIds } })
                      .select('customerId rfm churn clv12mINR aovINR')
                      .lean()
                : Promise.resolve([]),
        ]);
        const statsMap = new Map(orderStats.map(s => [s._id, s]));
        const metricsMap = new Map((metricsRows as any[]).map(m => [m.customerId.toString(), m]));

        const canUnmask =
            req.user?.role === 'SUPER_OWNER' ||
            req.user?.role === 'OWNER' ||
            Boolean(req.user?.permissions?.includes(Permission.ANALYTICS_EXPORT));
        const shouldMaskPhone = (maskPhones === '1' || mode === 'directory') && !canUnmask;

        const customersData = customers.map((c: any) => {
            if (c.decryptFieldsSync) c.decryptFieldsSync();
            const obj = c.toJSON ? c.toJSON() : c;

            const stats = statsMap.get(obj.phone);
            if (stats) {
                obj.totalSpend = Math.max(obj.totalSpend || 0, stats.totalSpent);
                obj.totalVisits = Math.max(obj.totalVisits || 0, stats.visits);
            }

            const m = metricsMap.get(obj._id.toString());
            if (m) {
                obj.rfm = m.rfm;
                obj.churn = m.churn;
                obj.clv12mINR = m.clv12mINR;
            }

            if (shouldMaskPhone && obj.phone) {
                obj.phone = maskPhoneNumber(obj.phone);
            }

            // Remove sensitive fields but return everything else
            delete obj.otp;
            delete obj.otpExpiresAt;
            delete obj.__enc_phone;
            delete obj.__enc_phone_d;
            return obj;
        });

        const nextCursor = hasMore && customers.length > 0 ? customers[customers.length - 1]._id : null;

        return res.json({ customers: customersData, total, nextCursor, hasMore });
    } catch (err: any) {
        if (err instanceof AppError) return res.status(err.statusCode).json({ error: err.message });
        return res.status(500).json({ error: 'Server error' });
    }
};

// ─── Customer detail ──────────────────────────────────────────────────────────

export const getCustomerDetail = async (req: AuthRequest, res: Response) => {
    try {
        const { id } = req.params;
        const restaurantId = req.user!.restaurantId;

        const customer = await Customer.findOne({ _id: id, restaurantId }).select('-otp -otpExpiresAt');
        if (!customer) return res.status(404).json({ error: 'Customer not found' });

        const [transactions, orders, walletDoc, walletSettings] = await Promise.all([
            LoyaltyTransaction.find({ customerId: customer._id }).sort({ createdAt: -1 }).limit(50),
            Order.find({ restaurantId, customerPhone: customer.phone, status: { $in: ['PAID', 'BILLED', 'COMPLETED'] } })
                .sort({ createdAt: -1 })
                .limit(20)
                .select('items totalAmountINR createdAt tableNumber waiterName status'),
            Wallet.findOne({ restaurantId, customerId: customer._id }).lean(),
            getOrInitWalletSettings(restaurantId as string),
        ]);

        const orderStats = await Order.aggregate([
            { $match: { restaurantId: new mongoose.Types.ObjectId(restaurantId as string), customerPhone: customer.phone, status: { $in: ['PAID', 'COMPLETED'] } } },
            { $group: { _id: null, totalSpent: { $sum: '$totalAmountINR' }, visits: { $sum: 1 } } }
        ]);
        
        if (orderStats.length > 0) {
            customer.totalSpend = Math.max(customer.totalSpend || 0, orderStats[0].totalSpent);
            customer.totalVisits = Math.max(customer.totalVisits || 0, orderStats[0].visits);
        }

        const wBal = walletDoc
            ? computeWalletBalances(walletDoc as any)
            : { paid: 0, gift: 0, bonus: 0, held: 0, total: 0, available: 0 };

        const insightsPayload = await getCustomerInsightsAndSuggestions({
            restaurantId: String(restaurantId),
            customerId: customer._id.toString(),
        }).catch(() => ({ insights: null, suggestions: [] }));

        const canUnmask =
            req.user?.role === 'SUPER_OWNER' ||
            req.user?.role === 'OWNER' ||
            Boolean(req.user?.permissions?.includes(Permission.ANALYTICS_EXPORT));
        const shouldMaskPhone = req.query.maskPhones === '1' && !canUnmask;
        const customerPayload = customer.toJSON ? customer.toJSON() : { ...customer };
        if (shouldMaskPhone && customerPayload.phone) {
            customerPayload.phone = maskPhoneNumber(customerPayload.phone);
        }

        return res.json({
            customer: customerPayload,
            transactions,
            orders,
            insights: insightsPayload.insights,
            suggestions: insightsPayload.suggestions,
            wallet: {
                enabled: walletSettings.walletEnabled,
                status: walletDoc?.status || 'ACTIVE',
                paidINR: paiseToInr(wBal.paid),
                giftINR: paiseToInr(wBal.gift),
                bonusINR: paiseToInr(wBal.bonus),
                heldINR: paiseToInr(wBal.held),
                availableINR: paiseToInr(wBal.available),
                totalINR: paiseToInr(wBal.total),
            },
        });
    } catch (err) {
        return res.status(500).json({ error: 'Server error' });
    }
};

// ─── Update customer notes / opt-in / birthday ───────────────────────────────

export const updateCustomer = async (req: AuthRequest, res: Response) => {
    try {
        const { id } = req.params;
        const restaurantId = req.user!.restaurantId;
        const { notes, smsOptIn, whatsappOptIn, birthdayMonth, name, email } = req.body;

        const customer = await Customer.findOne({ _id: id, restaurantId });
        if (!customer) return res.status(404).json({ error: 'Customer not found' });

        if (notes !== undefined) customer.notes = notes;
        if (smsOptIn !== undefined) customer.smsOptIn = smsOptIn;
        if (whatsappOptIn !== undefined) customer.whatsappOptIn = whatsappOptIn;
        if (birthdayMonth !== undefined) customer.birthdayMonth = birthdayMonth;
        if (name) customer.name = name;
        if (email !== undefined) customer.email = email;

        await customer.save();
        return res.json({ customer });
    } catch (err) {
        return res.status(500).json({ error: 'Server error' });
    }
};

// ─── Segment summary ──────────────────────────────────────────────────────────

export const getSegmentSummary = async (req: AuthRequest, res: Response) => {
    try {
        const restaurantId = req.user!.restaurantId;

        // Re-sync segments live
        const all = await Customer.find({ restaurantId }).select(
            'phone totalVisits totalSpend lastVisitDate firstVisitDate segment loyaltyPoints'
        );

        const counts: Record<string, number> = {
            VIP: 0, REGULAR: 0, OCCASIONAL: 0, LAPSED: 0, NEW: 0,
        };
        const oldCounts: Record<string, number> = {
            VIP: 0, REGULAR: 0, OCCASIONAL: 0, LAPSED: 0, NEW: 0,
        };

        const thirtyDaysAgo = new Date();
        thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);

        // Fetch recent orders to determine historical segments
        const recentActivity = await Order.aggregate([
            { $match: { restaurantId: new mongoose.Types.ObjectId(restaurantId as string), status: 'PAID', createdAt: { $gte: thirtyDaysAgo } } },
            { $group: { _id: '$customerPhone', recentVisits: { $sum: 1 }, recentSpend: { $sum: '$totalAmountINR' }, lastRecentVisit: { $max: '$createdAt' } } }
        ]);

        const recentActivityMap = new Map();
        for (const r of recentActivity) {
            recentActivityMap.set(r._id, r);
        }

        for (const c of all) {
            // Current segment
            const seg = resolveSegment({
                totalVisits: c.totalVisits,
                totalSpend: c.totalSpend,
                lastVisitDate: c.lastVisitDate,
                firstVisitDate: c.firstVisitDate,
            });
            c.segment = seg; // Update in memory
            counts[seg] = (counts[seg] || 0) + 1;

            // Historical segment computation (30 days ago)
            const activity = recentActivityMap.get(c.phone) || { recentVisits: 0, recentSpend: 0, lastRecentVisit: null };

            // Only count them in old segment if they had visited prior to 30 days ago
            if (c.firstVisitDate < thirtyDaysAgo) {
                // Approximate past state:
                const oldTotalVisits = Math.max(1, c.totalVisits - activity.recentVisits);
                const oldTotalSpend = Math.max(0, c.totalSpend - activity.recentSpend);

                let oldLastVisitDate = c.lastVisitDate;
                if (activity.lastRecentVisit && c.lastVisitDate.getTime() === activity.lastRecentVisit.getTime()) {
                    // Try to guess older last visit, fallback to 31 days ago to trigger lapsed if needed
                    const mockOldVisit = new Date(thirtyDaysAgo);
                    mockOldVisit.setDate(mockOldVisit.getDate() - 5);
                    oldLastVisitDate = mockOldVisit;
                }

                const oldSeg = resolveSegment({
                    totalVisits: oldTotalVisits,
                    totalSpend: oldTotalSpend,
                    lastVisitDate: oldLastVisitDate,
                    firstVisitDate: c.firstVisitDate,
                });
                oldCounts[oldSeg] = (oldCounts[oldSeg] || 0) + 1;
            }
        }

        // Calculate trends
        const trends: Record<string, number> = {};
        for (const key in counts) {
            const old = oldCounts[key] || 0;
            const current = counts[key] || 0;
            if (old === 0) {
                trends[key] = current > 0 ? 100 : 0;
            } else {
                trends[key] = +(((current - old) / old) * 100).toFixed(1);
            }
        }

        const newThisMonth = await Customer.countDocuments({
            restaurantId,
            firstVisitDate: { $gte: thirtyDaysAgo },
        });

        const totalPoints = await Customer.aggregate([
            { $match: { restaurantId: new mongoose.Types.ObjectId(restaurantId as string) } },
            { $group: { _id: null, total: { $sum: '$loyaltyPoints' } } },
        ]);

        return res.json({
            segments: counts,
            trends,
            total: all.length,
            newThisMonth,
            pointsLiability: totalPoints[0]?.total || 0,
        });
    } catch (err) {
        console.error('[Segmentation]', err);
        return res.status(500).json({ error: 'Server error' });
    }
};

// ─── Birthday list this month ─────────────────────────────────────────────────

export const getBirthdayList = async (req: AuthRequest, res: Response) => {
    try {
        const restaurantId = req.user!.restaurantId!;
        const outletCtx = await resolveOutletContext(restaurantId, req.user!.branchId?.toString() || null);
        const currentMonth = getZonedDateParts(new Date(), outletCtx.timezone).month;

        const customers = decryptCustomerList(
            await Customer.find({ restaurantId, birthdayMonth: currentMonth })
                .select(withEncryptedPhoneSelect('name phone tier loyaltyPoints whatsappOptIn smsOptIn'))
                .limit(100)
        );

        return res.json({ customers, month: currentMonth });
    } catch (err) {
        return res.status(500).json({ error: 'Server error' });
    }
};

// ─── Customer Analytics (deep dashboard) ─────────────────────────────────────

export const customerAnalytics = async (req: AuthRequest, res: Response) => {
    try {
        const restaurantId = req.user!.restaurantId!;
        const rid = new mongoose.Types.ObjectId(restaurantId as string);
        const outletCtx = await resolveOutletContext(restaurantId, req.user!.branchId?.toString() || null);
        const tz = outletCtx.timezone;
        const sym = outletCtx.currencySymbol;
        const now = new Date();
        const curMonthIso = getZonedMonthISO(now, tz);
        const sixMonthsStart = getZonedMonthRange(shiftZonedMonthISO(curMonthIso, -5), tz).start;
        const curMonthStart = getZonedMonthRange(curMonthIso, tz).start;

        // All customers
        const all = await Customer.find({ restaurantId });
        all.forEach((c: any) => {
            if (c.decryptFieldsSync) c.decryptFieldsSync();
        });

        // Segment counts
        const segments: Record<string, number> = { VIP: 0, REGULAR: 0, OCCASIONAL: 0, NEW: 0, LAPSED: 0 };
        const tiers: Record<string, number> = { PLATINUM: 0, GOLD: 0, SILVER: 0, BRONZE: 0 };
        all.forEach(c => {
            if (c.segment && segments[c.segment] !== undefined) segments[c.segment]++;
            if (c.tier && tiers[c.tier] !== undefined) tiers[c.tier]++;
        });

        // Top 10 by spend
        const top10BySpend = [...all]
            .sort((a, b) => b.totalSpend - a.totalSpend)
            .slice(0, 10)
            .map(c => ({ _id: c._id, name: c.name, phone: c.phone, tier: c.tier, segment: c.segment, totalSpend: c.totalSpend, totalVisits: c.totalVisits, loyaltyPoints: c.loyaltyPoints }));

        // Top 10 by visits
        const top10ByVisits = [...all]
            .sort((a, b) => b.totalVisits - a.totalVisits)
            .slice(0, 10)
            .map(c => ({ _id: c._id, name: c.name, phone: c.phone, tier: c.tier, segment: c.segment, totalSpend: c.totalSpend, totalVisits: c.totalVisits, loyaltyPoints: c.loyaltyPoints }));

        // New customers per week (last 8 weeks)
        const weeksData = await Customer.aggregate([
            { $match: { restaurantId: rid, firstVisitDate: { $gte: new Date(now.getTime() - 56 * 24 * 3600000) } } },
            {
                $group: {
                    _id: { $week: '$firstVisitDate' },
                    count: { $sum: 1 }
                }
            },
            { $sort: { '_id': 1 } }
        ]);

        // Monthly new customers (last 6 months)
        const monthlyNew = await Customer.aggregate([
            { $match: { restaurantId: rid, firstVisitDate: { $gte: sixMonthsStart } } },
            {
                $group: {
                    _id: {
                        $dateToString: { format: '%Y-%m', date: '$firstVisitDate', timezone: tz }
                    },
                    count: { $sum: 1 },
                    revenue: { $sum: '$totalSpend' }
                }
            },
            { $sort: { '_id': 1 } }
        ]);

        // Loyalty points totals
        const totalLoyaltyPoints = all.reduce((s, c) => s + (c.loyaltyPoints || 0), 0);
        const avgLoyaltyPoints = all.length > 0 ? Math.round(totalLoyaltyPoints / all.length) : 0;
        const totalSpend = all.reduce((s, c) => s + (c.totalSpend || 0), 0);
        const avgSpend = all.length > 0 ? Math.round(totalSpend / all.length) : 0;
        const avgVisits = all.length > 0 ? +(all.reduce((s, c) => s + (c.totalVisits || 0), 0) / all.length).toFixed(1) : 0;

        // Visit frequency buckets
        const visitBuckets = { once: 0, twoToFive: 0, sixToTen: 0, moreThanTen: 0 };
        all.forEach(c => {
            if (c.totalVisits === 1) visitBuckets.once++;
            else if (c.totalVisits <= 5) visitBuckets.twoToFive++;
            else if (c.totalVisits <= 10) visitBuckets.sixToTen++;
            else visitBuckets.moreThanTen++;
        });

        // SMS/WhatsApp opt-in counts
        const smsOptIn = all.filter(c => c.smsOptIn).length;
        const whatsappOptIn = all.filter((c: any) => c.whatsappOptIn).length;

        // Spend distribution buckets
        const spendBuckets = [
            { label: `< ${sym}500`, min: 0, max: 500, count: 0 },
            { label: `${sym}500–2k`, min: 500, max: 2000, count: 0 },
            { label: `${sym}2k–5k`, min: 2000, max: 5000, count: 0 },
            { label: `${sym}5k–10k`, min: 5000, max: 10000, count: 0 },
            { label: `${sym}10k+`, min: 10000, max: Infinity, count: 0 },
        ];
        all.forEach(c => {
            const bucket = spendBuckets.find(b => c.totalSpend >= b.min && c.totalSpend < b.max);
            if (bucket) bucket.count++;
        });

        // Birthday this month
        const currentMonth = getZonedDateParts(now, tz).month;
        const birthdayCount = all.filter(c => c.birthdayMonth === currentMonth).length;
        const newThisMonth = all.filter(c => new Date(c.firstVisitDate) >= curMonthStart).length;
        const lapsedCount = segments.LAPSED;
        const retentionRate = all.length > 0 ? +((1 - lapsedCount / all.length) * 100).toFixed(1) : 0;

        return res.json({
            totalCustomers: all.length,
            newThisMonth,
            totalSpend,
            avgSpend,
            avgVisits,
            totalLoyaltyPoints,
            avgLoyaltyPoints,
            smsOptIn,
            whatsappOptIn,
            retentionRate,
            birthdayCount,
            segments,
            tiers,
            top10BySpend,
            top10ByVisits,
            visitBuckets,
            spendBuckets: spendBuckets.map(b => ({ label: b.label, count: b.count })),
            monthlyNew: monthlyNew.map((m: any) => ({
                label: new Date(`${m._id}-15T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', year: '2-digit', timeZone: tz }),
                count: m.count,
                revenue: m.revenue,
            })),
        });
    } catch (err) {
        console.error(err);
        return res.status(500).json({ error: 'Server error' });
    }
};

export const getCustomerConsentLedger = async (req: AuthRequest, res: Response) => {
    try {
        const restaurantId = req.user!.restaurantId!;
        const customer = decryptCustomerRecord(
            await Customer.findOne({ _id: req.params.id, restaurantId })
                .select(withEncryptedPhoneSelect('_id name phone consentState smsOptIn whatsappOptIn preferredLanguage phoneHash'))
                .lean()
        );
        if (!customer) return res.status(404).json({ error: 'Customer not found' });

        const resolvedPhoneHash = customer.phoneHash || (customer.phone ? computePhoneHash(customer.phone) : '');
        const [entries, suppressions] = await Promise.all([
            CustomerConsent.find({ restaurantId, customerId: customer._id })
                .sort({ at: -1 })
                .limit(50)
                .lean(),
            resolvedPhoneHash
                ? MessageSuppression.find({ restaurantId, phoneHash: resolvedPhoneHash }).lean()
                : [],
        ]);

        return res.json({
            consentState: (customer as any).consentState || {},
            legacyFlags: {
                smsOptIn: Boolean((customer as any).smsOptIn),
                whatsappOptIn: Boolean((customer as any).whatsappOptIn),
            },
            preferredLanguage: (customer as any).preferredLanguage || 'en',
            entries,
            suppressions,
        });
    } catch (err: any) {
        return res.status(500).json({ error: 'Failed to process customer request' });
    }
};

export const updateCustomerConsent = async (req: AuthRequest, res: Response) => {
    try {
        const restaurantId = req.user!.restaurantId!;
        const customer = await Customer.findOne({ _id: req.params.id, restaurantId });
        if (!customer) return res.status(404).json({ error: 'Customer not found' });

        const {
            whatsappMarketing,
            whatsappLoyaltyUpdates,
            smsMarketing,
            smsLoyaltyUpdates,
            preferredLanguage,
            source,
        } = req.body || {};

        if (preferredLanguage === 'en' || preferredLanguage === 'hi') {
            customer.preferredLanguage = preferredLanguage;
            await customer.save();
        }

        const safeSource = source === 'POS' ? 'POS' : 'ADMIN';
        await recordConsentChangesBatch({
            restaurantId,
            customer,
            whatsappMarketing,
            whatsappLoyaltyUpdates,
            smsMarketing,
            smsLoyaltyUpdates,
            source: safeSource,
            capturedByUserId: req.user!.userId,
            onlyOnChange: false,
        });

        const hash = customer.phoneHash || computePhoneHash(customer.phone || '');
        if (hash) {
            const refreshed = await Customer.findOne({ _id: customer._id, restaurantId }).select('consentState').lean();
            const wa = (refreshed as any)?.consentState?.WHATSAPP || {};
            if (wa.MARKETING === 'GRANTED' || wa.LOYALTY_UPDATES === 'GRANTED') {
                await MessageSuppression.deleteOne({
                    restaurantId,
                    phoneHash: hash,
                    channel: 'WHATSAPP',
                    reason: 'OPT_OUT',
                });
            } else if (whatsappMarketing === false && whatsappLoyaltyUpdates === false) {
                await suppressPhone({
                    restaurantId,
                    phoneHash: hash,
                    channel: 'WHATSAPP',
                    reason: 'OPT_OUT',
                    note: `Withdrawn by staff (${safeSource})`,
                });
            }
        }

        const updated = await Customer.findOne({ _id: customer._id, restaurantId })
            .select('consentState smsOptIn whatsappOptIn preferredLanguage')
            .lean();
        return res.json({ customer: updated });
    } catch (err: any) {
        return res.status(500).json({ error: 'Failed to process customer request' });
    }
};

const anonymizeCustomerSchema = z.object({
    reason: z.string().trim().min(10, 'Reason must be at least 10 characters').max(500),
    confirm: z.literal(true, { message: 'confirm must be true' }),
});

export const exportCustomerDataHandler = async (req: AuthRequest, res: Response) => {
    try {
        const restaurantId = String(req.user!.restaurantId);
        const actorUserId = String(req.user!.userId);
        const payload = await exportCustomerData({
            restaurantId,
            customerId: String(req.params.id),
            actorUserId,
        });
        return res.json(payload);
    } catch (err: any) {
        if (err instanceof AppError || err?.isOperational) {
            return res.status(err.statusCode || 400).json({
                error: err.message,
                ...(err.errorCode ? { errorCode: err.errorCode } : {}),
            });
        }
        return res.status(500).json({ error: 'Export failed' });
    }
};

export const anonymizeCustomerHandler = async (req: AuthRequest, res: Response) => {
    try {
        const parsed = anonymizeCustomerSchema.safeParse(req.body);
        if (!parsed.success) {
            return res.status(400).json({
                error: parsed.error.issues[0]?.message || 'Invalid anonymisation request',
                details: parsed.error.issues,
            });
        }
        const restaurantId = String(req.user!.restaurantId);
        const actorUserId = String(req.user!.userId);
        const result = await anonymizeCustomerData({
            restaurantId,
            customerId: String(req.params.id),
            actorUserId,
            reason: parsed.data.reason,
        });
        return res.json(result);
    } catch (err: any) {
        if (err instanceof AppError || err?.isOperational) {
            return res.status(err.statusCode || 400).json({
                error: err.message,
                ...(err.errorCode ? { errorCode: err.errorCode } : {}),
            });
        }
        return res.status(500).json({ error: 'Anonymisation failed' });
    }
};
