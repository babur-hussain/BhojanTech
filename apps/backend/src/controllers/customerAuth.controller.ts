import { Request, Response } from 'express';
import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import { Customer } from '../models/Customer';
import { Order } from '../models/Order';
import { getOrInitSettings, resolveTier } from '../services/loyaltyService';
import { computeRollingSpend } from '../services/loyaltyEngine';
import { sendOTP } from '../services/smsService';
import { getISTDateParts } from '../utils/istDate';

const OTP_EXPIRY_MINUTES = 10;
const OTP_HASH_ROUNDS = 10;

// ─── Send OTP (customer mobile login) ────────────────────────────────────────

export const sendCustomerOTP = async (req: Request, res: Response) => {
    try {
        const { phone, restaurantId } = req.body;
        if (!phone || !restaurantId) return res.status(400).json({ error: 'phone and restaurantId required' });
        if (typeof restaurantId !== 'string' || !mongoose.Types.ObjectId.isValid(restaurantId)) {
            return res.status(400).json({ error: 'Invalid restaurantId' });
        }

        // Validate phone format (10-digit Indian mobile OR international E.164)
        if (typeof phone !== 'string' || !/^(?:\+?[1-9]\d{6,14}|[6-9]\d{9})$/.test(phone)) {
            return res.status(400).json({ error: 'Invalid phone number format' });
        }

        // Cryptographically secure OTP generation
        const otp = crypto.randomInt(100000, 999999).toString();
        const expiresAt = new Date(Date.now() + OTP_EXPIRY_MINUTES * 60 * 1000);

        // Hash OTP before storing (never store plaintext)
        const hashedOtp = await bcrypt.hash(otp, OTP_HASH_ROUNDS);

        // Upsert minimal customer record (first-time users who don't have a full profile yet)
        let customer = await Customer.findByPhone(restaurantId, phone);
        if (!customer) {
            // Generate referral code
            let referralCode = crypto.randomBytes(4).toString('hex').toUpperCase();
            while (await Customer.findOne({ referralCode })) {
                referralCode = crypto.randomBytes(4).toString('hex').toUpperCase();
            }
            customer = await Customer.create({
                restaurantId,
                phone,
                name: 'Guest',
                firstVisitDate: new Date(),
                lastVisitDate: new Date(),
                referralCode,
            });
        }

        customer.otp = hashedOtp;
        customer.otpExpiresAt = expiresAt;
        customer.otpAttempts = 0;
        await customer.save();

        // Try to send via MSG91 if configured
        const settings = await getOrInitSettings(restaurantId);
        let smsSent = false;
        if (settings.msg91AuthKey) {
            smsSent = await sendOTP(phone, otp, {
                authKey: settings.msg91AuthKey,
                senderId: settings.msg91SenderId,
                language: settings.smsLanguage,
            });
        }

        // SECURITY: Never return OTP in response, even in dev mode
        return res.json({
            message: smsSent ? 'OTP sent via SMS' : 'OTP generated (SMS not configured — check server logs)',
        });
    } catch (err) {
        console.error(err);
        return res.status(500).json({ error: 'Server error' });
    }
};

// ─── Verify OTP and return JWT ────────────────────────────────────────────────

export const verifyCustomerOTP = async (req: Request, res: Response) => {
    try {
        const { phone, restaurantId, otp } = req.body;
        if (!phone || !restaurantId || typeof otp !== 'string' || !otp.trim()) {
            return res.status(400).json({ error: 'phone, restaurantId, otp required' });
        }
        if (typeof restaurantId !== 'string' || !mongoose.Types.ObjectId.isValid(restaurantId)) {
            return res.status(400).json({ error: 'Invalid restaurantId' });
        }

        const customer = await Customer.findByPhone(restaurantId, phone);
        if (!customer) return res.status(404).json({ error: 'Customer not found' });

        if (!customer.otp || !customer.otpExpiresAt) {
            return res.status(401).json({ error: 'No OTP pending. Request a new one.' });
        }

        if (customer.otpExpiresAt < new Date()) {
            customer.otp = undefined;
            customer.otpExpiresAt = undefined;
            customer.otpAttempts = 0;
            await customer.save();
            return res.status(401).json({ error: 'OTP expired' });
        }

        // Compare submitted OTP with hashed version, locking after 5 failed attempts
        const isMatch = await bcrypt.compare(otp.trim(), customer.otp);
        if (!isMatch) {
            const attempts = (customer.otpAttempts || 0) + 1;
            if (attempts >= 5) {
                customer.otp = undefined;
                customer.otpExpiresAt = undefined;
                customer.otpAttempts = 0;
                await customer.save();
                return res.status(429).json({ error: 'Too many failed OTP attempts. Request a new OTP.' });
            }
            customer.otpAttempts = attempts;
            await customer.save();
            return res.status(401).json({ error: 'Invalid OTP' });
        }

        // Clear OTP
        customer.otp = undefined;
        customer.otpExpiresAt = undefined;
        customer.otpAttempts = 0;
        if (req.body?.consent?.preferredLanguage === 'en' || req.body?.consent?.preferredLanguage === 'hi') {
            customer.preferredLanguage = req.body.consent.preferredLanguage;
        }
        await customer.save();

        if (req.body?.consent && typeof req.body.consent === 'object') {
            try {
                const { recordConsentChangesBatch } = await import('../services/messaging');
                await recordConsentChangesBatch({
                    restaurantId,
                    customer,
                    whatsappMarketing: req.body.consent.whatsappMarketing,
                    whatsappLoyaltyUpdates: req.body.consent.whatsappLoyaltyUpdates,
                    smsMarketing: req.body.consent.smsMarketing,
                    smsLoyaltyUpdates: req.body.consent.smsLoyaltyUpdates,
                    source: 'CUSTOMER_WEB',
                    onlyOnChange: true,
                });
            } catch (consentErr) {
                console.error('[Consent] Customer OTP consent capture failed:', consentErr);
            }
        }

        const JWT_SECRET = process.env.JWT_SECRET;
        if (!JWT_SECRET) {
            return res.status(500).json({ error: 'Server misconfiguration' });
        }

        const token = jwt.sign(
            { customerId: customer._id, phone: customer.phone, restaurantId, type: 'customer' },
            JWT_SECRET,
            { expiresIn: '30d' }
        );

        return res.json({
            token,
            customer: {
                _id: customer._id,
                name: customer.name,
                phone: customer.phone,
                tier: customer.tier,
                segment: customer.segment,
                loyaltyPoints: customer.loyaltyPoints,
                referralCode: customer.referralCode,
                birthdayMonth: customer.birthdayMonth,
                favoriteItems: customer.favoriteItems,
                totalVisits: customer.totalVisits,
                totalSpend: customer.totalSpend,
            },
        });
    } catch (err) {
        return res.status(500).json({ error: 'Server error' });
    }
};

// ─── Customer portal: get my profile (JWT protected) ─────────────────────────

export const getMyProfile = async (req: Request, res: Response) => {
    try {
        const auth = req.headers.authorization?.split(' ')[1];
        if (!auth) return res.status(401).json({ error: 'Unauthorized' });

        const JWT_SECRET = process.env.JWT_SECRET;
        if (!JWT_SECRET) return res.status(500).json({ error: 'Server misconfiguration' });

        const decoded: any = jwt.verify(auth, JWT_SECRET);
        if (decoded?.type !== 'customer' || !decoded?.customerId) {
            return res.status(401).json({ error: 'Invalid customer token' });
        }
        const customer = await Customer.findById(decoded.customerId).select('-otp -otpExpiresAt -otpAttempts');
        if (!customer) return res.status(404).json({ error: 'Customer not found' });

        const settings = await getOrInitSettings(customer.restaurantId.toString());
        const isLoyaltyEnabled = Boolean(settings.isEnabled);
        const tierMode = settings.tierMode || 'LIFETIME';
        const redemptionValuePerPoint = +(1 / settings.pointsPerRupeeRedemption).toFixed(4);
        const sortedTiers = [...(settings.tiers || [])].sort((a, b) => a.minSpend - b.minSpend);

        const effectiveSpend =
            tierMode === 'ROLLING'
                ? await computeRollingSpend(
                      customer.restaurantId,
                      customer._id,
                      settings.tierWindowMonths || 12
                  )
                : customer.totalSpend || 0;

        const currentTierCfg =
            tierMode === 'ROLLING'
                ? sortedTiers.find((t) => t.name === customer.tier) || resolveTier(effectiveSpend, sortedTiers)
                : resolveTier(effectiveSpend, sortedTiers);

        const nextTierCfg =
            sortedTiers.find((t) => t.minSpend > (currentTierCfg?.minSpend ?? effectiveSpend)) || null;
        const spendNeeded = nextTierCfg
            ? Math.max(0, +(nextTierCfg.minSpend - effectiveSpend).toFixed(2))
            : 0;
        const spendNeededToRetain =
            tierMode === 'ROLLING' && currentTierCfg
                ? Math.max(0, +(currentTierCfg.minSpend - effectiveSpend).toFixed(2))
                : undefined;

        const heldPoints = customer.heldPoints || 0;
        const availablePoints = Math.max(0, (customer.loyaltyPoints || 0) - heldPoints);

        return res.json({
            customer,
            isLoyaltyEnabled,
            tierMode,
            tierValidUntil: customer.tierValidUntil || null,
            heldPoints,
            availablePoints,
            ...(spendNeededToRetain !== undefined ? { spendNeededToRetain } : {}),
            redemptionValuePerPoint,
            referralBonusPoints: settings.referralBonusPoints,
            refereeBonusPoints: settings.refereeBonusPoints || 0,
            tierProgress: {
                currentTier: currentTierCfg?.name || customer.tier,
                nextTier: nextTierCfg?.name || null,
                spendNeeded,
                currentSpend: effectiveSpend,
                nextTierMinSpend: nextTierCfg?.minSpend ?? null,
            },
        });
    } catch (err) {
        return res.status(401).json({ error: 'Invalid token' });
    }
};

// ─── Customer portal: update my profile (JWT protected) ──────────────────────

export const updateMyProfile = async (req: Request, res: Response) => {
    try {
        const auth = req.headers.authorization?.split(' ')[1];
        if (!auth) return res.status(401).json({ error: 'Unauthorized' });

        const JWT_SECRET = process.env.JWT_SECRET;
        if (!JWT_SECRET) return res.status(500).json({ error: 'Server misconfiguration' });

        let decoded: any;
        try {
            decoded = jwt.verify(auth, JWT_SECRET);
        } catch {
            return res.status(401).json({ error: 'Invalid token' });
        }
        if (decoded?.type !== 'customer' || !decoded?.customerId) {
            return res.status(401).json({ error: 'Invalid customer token' });
        }
        const { name, dob } = req.body;

        if (typeof name !== 'string' || name.trim() === '') {
            return res.status(400).json({ error: 'Name is required' });
        }

        const customer = await Customer.findById(decoded.customerId).select('-otp -otpExpiresAt -otpAttempts');
        if (!customer) return res.status(404).json({ error: 'Customer not found' });

        customer.name = name.trim().slice(0, 120);
        if (dob) {
            const parsedDob = new Date(dob);
            if (Number.isNaN(parsedDob.getTime())) {
                return res.status(400).json({ error: 'Invalid date of birth' });
            }
            customer.dob = parsedDob;
            customer.birthdayMonth = getISTDateParts(customer.dob).month; // 1-12
        }

        await customer.save();

        return res.json({ message: 'Profile updated successfully', customer });
    } catch (err) {
        return res.status(500).json({ error: 'Failed to update profile' });
    }
};

// ─── Customer portal: get my orders (JWT protected) ──────────────────────────

export const getMyOrders = async (req: Request, res: Response) => {
    try {
        const auth = req.headers.authorization?.split(' ')[1];
        if (!auth) return res.status(401).json({ error: 'Unauthorized' });

        const JWT_SECRET = process.env.JWT_SECRET;
        if (!JWT_SECRET) return res.status(500).json({ error: 'Server misconfiguration' });

        let decoded: any;
        try {
            decoded = jwt.verify(auth, JWT_SECRET);
        } catch {
            return res.status(401).json({ error: 'Invalid token' });
        }
        if (decoded?.type !== 'customer' || !decoded?.restaurantId || !decoded?.phone) {
            return res.status(401).json({ error: 'Invalid customer token' });
        }

        const orders = await Order.find({
            restaurantId: decoded.restaurantId,
            customerPhone: decoded.phone,
            status: { $ne: 'OPEN' },
        })
            .sort({ createdAt: -1 })
            .limit(100)
            .populate('items.menuItemId', 'name price imageUrl')
            .lean();

        return res.json({ orders });
    } catch (err) {
        console.error('getMyOrders Error:', err);
        return res.status(500).json({ error: 'Failed to fetch orders' });
    }
};
