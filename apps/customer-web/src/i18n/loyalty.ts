export const LOYALTY_STRINGS = {
  rewardsTitle: 'Rewards & Loyalty',
  availablePoints: 'Available Points',
  heldPointsNote: (pts: number) => `${pts} pts currently held on a pending payment`,
  tierProgress: {
    spendMore: (amount: number, nextTier: string) =>
      `Spend ₹${amount.toLocaleString()} more to unlock ${nextTier}`,
    topTier: 'Top membership tier unlocked',
    rollingNote: (validUntil: string, retainSpend: number) =>
      retainSpend > 0
        ? `Rolling tier valid until ${validUntil}. Spend ₹${retainSpend.toLocaleString()} more to retain.`
        : `Rolling tier valid until ${validUntil}. Requirement met!`,
  },
  expiringBanner: (pts: number, dateStr: string) =>
    `${pts} points expiring by ${dateStr}. Redeem before they expire!`,
  perksTitle: 'Your Tier Perks',
  historyTitle: 'Points History',
  noHistory: 'No loyalty activity yet.',
  loadMore: 'Load more',
  txLabels: {
    EARNED: 'Points Earned',
    BONUS: 'Bonus Points',
    REDEEMED: 'Points Redeemed',
    EXPIRED: 'Points Expired',
    REVERSAL: 'Order Reversal',
    ADJUSTMENT: 'Manual Adjustment',
  } as Record<string, string>,
  howItWorksTitle: 'How It Works',
  howItWorksEarn: (ptsPerRupee: number) =>
    `Earn ${(ptsPerRupee * 100).toFixed(0)} points for every ₹100 spent`,
  howItWorksRedeem: (valuePerPt: number, minPts: number) =>
    `1 point = ₹${valuePerPt.toFixed(2)} discount (min ${minPts} pts to redeem)`,
  howItWorksExpiry: (months: number) =>
    months > 0 ? `Points expire ${months} months after earning` : 'Points never expire',
  referralTitle: 'Refer Friends & Earn',
  referralCopy: 'Copy Code',
  referralCopied: 'Copied!',
  referralWhatsApp: 'Share on WhatsApp',
  referralShare: 'Share',
  referralShareMessage: (restaurantName: string, code: string, bonus: number) =>
    `Order from ${restaurantName || 'our restaurant'} using my referral code ${code}${
      bonus > 0 ? ` and earn ${bonus} bonus loyalty points` : ''
    }!`,
  checkout: {
    redeemToggle: 'Redeem Loyalty Points',
    availableLabel: (avail: number, max: number) =>
      `Available: ${avail.toLocaleString()} pts (Max usable here: ${max.toLocaleString()} pts)`,
    discountApplied: (pts: number, discount: number) =>
      `Using ${pts} pts for -₹${discount.toFixed(2)} discount`,
    earnPreview: (pts: number) => `You will earn ${pts} points on this order`,
    payAtCounterNote: (pts: number) =>
      `Pay at counter orders earn ~${pts} pts upon settlement. Pay online to redeem points now.`,
  },
  coupons: {
    sectionTitle: 'Promo Coupons',
    placeholder: 'Enter promo code',
    apply: 'Apply',
    remove: 'Remove',
    appliedLabel: (code: string, discount: number) => `${code} applied (−₹${discount.toFixed(2)})`,
    availableOffers: 'Available Offers',
    payAtCounterLabel: 'Add coupon code (staff will verify at counter)',
  },
  tracking: {
    pointsEarnedBadge: (pts: number) => `You earned +${pts} loyalty points on this order!`,
  },
};
