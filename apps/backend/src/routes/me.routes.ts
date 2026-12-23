import { Router, Response } from 'express';
import { DEFAULT_ROLE_PERMISSIONS } from '@restaurant/types';
import { AuthRequest, requireAuth } from '../middleware/auth.middleware';
import { isKillSwitchActive } from '../utils/killSwitches';
import { getOrInitSettings } from '../services/loyaltyService';
import { normalizeProgramName } from '../models/LoyaltySettings';
import { getOrInitWalletSettings } from '../services/walletService/core';
import { MessagingSettings } from '../models/MessagingSettings';
import { isJourneysKillSwitchEnabled } from '../services/messaging';
import { resolveOutletContext } from '../utils/outletContext';

const router: Router = Router();
router.use(requireAuth);

export const API_CAPABILITY_VERSION = 1;

router.get('/capabilities', async (req: AuthRequest, res: Response) => {
  try {
    const restaurantId = req.user!.restaurantId;
    if (!restaurantId) {
      return res.status(400).json({ error: 'Restaurant context required' });
    }

    const activeBranchId =
      (typeof req.query.branchId === 'string' && req.query.branchId !== 'all' ? req.query.branchId : null) ||
      req.user!.branchId?.toString() ||
      null;

    const [outletCtx, loyaltySettings, walletSettings, msgSettings, redeemKilled, couponKilled, walletKilled, giftCardKilled] = await Promise.all([
      resolveOutletContext(restaurantId, activeBranchId),
      getOrInitSettings(restaurantId),
      getOrInitWalletSettings(restaurantId),
      MessagingSettings.findOne({ restaurantId })
        .select('messagingEnabled messagingPaused')
        .lean(),
      isKillSwitchActive('LOYALTY_REDEMPTION_KILL_SWITCH'),
      isKillSwitchActive('COUPON_KILL_SWITCH'),
      isKillSwitchActive('WALLET_KILL_SWITCH'),
      isKillSwitchActive('GIFTCARD_KILL_SWITCH'),
    ]);

    const rolePerms = DEFAULT_ROLE_PERMISSIONS[req.user!.role] || [];
    const effectivePermissions =
      Array.isArray(req.user!.permissions) && req.user!.permissions.length > 0
        ? Array.from(new Set(req.user!.permissions))
        : [...rolePerms];

    const loyaltyEnabled = Boolean(loyaltySettings.isEnabled);
    const messagingEnabled = Boolean(
      isJourneysKillSwitchEnabled() &&
        msgSettings?.messagingEnabled &&
        !msgSettings?.messagingPaused
    );

    return res.json({
      apiCapabilityVersion: API_CAPABILITY_VERSION,
      programName: normalizeProgramName(loyaltySettings.programName),
      userId: req.user!.userId,
      role: req.user!.role,
      restaurantId,
      branchId: activeBranchId,
      outletContext: {
        currencyCode: outletCtx.currencyCode,
        currencySymbol: outletCtx.currencySymbol,
        locale: outletCtx.locale,
        timezone: outletCtx.timezone,
        countryCode: outletCtx.countryCode,
        decimals: outletCtx.decimals,
        taxConfig: outletCtx.taxConfig,
      },
      permissions: effectivePermissions,
      flags: {
        loyaltyEnabled,
        couponsEnabled: loyaltyEnabled && Boolean(loyaltySettings.couponsEnabled) && !couponKilled,
        rewardsEnabled: loyaltyEnabled && Boolean(loyaltySettings.rewardsEnabled),
        stampsEnabled: loyaltyEnabled && Boolean(loyaltySettings.stampsEnabled),
        milestonesEnabled: loyaltyEnabled && Boolean(loyaltySettings.milestonesEnabled),
        walletEnabled: Boolean(walletSettings.walletEnabled) && !walletKilled,
        giftCardsEnabled: Boolean(walletSettings.giftCardsEnabled) && !giftCardKilled,
        messagingEnabled,
        insightsEnabled: Boolean(loyaltySettings.insightsEnabled),
        aiInsightsEnabled: Boolean(loyaltySettings.aiInsightsEnabled),
        consentCaptureEnabled: true,
      },
      killSwitches: {
        LOYALTY_REDEMPTION_KILL_SWITCH: redeemKilled,
        COUPON_KILL_SWITCH: couponKilled,
        WALLET_KILL_SWITCH: walletKilled,
        GIFTCARD_KILL_SWITCH: giftCardKilled,
      },
      thresholds: {
        redemptionOtpRequired: {
          points: loyaltySettings.redemptionOtpThresholdPoints ?? null,
          walletINR: walletSettings.walletSpendOtpThresholdINR ?? null,
        },
        maxRedemptionPercent: loyaltySettings.maxRedemptionPercent ?? 100,
        maxPointsRedeemedPerCustomerPerDay:
          loyaltySettings.maxPointsRedeemedPerCustomerPerDay ?? null,
        pointsPerRupeeRedemption: loyaltySettings.pointsPerRupeeRedemption ?? 10,
        minimumRedemptionPoints: loyaltySettings.minimumRedemptionPoints ?? 500,
      },
    });
  } catch (err) {
    console.error('[Capabilities] Error:', err);
    return res.status(500).json({ error: 'Server error' });
  }
});

export default router;
