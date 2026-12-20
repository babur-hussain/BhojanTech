import { Request, Response } from 'express';
import crypto from 'crypto';
import mongoose from 'mongoose';
import jwt from 'jsonwebtoken';
import { firebaseAdmin } from '../config/firebase';
import { User } from '../models/User';
import { DeviceSession } from '../models/DeviceSession';
import { UserRole } from '@restaurant/types';
import { sendStaffInviteWA } from '../services/whatsappService';
import { Customer } from '../models/Customer';
import { applyReferralBonuses } from '../services/loyaltyService';
import { maskPhoneNumber } from '../utils/security';
import { AuthRequest } from '../middleware/auth.middleware';
import { writeAdminAuditLog } from '../utils/audit';
import {
  CSRF_COOKIE_NAME,
  ensureCsrfTokenCookie,
  getClearAuthCookieOptions,
  getRefreshCookieOptions,
  REFRESH_COOKIE_NAME,
} from '../middleware/csrf.middleware';
import {
  createDeviceSessionAndTokens,
  extractClientIp,
  listUserSessions,
  maskIpAddress,
  revokeAllUserSessions,
  revokeSessionById,
  rotateSessionRefreshToken,
  SessionAuthError,
} from '../services/sessionService';

function isWebCookieClient(req: Request): boolean {
  const headerPlatform = String(req.headers['x-client-platform'] || '').toLowerCase();
  const bodyPlatform = String(req.body?.clientType || req.body?.deviceType || '').toLowerCase();
  if (headerPlatform === 'android' || headerPlatform === 'ios') return false;
  if (bodyPlatform === 'android' || bodyPlatform === 'ios') return false;
  if (headerPlatform === 'web' || bodyPlatform === 'web') return true;
  if (req.cookies?.[REFRESH_COOKIE_NAME]) return true;
  const ua = String(req.headers['user-agent'] || '');
  return /mozilla|chrome|safari|firefox|edg/i.test(ua);
}

function clearAuthCookies(res: Response): void {
  const clearOpts = getClearAuthCookieOptions();
  res.clearCookie(REFRESH_COOKIE_NAME, clearOpts);
  res.clearCookie(CSRF_COOKIE_NAME, clearOpts);
}

function formatUserResponse(user: any) {
  return {
    id: user.id || String(user._id),
    role: user.role,
    restaurantId: user.restaurantId,
    branchId: user.branchId,
    accessibleBranches: Array.isArray(user.accessibleBranches)
      ? user.accessibleBranches.map((b: any) => b.toString())
      : [],
    name: user.name,
    selectedBranchId: user.selectedBranchId || null,
    posSendToKitchen: Boolean(user.posSendToKitchen),
    permissions: user.permissions || [],
  };
}

export const getCsrfToken = (req: Request, res: Response) => {
  const csrfToken = ensureCsrfTokenCookie(req, res);
  return res.status(200).json({ csrfToken });
};

export const login = async (req: Request, res: Response) => {
  try {
    const { firebaseToken } = req.body;
    if (!firebaseToken) {
      return res.status(400).json({ error: 'Firebase token is required' });
    }

    let decodedToken;
    try {
      decodedToken = await firebaseAdmin.auth().verifyIdToken(firebaseToken);
    } catch (err: any) {
      if (err?.code === 'auth/id-token-expired' || err?.code === 'auth/id-token-revoked') {
        return res.status(401).json({ error: 'Firebase token expired or revoked. Please sign in again.' });
      }
      if (err?.code === 'auth/argument-error' || err?.code === 'auth/invalid-id-token') {
        return res.status(401).json({ error: 'Invalid Firebase token.' });
      }
      throw err;
    }

    const { uid, email, email_verified, phone_number } = decodedToken;

    let user = await User.findOne({ firebaseUid: uid });

    // Check if a user was pre-created via phone invite (pending_<uuid>)
    if (!user && phone_number) {
      user = await User.findOne({ phoneNumber: phone_number });
      if (user) {
        user.firebaseUid = uid;
        if (email && !user.email) user.email = email;
        await user.save();
      }
    }

    // Safely link pre-invited pending staff via verified email if phone didn't match
    if (!user && email && email_verified) {
      const pendingByEmail = await User.findOne({
        email,
        firebaseUid: { $regex: /^pending_/ },
      });
      if (pendingByEmail) {
        pendingByEmail.firebaseUid = uid;
        if (phone_number && !pendingByEmail.phoneNumber) {
          pendingByEmail.phoneNumber = phone_number;
        }
        await pendingByEmail.save();
        user = pendingByEmail;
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
        if (createError.code === 11000) {
          user = await User.findOne({ firebaseUid: uid });
          if (!user) throw createError;
        } else {
          throw createError;
        }
      }
    }

    if (!user.isActive) {
      return res.status(403).json({ error: 'User account is deactivated', code: 'USER_INACTIVE' });
    }

    const { session, accessToken, refreshToken } = await createDeviceSessionAndTokens({
      user,
      req,
      bodyHint: req.body,
    });

    const webCookieClient = isWebCookieClient(req);
    if (webCookieClient) {
      res.cookie(REFRESH_COOKIE_NAME, refreshToken, getRefreshCookieOptions());
      const csrfToken = ensureCsrfTokenCookie(req, res);
      return res.status(200).json({
        user: formatUserResponse(user),
        accessToken,
        csrfToken,
        sessionId: session.sessionId,
      });
    }

    return res.status(200).json({
      user: formatUserResponse(user),
      accessToken,
      refreshToken,
      sessionId: session.sessionId,
    });
  } catch (error) {
    console.error('Login error:', error);
    return res.status(500).json({ error: 'Internal server error during login' });
  }
};

export const logout = async (req: AuthRequest, res: Response) => {
  try {
    const sid = req.user?.sid;
    const userId = req.user?.userId;
    if (!sid || !userId) {
      clearAuthCookies(res);
      return res.status(401).json({ error: 'Unauthorized: Missing active session', code: 'INVALID_SESSION' });
    }

    await revokeSessionById({
      sessionId: sid,
      actorUserId: userId,
      reason: 'USER_LOGOUT',
    });

    clearAuthCookies(res);
    return res.status(200).json({ message: 'Logged out successfully', sessionId: sid });
  } catch (error) {
    console.error('Logout error:', error);
    return res.status(500).json({ error: 'Internal server error during logout' });
  }
};

export const logoutAll = async (req: AuthRequest, res: Response) => {
  try {
    const userId = req.user?.userId;
    if (!userId) {
      clearAuthCookies(res);
      return res.status(401).json({ error: 'Unauthorized', code: 'INVALID_SESSION' });
    }

    const revokedCount = await revokeAllUserSessions({
      userId,
      actorUserId: userId,
      reason: 'USER_LOGOUT_ALL',
      revokeFirebase: true,
    });

    if (req.user?.restaurantId) {
      writeAdminAuditLog({
        restaurantId: req.user.restaurantId,
        actorUserId: userId,
        action: 'AUTH_LOGOUT_ALL',
        targetType: 'User',
        targetId: userId,
        metadata: {
          revokedCount,
          currentSessionId: req.user.sid,
          ipAddress: maskIpAddress(extractClientIp(req)),
        },
      }).catch(() => {});
    }

    clearAuthCookies(res);
    return res.status(200).json({
      message: 'Logged out from all devices',
      revokedCount,
    });
  } catch (error) {
    console.error('Logout-all error:', error);
    return res.status(500).json({ error: 'Internal server error during logout-all' });
  }
};

export const getSessions = async (req: AuthRequest, res: Response) => {
  try {
    const userId = req.user?.userId;
    if (!userId) {
      return res.status(401).json({ error: 'Unauthorized', code: 'INVALID_SESSION' });
    }
    const sessions = await listUserSessions(userId, req.user?.sid);
    return res.status(200).json({ sessions });
  } catch (error) {
    console.error('Get sessions error:', error);
    return res.status(500).json({ error: 'Failed to retrieve sessions' });
  }
};

export const revokeSession = async (req: AuthRequest, res: Response) => {
  try {
    const targetSessionId = String(req.params.sessionId || '').trim();
    if (!targetSessionId || targetSessionId.length > 128) {
      return res.status(400).json({ error: 'Invalid sessionId' });
    }

    const target = await DeviceSession.findOne({ sessionId: targetSessionId }).lean() as any;
    if (!target) {
      return res.status(404).json({ error: 'Session not found' });
    }

    const callerId = String(req.user!.userId);
    const isSelf = String(target.userId) === callerId;
    const isRestaurantOwner =
      (req.user!.role === UserRole.OWNER || req.user!.role === UserRole.SUPER_OWNER) &&
      Boolean(req.user!.restaurantId) &&
      Boolean(target.restaurantId) &&
      String(target.restaurantId) === String(req.user!.restaurantId);

    if (!isSelf && !isRestaurantOwner) {
      return res.status(403).json({ error: 'Forbidden: Cannot revoke this session' });
    }

    await revokeSessionById({
      sessionId: targetSessionId,
      actorUserId: callerId,
      reason: isSelf ? 'REMOTE_REVOKE' : 'OWNER_REVOKE',
    });

    if (req.user?.restaurantId) {
      writeAdminAuditLog({
        restaurantId: req.user.restaurantId,
        actorUserId: callerId,
        action: 'AUTH_SESSION_REVOKED',
        targetType: 'DeviceSession',
        metadata: {
          revokedSessionId: targetSessionId,
          targetUserId: String(target.userId),
          isSelf,
          ipAddress: maskIpAddress(extractClientIp(req)),
        },
      }).catch(() => {});
    }

    if (targetSessionId === req.user?.sid) {
      clearAuthCookies(res);
    }

    return res.status(200).json({
      success: true,
      sessionId: targetSessionId,
      revokedCurrentSession: targetSessionId === req.user?.sid,
    });
  } catch (error) {
    console.error('Revoke session error:', error);
    return res.status(500).json({ error: 'Failed to revoke session' });
  }
};

/**
 * Customer Phone OTP Login (Customer PWA — kept isolated from staff DeviceSession auth)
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
        customerId: customer?._id,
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
      customer: customer
        ? {
            _id: customer._id,
            name: customer.name,
            phone: customer.phone,
            tier: customer.tier,
            loyaltyPoints: customer.loyaltyPoints,
            referralCode: customer.referralCode,
            dob: customer.dob,
            favoriteItems: customer.favoriteItems,
            totalVisits: customer.totalVisits,
          }
        : null,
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
    if (
      role === UserRole.SUPER_OWNER ||
      (role === UserRole.OWNER && inviter.role !== UserRole.OWNER && inviter.role !== UserRole.SUPER_OWNER)
    ) {
      return res.status(403).json({ error: 'Forbidden: Insufficient privileges to invite this role' });
    }

    let user = await User.findOne({ phoneNumber });
    if (user) {
      return res.status(400).json({ error: 'User with this phone number already exists' });
    }

    user = await User.create({
      firebaseUid: `pending_${crypto.randomUUID()}`,
      phoneNumber,
      role,
      name,
      restaurantId: inviter.restaurantId,
    });

    const dynamicLink = `https://restaurantapp.page.link/?link=https://restaurantapp.com/invite&apn=com.restaurant.mobile&ibi=com.restaurant.ios`;

    const restaurant = await require('mongoose')
      .model('Restaurant')
      .findById(inviter.restaurantId)
      .select('name')
      .lean();
    const restaurantName = (restaurant as any)?.name || 'your restaurant';
    sendStaffInviteWA(phoneNumber, restaurantName, dynamicLink).catch((err) =>
      console.error(`[Staff Invite WA] Failed for ${maskPhoneNumber(phoneNumber)}: ${err.message}`)
    );

    return res.status(201).json({ message: 'Staff invited successfully', dynamicLink });
  } catch (error) {
    console.error('Invite staff error:', error);
    return res.status(500).json({ error: 'Internal server error during invitation' });
  }
};

// ─── Refresh Token (Cookie for Web, JSON body for Mobile) ─────────────────────

export const refreshAccessToken = async (req: Request, res: Response) => {
  const cookieToken = req.cookies?.[REFRESH_COOKIE_NAME] as string | undefined;
  const bodyToken = req.body?.refreshToken as string | undefined;
  const refreshToken = cookieToken || bodyToken;
  const usingCookie = Boolean(cookieToken);

  if (!refreshToken || typeof refreshToken !== 'string') {
    return res.status(401).json({
      error: 'Refresh token is required',
      code: 'NO_REFRESH_TOKEN',
    });
  }

  try {
    const result = await rotateSessionRefreshToken({ refreshToken, req });

    if (usingCookie || (result.session.deviceType === 'web' && !bodyToken)) {
      res.cookie(REFRESH_COOKIE_NAME, result.refreshToken, getRefreshCookieOptions());
      const csrfToken = ensureCsrfTokenCookie(req, res);
      return res.json({
        accessToken: result.accessToken,
        csrfToken,
        sessionId: result.session.sessionId,
        user: formatUserResponse(result.user),
      });
    }

    return res.json({
      accessToken: result.accessToken,
      refreshToken: result.refreshToken,
      sessionId: result.session.sessionId,
      user: formatUserResponse(result.user),
    });
  } catch (error: any) {
    if (error instanceof SessionAuthError) {
      if (usingCookie && error.statusCode === 401) {
        clearAuthCookies(res);
      }
      if (error.statusCode === 503) {
        res.setHeader('Retry-After', '30');
      }
      return res.status(error.statusCode).json({
        error: error.message,
        code: error.code,
      });
    }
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
