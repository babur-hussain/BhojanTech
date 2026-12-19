import { Router, Response } from 'express';
import { DEFAULT_ROLE_PERMISSIONS } from '@restaurant/types';
import { AuthRequest, requireAuth } from '../middleware/auth.middleware';
import { isKillSwitchActive } from '../utils/killSwitches';
import { getOrInitSettings } from '../services/loyaltyService';
import { normalizeProgramName } from '../models/LoyaltySettings';
import { getOrInitWalletSettings } from '../services/walletService/core';
import { MessagingSettings } from '../models/MessagingSettings';
import { isJourneysKillSwitchEnabled } from '../services/messaging';

const router: Router = Router();
router.use(requireAuth);

export const API_CAPABILITY_VERSION = 1;

router.get('/capabilities', async (req: AuthRequest, res: Response) => {
  try {
    const restaurantId = req.user!.restaurantId;
    if (!restaurantId) {
      return res.status(400).json({ error: 'Restaurant context required' });
    }

    const [loyaltySettings, walletSettings, msgSettings, redeemKilled, couponKilled, walletKilled, giftCardKilled] = await Promise.all([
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

    const loyaltyEnabled = loyaltySettings.isEnabled !== false;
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
      branchId: req.user!.branchId || null,
      permissions: effectivePermissions,
      flags: {
        loyaltyEnabled,
        couponsEnabled: loyaltyEnabled && loyaltySettings.couponsEnabled !== false && !couponKilled,
        rewardsEnabled: loyaltyEnabled && loyaltySettings.rewardsEnabled !== false,
        stampsEnabled: loyaltyEnabled && loyaltySettings.stampsEnabled !== false,
        milestonesEnabled: loyaltyEnabled && loyaltySettings.milestonesEnabled !== false,
        walletEnabled: Boolean(walletSettings.walletEnabled) && !walletKilled,
        giftCardsEnabled: Boolean(walletSettings.giftCardsEnabled) && !giftCardKilled,
        messagingEnabled,
        insightsEnabled: loyaltySettings.insightsEnabled !== false,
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
