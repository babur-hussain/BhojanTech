import { formatActiveMoney } from '../utils/currency';

const fmt = (n: number, decimals?: number) => formatActiveMoney(n, decimals !== undefined ? { decimals } : undefined);

export const LOYALTY_STRINGS = {
  defaultProgramName: 'Loyalty Club',
  defaultProgramNameHi: 'लॉयल्टी क्लब',
  programTitle: (programName?: string | null, lang: 'en' | 'hi' = 'en') =>
    programName && programName.trim()
      ? programName.trim()
      : lang === 'hi'
        ? 'लॉयल्टी क्लब'
        : 'Loyalty Club',
  rewardsTitle: 'Rewards & Loyalty',
  availablePoints: 'Available Points',
  heldPointsNote: (pts: number) => `${pts} pts currently held on a pending payment`,
  tierProgress: {
    spendMore: (amount: number, nextTier: string) =>
      `Spend ${fmt(amount, 0)} more to unlock ${nextTier}`,
    topTier: 'Top membership tier unlocked',
    rollingNote: (validUntil: string, retainSpend: number) =>
      retainSpend > 0
        ? `Rolling tier valid until ${validUntil}. Spend ${fmt(retainSpend, 0)} more to retain.`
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
    `Earn ${(ptsPerRupee * 100).toFixed(0)} points for every ${fmt(100, 0)} spent`,
  howItWorksRedeem: (valuePerPt: number, minPts: number) =>
    `1 point = ${fmt(valuePerPt)} discount (min ${minPts} pts to redeem)`,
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
      `Using ${pts} pts for -${fmt(discount)} discount`,
    earnPreview: (pts: number) => `You will earn ${pts} points on this order`,
    payAtCounterNote: (pts: number) =>
      `Pay at counter orders earn ~${pts} pts upon settlement. Pay online to redeem points now.`,
  },
  coupons: {
    sectionTitle: 'Promo Coupons',
    placeholder: 'Enter promo code',
    apply: 'Apply',
    remove: 'Remove',
    appliedLabel: (code: string, discount: number) => `${code} applied (−${fmt(discount)})`,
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
    voucherApplied: (code: string, discount: number) => `Voucher ${code} (−${fmt(discount)})`,
    addFreeItem: (name: string) => `Add ${name} to cart`,
    payAtCounterVoucher: 'Select or enter voucher code (staff will verify)',
  },
  wallet: {
    title: 'Store Wallet',
    disabled: 'Store wallet is not enabled at this restaurant yet.',
    frozenBanner: 'Your wallet is currently frozen. Please contact the restaurant.',
    availableLabel: 'Available Balance',
    heldNote: (amt: number) => `${fmt(amt)} held for an active checkout`,
    bucketsTitle: 'Balance Breakdown & Spend Order',
    spendOrderHint: 'Bonus (soonest expiry first) → Gift Cards → Paid Top-ups',
    paidLabel: 'Paid',
    giftLabel: 'Gift',
    bonusLabel: 'Bonus',
    topupTitle: 'Add Money to Wallet',
    customPlaceholder: 'Custom amount',
    addMoneyBtn: (amt: number) => `Add ${fmt(amt, 0)} Online`,
    bonusExpiryTitle: 'Expiring Bonus Lots',
    historyTitle: 'Wallet Transactions',
    emptyHistory: 'No wallet transactions yet.',
    loadMore: 'Load More',
    termsTitle: 'Wallet Terms & Policy',
    payWithWalletToggle: 'Pay with Store Wallet',
    walletBalanceHint: (avail: number) => `Available: ${fmt(avail)}`,
    payFullWalletBtn: (amt: number) => `Pay ${fmt(amt)} with Wallet`,
    paySplitBtn: (walletAmt: number, onlineAmt: number) =>
      `Pay ${fmt(walletAmt)} Wallet + ${fmt(onlineAmt)} Online`,
    minRazorpayHint: `Remaining online amount must be ${fmt(0)} (full wallet) or at least ${fmt(1)} for online payment.`,
    topupLink: 'Top up wallet',
  },
  giftCards: {
    title: 'Gift Cards',
    disabled: 'Gift cards are not enabled at this restaurant yet.',
    redeemTitle: 'Redeem Gift Card',
    redeemPlaceholder: 'Enter 16-char code (e.g. AB3C-D4EF-GH5J-K6MN)',
    redeemBtn: 'Redeem to Wallet',
    redeemedSuccess: (amt: number, bal: number) =>
      `${fmt(amt)} added to your Gift balance! Available wallet: ${fmt(bal)}`,
    buyTitle: 'Buy a Gift Card',
    recipientName: 'Recipient Name',
    recipientPhone: 'Recipient Phone',
    messagePlaceholder: 'Personal message (optional)',
    buyBtn: (amt: number) => `Buy ${fmt(amt, 0)} Gift Card`,
    revealTitle: 'Gift Card Ready!',
    revealCopyOnce: 'Copy or share this code now — for security, the full code is shown only once.',
    shareWhatsApp: 'Share on WhatsApp',
  },
  messaging: {
    en: {
      preferencesTitle: 'Notification Preferences',
      languageLabel: 'Preferred Language',
      channelsTitle: 'WhatsApp & SMS Updates',
      whatsappLoyaltyLabel: 'WhatsApp: loyalty points, vouchers, stamps & wallet balance updates',
      whatsappMarketingLabel: 'WhatsApp: special offers, birthday rewards & win-back gifts',
      smsLoyaltyLabel: 'SMS: loyalty points & reward balance updates',
      smsMarketingLabel: 'SMS: promotional offers & festive discounts',
      saveBtn: 'Save Preferences',
      savedSuccess: 'Your preferences have been updated.',
      historyTitle: 'Consent Activity',
      defaultNotice:
        'By opting in, you agree to receive the selected restaurant updates. You can withdraw consent anytime here or by replying STOP on WhatsApp.',
      loginOptInHeader: 'Communication Preferences (Optional)',
      unsubInvalidTitle: 'Invalid or Expired Link',
      unsubInvalidBody: 'This unsubscribe link is invalid or has expired. You can update preferences anytime from My Account.',
      unsubConfirmTitle: (name: string) => `Unsubscribe from ${name}`,
      unsubConfirmBody:
        'Confirm below to stop receiving marketing and loyalty notification messages from this restaurant on WhatsApp. Order receipts remain unaffected.',
      unsubConfirmBtn: 'Confirm Unsubscribe',
      unsubDoneTitle: 'You have been unsubscribed',
      unsubDoneBody: (name: string) =>
        `You will no longer receive promotional or loyalty messages from ${name}.`,
      resubDoneTitle: 'Welcome back!',
      resubDoneBody: (name: string) =>
        `You have been re-subscribed to updates and offers from ${name}.`,
    },
    hi: {
      preferencesTitle: 'सूचना प्राथमिकताएं',
      languageLabel: 'पसंदीदा भाषा',
      channelsTitle: 'व्हाट्सऐप और एसएमएस अपडेट',
      whatsappLoyaltyLabel: 'व्हाट्सऐप: लॉयल्टी पॉइंट्स, वाउचर, स्टैम्प और वॉलेट अपडेट',
      whatsappMarketingLabel: 'व्हाट्सऐप: विशेष ऑफ़र और जन्मदिन उपहार',
      smsLoyaltyLabel: 'एसएमएस: लॉयल्टी पॉइंट्स और रिवॉर्ड अपडेट',
      smsMarketingLabel: 'एसएमएस: प्रमोशनल ऑफ़र और छूट',
      saveBtn: 'प्राथमिकताएं सहेजें',
      savedSuccess: 'आपकी प्राथमिकताएं सहेजी गई हैं।',
      historyTitle: 'सहमति इतिहास',
      defaultNotice:
        'विकल्प चुनकर आप चयनित अपडेट प्राप्त करने के लिए सहमत हैं। आप कभी भी यहां या व्हाट्सऐप पर STOP भेजकर सहमति वापस ले सकते हैं।',
      loginOptInHeader: 'सूचना प्राथमिकताएं (वैकल्पिक)',
      unsubInvalidTitle: 'अमान्य या समाप्त लिंक',
      unsubInvalidBody: 'यह अनसब्स्क्राइब लिंक अमान्य या समाप्त हो गया है।',
      unsubConfirmTitle: (name: string) => `${name} से सदस्यता समाप्त करें`,
      unsubConfirmBody:
        'इस रेस्तरां से प्रमोशनल और लॉयल्टी व्हाट्सऐप संदेश बंद करने के लिए नीचे पुष्टि करें।',
      unsubConfirmBtn: 'अनसब्स्क्राइब की पुष्टि करें',
      unsubDoneTitle: 'आप अनसब्स्क्राइब हो गए हैं',
      unsubDoneBody: (name: string) => `अब आपको ${name} से प्रमोशनल संदेश नहीं मिलेंगे।`,
      resubDoneTitle: 'पुनः स्वागत है!',
      resubDoneBody: (name: string) => `आप फिर से ${name} के अपडेट के लिए जुड़ गए हैं।`,
    },
  },
  nudges: {
    en: {
      title: 'Personal Reminders',
      POINTS_NEAR_REWARD: (p: Record<string, any>) =>
        `You are just ${p.pointsNeeded} points away from claiming "${p.rewardName}"!`,
      POINTS_EXPIRING: (p: Record<string, any>) =>
        `${p.points} points expiring on ${p.date}. Redeem before they expire!`,
      VOUCHER_EXPIRING: (p: Record<string, any>) =>
        `You have ${p.count} voucher(s) expiring within 3 days.`,
      BONUS_EXPIRING: (p: Record<string, any>) =>
        `${fmt(Number(p.amountINR || 0))} wallet bonus expiring soon — use it on your next order!`,
      STAMP_NEAR: (p: Record<string, any>) =>
        `Only ${p.remaining} more stamp(s) needed to complete ${p.programName}!`,
      TIER_NEAR: (p: Record<string, any>) =>
        `Spend ${fmt(Number(p.amountINR || 0), 0)} more to unlock ${p.tierName} tier.`,
      BIRTHDAY: () => 'Happy Birthday Month! Enjoy your special celebration rewards.',
    },
    hi: {
      title: 'आपके लिए रिमाइंडर',
      POINTS_NEAR_REWARD: (p: Record<string, any>) =>
        `"${p.rewardName}" पाने के लिए बस ${p.pointsNeeded} पॉइंट्स और चाहिए!`,
      POINTS_EXPIRING: (p: Record<string, any>) =>
        `${p.points} पॉइंट्स ${p.date} को समाप्त हो रहे हैं। समय से पहले रिडीम करें!`,
      VOUCHER_EXPIRING: (p: Record<string, any>) =>
        `आपके ${p.count} वाउचर अगले 3 दिनों में समाप्त हो रहे हैं।`,
      BONUS_EXPIRING: (p: Record<string, any>) =>
        `${fmt(Number(p.amountINR || 0))} वॉलेट बोनस जल्द समाप्त हो रहा है — अगले ऑर्डर पर उपयोग करें!`,
      STAMP_NEAR: (p: Record<string, any>) =>
        `${p.programName} पूरा करने के लिए बस ${p.remaining} और स्टैम्प चाहिए!`,
      TIER_NEAR: (p: Record<string, any>) =>
        `${p.tierName} टियर अनलॉक करने के लिए ${fmt(Number(p.amountINR || 0), 0)} और खर्च करें।`,
      BIRTHDAY: () => 'जन्मदिन माह की शुभकामनाएं! अपने विशेष रिवॉर्ड का आनंद लें।',
    },
  },
};
