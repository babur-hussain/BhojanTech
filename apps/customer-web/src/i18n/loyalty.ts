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
    REWARD_CLAIM: 'Reward Claimed',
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
  tabs: {
    rewards: 'Rewards',
    vouchers: 'My Vouchers',
    stamps: 'Stamp Cards',
  },
  catalogue: {
    title: 'Rewards Catalogue',
    empty: 'No rewards available right now.',
    claimBtn: (pts: number) => `Claim for ${pts} pts`,
    confirmTitle: 'Confirm Reward Claim',
    confirmBody: (name: string, pts: number) => `Spend ${pts.toLocaleString()} loyalty points to claim "${name}"?`,
    confirmAction: 'Spend Points & Claim',
    cancel: 'Cancel',
    successTitle: 'Voucher Unlocked!',
    locked: {
      INSUFFICIENT_POINTS: 'Not enough points',
      TIER_REQUIRED: 'Higher tier required',
      OUT_OF_STOCK: 'Out of stock',
      LIMIT_REACHED: 'Limit reached',
      COOLDOWN: 'On cooldown',
      NOT_STARTED: 'Coming soon',
      EXPIRED: 'Offer ended',
    } as Record<string, string>,
  },
  vouchers: {
    empty: 'No vouchers in this category yet.',
    copyCode: 'Copy Code',
    copied: 'Copied!',
    expiresOn: (d: string) => `Valid until ${d}`,
    filters: {
      ACTIVE: 'Active',
      USED: 'Used',
      EXPIRED: 'Expired',
    },
  },
  stamps: {
    title: 'Your Stamp Cards',
    empty: 'No active stamp programs yet.',
    completedTitle: 'Completed Cards',
    progress: (cur: number, req: number) => `${cur} of ${req} stamps collected`,
    rewardPrefix: 'Completion reward:',
  },
  offers: {
    title: 'Offers (Coupon or Voucher)',
    exclusiveNote: 'Choose either one promo coupon or one reward voucher per order.',
    myVouchers: 'Your Vouchers',
    voucherApplied: (code: string, discount: number) => `Voucher ${code} (−₹${discount.toFixed(2)})`,
    addFreeItem: (name: string) => `Add ${name} to cart`,
    payAtCounterVoucher: 'Select or enter voucher code (staff will verify)',
  },
  wallet: {
    title: 'Store Wallet',
    disabled: 'Store wallet is not enabled at this restaurant yet.',
    frozenBanner: 'Your wallet is currently frozen. Please contact the restaurant.',
    availableLabel: 'Available Balance',
    heldNote: (amt: number) => `₹${amt.toFixed(2)} held for an active checkout`,
    bucketsTitle: 'Balance Breakdown & Spend Order',
    spendOrderHint: 'Bonus (soonest expiry first) → Gift Cards → Paid Top-ups',
    paidLabel: 'Paid',
    giftLabel: 'Gift',
    bonusLabel: 'Bonus',
    topupTitle: 'Add Money to Wallet',
    customPlaceholder: 'Custom amount (₹)',
    addMoneyBtn: (amt: number) => `Add ₹${amt.toFixed(0)} via Razorpay`,
    bonusExpiryTitle: 'Expiring Bonus Lots',
    historyTitle: 'Wallet Transactions',
    emptyHistory: 'No wallet transactions yet.',
    loadMore: 'Load More',
    termsTitle: 'Wallet Terms & Policy',
    payWithWalletToggle: 'Pay with Store Wallet',
    walletBalanceHint: (avail: number) => `Available: ₹${avail.toFixed(2)}`,
    payFullWalletBtn: (amt: number) => `Pay ₹${amt.toFixed(2)} with Wallet`,
    paySplitBtn: (walletAmt: number, onlineAmt: number) =>
      `Pay ₹${walletAmt.toFixed(2)} Wallet + ₹${onlineAmt.toFixed(2)} Online`,
    minRazorpayHint: 'Remaining online amount must be ₹0 (full wallet) or at least ₹1.00 for Razorpay.',
    topupLink: 'Top up wallet',
  },
  giftCards: {
    title: 'Gift Cards',
    disabled: 'Gift cards are not enabled at this restaurant yet.',
    redeemTitle: 'Redeem Gift Card',
    redeemPlaceholder: 'Enter 16-char code (e.g. AB3C-D4EF-GH5J-K6MN)',
    redeemBtn: 'Redeem to Wallet',
    redeemedSuccess: (amt: number, bal: number) =>
      `₹${amt.toFixed(2)} added to your Gift balance! Available wallet: ₹${bal.toFixed(2)}`,
    buyTitle: 'Buy a Gift Card',
    recipientName: 'Recipient Name',
    recipientPhone: 'Recipient Phone (10 digits)',
    messagePlaceholder: 'Personal message (optional)',
    buyBtn: (amt: number) => `Buy ₹${amt.toFixed(0)} Gift Card`,
    revealTitle: 'Gift Card Ready!',
    revealCopyOnce: 'Copy or share this code now — for security, the full code is shown only once.',
    shareWhatsApp: 'Share on WhatsApp',
  },
};
