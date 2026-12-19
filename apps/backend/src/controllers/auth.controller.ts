import { Request, Response } from 'express';
import crypto from 'crypto';
import mongoose from 'mongoose';
import { firebaseAdmin } from '../config/firebase';
import { User } from '../models/User';
import { generateTokens, verifyToken, verifyRefreshToken } from '../utils/jwt';
import { UserRole } from '@restaurant/types';
import { redis } from '../config/redis';
import jwt from 'jsonwebtoken';
import { sendStaffInviteWA } from '../services/whatsappService';
import { Customer } from '../models/Customer';
import { applyReferralBonuses } from '../services/loyaltyService';
import { hashToken, maskPhoneNumber } from '../utils/security';
import { AuthRequest } from '../middleware/auth.middleware';

export const login = async (req: Request, res: Response) => {
  try {
    const { firebaseToken } = req.body;
    if (!firebaseToken) {
      return res.status(400).json({ error: 'Firebase token is required' });
    }

    const decodedToken = await firebaseAdmin.auth().verifyIdToken(firebaseToken);
    const { uid, email, phone_number } = decodedToken;

    let user = await User.findOne({ firebaseUid: uid });

    // Also check if a user was pre-created via phone invite but hasn't linked firebaseUid
    if (!user && phone_number) {
      user = await User.findOne({ phoneNumber: phone_number });
      if (user) {
        user.firebaseUid = uid;
        await user.save();
      }
    }

    if (!user) {
      try {
        // Create new user, default to OWNER for new signups
        user = await User.create({
          firebaseUid: uid,
          email,
          phoneNumber: phone_number,
          role: UserRole.OWNER,
        });
      } catch (createError: any) {
        // If creation failed due to duplicate key, someone else just created it
        if (createError.code === 11000) {
          user = await User.findOne({ firebaseUid: uid });
          if (!user) throw createError; // Should not happen
        } else {
          throw createError;
        }
      }
    }

    if (!user.isActive) {
      return res.status(403).json({ error: 'User account is deactivated' });
    }

    const payload = {
      userId: user.id,
      name: user.name,
      role: user.role,
      restaurantId: user.restaurantId?.toString(),
      branchId: user.branchId?.toString(),
      accessibleBranches: user.accessibleBranches?.map((b: any) => b.toString()),
      permissions: user.permissions || [],
    };

    const tokens = generateTokens(payload);

    return res.status(200).json({
      user: {
        id: user.id,
        role: user.role,
        restaurantId: user.restaurantId,
        branchId: user.branchId,
        accessibleBranches: user.accessibleBranches?.map((b: any) => b.toString()) || [],
        name: user.name,
        selectedBranchId: user.selectedBranchId || null,
        posSendToKitchen: Boolean(user.posSendToKitchen),
        permissions: user.permissions || [],
      },
      ...tokens,
    });
  } catch (error) {
    console.error('Login error:', error);
    return res.status(500).json({ error: 'Internal server error during login' });
  }
};

// devLogin removed — was a security backdoor that granted SUPER_OWNER without authentication

export const logout = async (req: Request, res: Response) => {
  try {
    const authHeader = req.headers.authorization;
    const { refreshToken } = req.body || {};

    if (!authHeader?.startsWith('Bearer ') && !refreshToken) {
      return res.status(400).json({ error: 'No token provided' });
    }

    if (authHeader?.startsWith('Bearer ')) {
      const token = authHeader.split(' ')[1];
      await redis.setex(`bl_${hashToken(token)}`, 7200, 'true').catch(() => {});
    }

    if (refreshToken && typeof refreshToken === 'string') {
      await redis.setex(`bl_${hashToken(refreshToken)}`, 7 * 24 * 3600, 'true').catch(() => {});
    }

    return res.status(200).json({ message: 'Logged out successfully' });
  } catch (error) {
    console.error('Logout error:', error);
    return res.status(500).json({ error: 'Internal server error during logout' });
  }
};

/**
 * Customer Phone OTP Login
 * -------------------------
 * 1. Receives a Firebase ID token obtained after phone OTP verification on the frontend.
 * 2. Verifies it with Firebase Admin SDK to get the phone number.
 * 3. Returns a short-lived JWT (customerToken) for use in the customer-web app.
 *
 * No Customer document is created here — that happens on first order placement.
 */
export const customerLogin = async (req: Request, res: Response) => {
  try {
    const { firebaseToken, restaurantId, referralCode: incomingReferralCode } = req.body;
    if (!firebaseToken) {
      return res.status(400).json({ error: 'Firebase token is required' });
    }

    const decodedToken = await firebaseAdmin.auth().verifyIdToken(firebaseToken);
    const { uid, phone_number } = decodedToken;

    if (!phone_number) {
      return res.status(400).json({ error: 'Phone number not found in token. Ensure phone auth was used.' });
    }

    // Upsert minimal customer record if restaurantId is provided
    let customer = null;
    if (restaurantId) {
      if (typeof restaurantId !== 'string' || !mongoose.Types.ObjectId.isValid(restaurantId)) {
        return res.status(400).json({ error: 'Invalid restaurantId' });
      }
      customer = await Customer.findByPhone(restaurantId, phone_number);
      if (!customer) {
        let referralCode = crypto.randomBytes(4).toString('hex').toUpperCase();
        while (await Customer.findOne({ referralCode })) {
            referralCode = crypto.randomBytes(4).toString('hex').toUpperCase();
        }
        customer = await Customer.create({
          restaurantId,
          phone: phone_number,
          name: 'Guest',
          firstVisitDate: new Date(),
          lastVisitDate: new Date(),
          referralCode,
        });
        if (incomingReferralCode) {
          await applyReferralBonuses({
            restaurantId,
            newCustomer: customer,
            referredByCode: incomingReferralCode,
          });
        }
      }
    }

    const JWT_SECRET = process.env.JWT_SECRET;
    if (!JWT_SECRET) {
      return res.status(500).json({ error: 'Server misconfiguration: JWT_SECRET not set' });
    }

    const token = jwt.sign(
      {
        uid,
        customerId: customer?._id, // Add customerId for consistency with other routes
        phone: phone_number,
        phoneNumber: phone_number,
        restaurantId,
        type: 'customer',
      },
      JWT_SECRET,
      { expiresIn: '7d' }
    );

    return res.status(200).json({
      token,
      phoneNumber: phone_number,
      customer: customer ? {
        _id: customer._id,
        name: customer.name,
        phone: customer.phone,
        tier: customer.tier,
        loyaltyPoints: customer.loyaltyPoints,
        referralCode: customer.referralCode,
        dob: customer.dob,
        favoriteItems: customer.favoriteItems,
        totalVisits: customer.totalVisits,
      } : null,
    });
  } catch (error: any) {
    console.error('Customer login error:', error);
    if (error.code === 'auth/id-token-expired') {
      return res.status(401).json({ error: 'Token expired. Please try again.' });
    }
    if (error.code === 'auth/argument-error' || error.code === 'auth/invalid-id-token') {
      return res.status(401).json({ error: 'Invalid token.' });
    }
    return res.status(500).json({ error: 'Internal server error during customer login' });
  }
};

export const inviteStaff = async (req: Request, res: Response) => {
  try {
    const phoneNumber = req.body.phoneNumber || req.body.phone;
    const { role, name } = req.body;
    // @ts-ignore
    const inviter = req.user;

    if (!inviter.restaurantId) {
      return res.status(400).json({ error: 'You must set up a restaurant first' });
    }
    if (typeof phoneNumber !== 'string' || !phoneNumber.trim()) {
      return res.status(400).json({ error: 'Valid phone number is required' });
    }
    const validRoles = new Set<string>(Object.values(UserRole));
    if (role && (typeof role !== 'string' || !validRoles.has(role))) {
      return res.status(400).json({ error: 'Invalid staff role' });
    }
    if (role === UserRole.SUPER_OWNER || (role === UserRole.OWNER && inviter.role !== UserRole.OWNER && inviter.role !== UserRole.SUPER_OWNER)) {
      return res.status(403).json({ error: 'Forbidden: Insufficient privileges to invite this role' });
    }

    // Check if user already exists
    let user = await User.findOne({ phoneNumber });
    if (user) {
      return res.status(400).json({ error: 'User with this phone number already exists' });
    }

    user = await User.create({
      firebaseUid: `pending_${crypto.randomUUID()}`, // Secure unique UID until they sign up via Firebase
      phoneNumber,
      role,
      name,
      restaurantId: inviter.restaurantId,
    });

    // Generate Dynamic Link (mocked here, should use Firebase REST API to create actual link)
    const dynamicLink = `https://restaurantapp.page.link/?link=https://restaurantapp.com/invite&apn=com.restaurant.mobile&ibi=com.restaurant.ios`;

    // Send WhatsApp invite via LoomiFlow
    const restaurant = await require('mongoose').model('Restaurant').findById(inviter.restaurantId).select('name').lean();
    const restaurantName = (restaurant as any)?.name || 'your restaurant';
    sendStaffInviteWA(phoneNumber, restaurantName, dynamicLink)
      .catch(err => console.error(`[Staff Invite WA] Failed for ${maskPhoneNumber(phoneNumber)}: ${err.message}`));

    return res.status(201).json({ message: 'Staff invited successfully', dynamicLink });
  } catch (error) {
    console.error('Invite staff error:', error);
    return res.status(500).json({ error: 'Internal server error during invitation' });
  }
};

// ─── Refresh Token ────────────────────────────────────────────────────────────

export const refreshAccessToken = async (req: Request, res: Response) => {
  try {
    const { refreshToken } = req.body;
    if (!refreshToken) {
      return res.status(400).json({ error: 'Refresh token is required' });
    }

    // Check if refresh token is blacklisted (fail CLOSED in production unless AUTH_BLACKLIST_FAIL_OPEN=true)
    const blacklistFailOpen =
      process.env.NODE_ENV !== 'production' || process.env.AUTH_BLACKLIST_FAIL_OPEN === 'true';

    if (redis.status !== 'ready') {
      if (!blacklistFailOpen) {
        console.error('[refreshAccessToken] Redis unavailable in production — failing closed on blacklist check');
        res.setHeader('Retry-After', '30');
        return res.status(503).json({ error: 'Authentication service temporarily unavailable. Please retry.' });
      }
    } else {
      try {
        const isBlacklisted = await redis.get(`bl_${hashToken(refreshToken)}`);
        if (isBlacklisted) {
          return res.status(401).json({ error: 'Refresh token has been revoked' });
        }
      } catch (redisErr) {
        if (!blacklistFailOpen) {
          console.error('[refreshAccessToken] Redis blacklist check failed in production — failing closed:', (redisErr as Error)?.message);
          res.setHeader('Retry-After', '30');
          return res.status(503).json({ error: 'Authentication service temporarily unavailable. Please retry.' });
        }
        console.warn('[refreshAccessToken] Redis blacklist check failed (proceeding):', (redisErr as Error)?.message);
      }
    }

    // Verify the refresh token — this IS an auth check, so 401 on failure is correct
    let decoded: { userId: string; type: string };
    try {
      decoded = verifyRefreshToken(refreshToken);
    } catch (jwtErr: any) {
      if (jwtErr.name === 'TokenExpiredError') {
        return res.status(401).json({ error: 'Refresh token expired. Please log in again.' });
      }
      return res.status(401).json({ error: 'Invalid refresh token' });
    }

    if (decoded.type !== 'refresh') {
      return res.status(401).json({ error: 'Invalid token type' });
    }

    // Look up the user to get fresh role/branch data
    // MongoDB failure here is a server error (500), NOT an auth failure
    let user;
    try {
      user = await User.findById(decoded.userId);
    } catch (dbErr) {
      console.error('[refreshAccessToken] MongoDB lookup failed:', (dbErr as Error)?.message);
      return res.status(500).json({ error: 'Server error during token refresh' });
    }

    if (!user || !user.isActive) {
      return res.status(401).json({ error: 'User not found or deactivated' });
    }

    // Blacklist the old refresh token (one-time use / rotation)
    // If Redis is down, skip blacklisting — the token will naturally expire
    try {
      await redis.setex(`bl_${hashToken(refreshToken)}`, 7 * 24 * 3600, 'true'); // 7 days TTL
    } catch (redisErr) {
      console.warn('[refreshAccessToken] Redis blacklist write failed (continuing):', (redisErr as Error)?.message);
    }

    // Generate new token pair
    const payload = {
      userId: user.id,
      name: user.name,
      role: user.role,
      restaurantId: user.restaurantId?.toString(),
      branchId: user.branchId?.toString(),
      accessibleBranches: user.accessibleBranches?.map((b: any) => b.toString()),
      permissions: user.permissions || [],
    };

    const tokens = generateTokens(payload);

    return res.json({
      ...tokens,
      user: {
        id: user.id,
        role: user.role,
        restaurantId: user.restaurantId,
        name: user.name,
        selectedBranchId: user.selectedBranchId || null,
        posSendToKitchen: Boolean(user.posSendToKitchen),
      },
    });
  } catch (error: any) {
    // Unexpected errors are server errors, not auth failures
    console.error('[refreshAccessToken] Unexpected error:', error?.message || error);
    return res.status(500).json({ error: 'Server error during token refresh' });
  }
};

export const getPreferences = async (req: AuthRequest, res: Response) => {
  try {
    const user = await User.findById(req.user!.userId)
      .select('selectedBranchId posSendToKitchen')
      .lean();
    if (!user) return res.status(404).json({ error: 'User not found' });
    return res.json({
      selectedBranchId: user.selectedBranchId || null,
      posSendToKitchen: Boolean(user.posSendToKitchen),
    });
  } catch (error) {
    return res.status(500).json({ error: 'Server error' });
  }
};

export const updatePreferences = async (req: AuthRequest, res: Response) => {
  try {
    const { posSendToKitchen } = req.body || {};
    const updates: Record<string, any> = {};
    if (typeof posSendToKitchen === 'boolean') {
      updates.posSendToKitchen = posSendToKitchen;
    }
    if (Object.keys(updates).length === 0) {
      return res.status(400).json({ error: 'No valid preference fields provided' });
    }
    const user = await User.findByIdAndUpdate(
      req.user!.userId,
      { $set: updates },
      { new: true }
    )
      .select('selectedBranchId posSendToKitchen')
      .lean();
    if (!user) return res.status(404).json({ error: 'User not found' });
    return res.json({
      selectedBranchId: user.selectedBranchId || null,
      posSendToKitchen: Boolean(user.posSendToKitchen),
    });
  } catch (error) {
    return res.status(500).json({ error: 'Server error' });
  }
};
