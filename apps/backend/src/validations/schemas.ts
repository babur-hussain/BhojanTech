import { z } from 'zod';

// Accepts both standard 10-digit Indian mobile numbers AND global E.164/international phone numbers
const GLOBAL_PHONE_REGEX = /^(?:\+?[1-9]\d{6,14}|[6-9]\d{9})$/;

// ─── Auth Schemas ─────────────────────────────────────────────────────────────

export const loginSchema = z.object({
  body: z.object({
    firebaseToken: z.string().min(1, 'Firebase token is required'),
    accountMode: z.enum(['owner', 'staff']).optional(),
    clientType: z.enum(['web', 'android', 'ios']).optional(),
    deviceType: z.enum(['web', 'android', 'ios']).optional(),
    deviceName: z.string().max(120).optional(),
    deviceLabel: z.string().max(120).optional(),
  }),
});

export const inviteStaffSchema = z.object({
  body: z.object({
    phoneNumber: z.string().regex(GLOBAL_PHONE_REGEX, 'Invalid mobile number (enter 10-digit local or E.164 with +country code)').optional(),
    phone: z.string().regex(GLOBAL_PHONE_REGEX, 'Invalid mobile number (enter 10-digit local or E.164 with +country code)').optional(),
    name: z.string().min(1, 'Name is required').max(100),
    role: z.enum(['WAITER', 'KITCHEN_STAFF', 'BRANCH_MANAGER', 'MANAGER', 'ACCOUNTANT']),
    branchId: z.string().optional(),
    email: z.string().email().optional().or(z.literal('')),
  }).refine((b) => Boolean(b.phoneNumber || b.phone), {
    message: 'Phone number is required',
    path: ['phoneNumber'],
  }),
});

// ─── Order Schemas ────────────────────────────────────────────────────────────

const orderItemSchema = z.object({
  menuItemId: z.string().min(1).optional(),
  name: z.string().min(1),
  variantName: z.string().optional(),
  quantity: z.number().int().min(1).max(100),
  priceAtOrderTime: z.number().min(0),
  notes: z.string().max(500).optional(),
  gstSlab: z.number().optional(),
});

export const createOrderSchema = z.object({
  body: z.object({
    tableId: z.string().min(1, 'Table ID is required'),
    items: z.array(orderItemSchema).min(1, 'At least one item required'),
    guestCount: z.number().int().min(1).max(50).optional(),
    customerName: z.string().trim().max(100).optional(),
    customerPhone: z.string().trim().regex(GLOBAL_PHONE_REGEX, 'Invalid phone number').optional().or(z.literal('')),
    sendToKitchen: z.boolean().optional(),
  }),
});

export const createTakeawaySchema = z.object({
  body: z.object({
    items: z.array(orderItemSchema).optional().default([]),
    retailItems: z.array(z.any()).optional().default([]),
    customerName: z.string().max(100).optional(),
    customerPhone: z.string().regex(GLOBAL_PHONE_REGEX).optional(),
  }).refine(data => data.items.length > 0 || data.retailItems.length > 0, {
    message: "At least one item required",
    path: ["items"]
  }),
});

export const addItemsSchema = z.object({
  body: z.object({
    items: z.array(orderItemSchema).min(1),
    guestCount: z.number().int().min(1).max(50).optional(),
    customerName: z.string().trim().max(100).optional(),
    customerPhone: z.string().trim().regex(GLOBAL_PHONE_REGEX, 'Invalid phone number').optional().or(z.literal('')),
    sendToKitchen: z.boolean().optional(),
  }),
});

export const updateOrderItemSchema = z.object({
  body: z.object({
    quantity: z.number().int().min(1).max(100).optional(),
    notes: z.string().max(500).optional(),
  }).refine((b) => b.quantity !== undefined || b.notes !== undefined, {
    message: 'Provide quantity or notes to update',
  }),
});

export const generateKOTSchema = z.object({
  body: z.object({
    itemIds: z.array(z.string()).min(1),
  }),
});

// ─── Online Order Schemas ─────────────────────────────────────────────────────

const consentPayloadSchema = z.object({
  whatsappMarketing: z.boolean().optional(),
  whatsappLoyaltyUpdates: z.boolean().optional(),
  smsMarketing: z.boolean().optional(),
  smsLoyaltyUpdates: z.boolean().optional(),
  preferredLanguage: z.enum(['en', 'hi']).optional(),
}).optional();

export const createOnlineOrderSchema = z.object({
  body: z.object({
    restaurantId: z.string().min(1, 'Restaurant ID is required'),
    tableId: z.string().optional(),
    items: z.array(z.object({
      menuItemId: z.string().min(1),
      name: z.string().min(1),
      variantName: z.string().optional(),
      quantity: z.number().int().min(1).max(100),
      priceAtOrderTime: z.number().min(0),
      notes: z.string().max(500).optional(),
    })).min(1),
    customerName: z.string().min(1).max(100),
    customerPhone: z.string().regex(GLOBAL_PHONE_REGEX, 'Invalid phone number'),
    pickupTime: z.string().optional(),
    paymentMode: z.enum(['RAZORPAY', 'STRIPE', 'ONLINE', 'PAY_AT_COUNTER', 'WALLET']),
    returnBaseUrl: z.string().url().max(300).optional(),
    redeemPoints: z.number().int().min(0).optional(),
    couponCode: z.string().trim().max(32).optional(),
    voucherCode: z.string().trim().max(32).optional(),
    walletAmountINR: z.number().min(0).optional(),
    consent: consentPayloadSchema,
  }),
});

// ─── Customer Auth Schemas ────────────────────────────────────────────────────

export const sendOTPSchema = z.object({
  body: z.object({
    phone: z.string().regex(GLOBAL_PHONE_REGEX, 'Invalid phone number'),
    restaurantId: z.string().min(1, 'Restaurant ID is required'),
  }),
});

export const verifyOTPSchema = z.object({
  body: z.object({
    phone: z.string().regex(GLOBAL_PHONE_REGEX),
    restaurantId: z.string().min(1),
    otp: z.string().length(6, 'OTP must be 6 digits'),
    consent: consentPayloadSchema,
  }),
});

// ─── Billing Schemas ──────────────────────────────────────────────────────────

export const createRazorpayOrderSchema = z.object({
  body: z.object({
    amountINR: z.number().positive('Amount must be positive'),
  }),
});

export const finalizeBillSchema = z.object({
  body: z.object({
    paymentMode: z.enum(['CASH', 'UPI', 'CARD', 'RAZORPAY', 'WALLET', 'SPLIT', 'ADVANCE']),
    splitDetails: z.array(z.object({
      mode: z.enum(['CASH', 'UPI', 'CARD', 'WALLET', 'ADVANCE']),
      amount: z.number().min(0),
    })).optional(),
    redeemPoints: z.number().int().min(0).optional(),
    walletAmountINR: z.number().min(0).optional(),
    walletOtpToken: z.string().trim().max(1024).optional(),
    customerPhone: z.string().regex(GLOBAL_PHONE_REGEX).optional(),
    customerName: z.string().max(100).optional(),
    referralCode: z.string().trim().max(32).optional(),
    couponCode: z.string().trim().max(32).optional(),
    voucherCode: z.string().trim().max(32).optional(),
    removeAutoCoupon: z.boolean().optional(),
    sendToKitchen: z.boolean().optional(),
    consent: consentPayloadSchema,
  }),
});

// ─── Loyalty Settings Schema ──────────────────────────────────────────────────

const tierConfigSchema = z.object({
  name: z.enum(['BRONZE', 'SILVER', 'GOLD', 'PLATINUM']),
  minSpend: z.number().min(0, 'Tier minSpend must be >= 0'),
  maxSpend: z.number().refine((v) => v === -1 || v >= 0, 'Tier maxSpend must be -1 or >= 0'),
  discountPercent: z.number().min(0, 'Tier discountPercent must be 0-100').max(100, 'Tier discountPercent must be 0-100'),
  earnMultiplier: z.number().min(0, 'Tier earnMultiplier must be >= 0').optional(),
  perks: z.array(z.string()).default([]),
});

export const loyaltySettingsBodySchema = z.object({
  isEnabled: z.boolean().optional(),
  programName: z
    .union([z.string().trim().max(40, 'programName must be at most 40 characters'), z.null()])
    .optional(),
  pointsPerRupee: z.number().positive('pointsPerRupee must be > 0').optional(),
  earnOn: z.enum(['GRAND_TOTAL', 'SUBTOTAL_AFTER_DISCOUNT', 'SUBTOTAL_BEFORE_DISCOUNT']).optional(),
  earnExcludesTax: z.boolean().optional(),
  earnExcludesRedeemedAmount: z.boolean().optional(),
  excludedCategoryIds: z.array(z.string()).optional(),
  maxMultiplier: z.number().min(1, 'maxMultiplier must be >= 1').optional(),
  tierDiscountStacksWithPoints: z.boolean().optional(),
  tierMode: z.enum(['LIFETIME', 'ROLLING']).optional(),
  tierWindowMonths: z.number().int().min(1, 'tierWindowMonths must be 1-60').max(60, 'tierWindowMonths must be 1-60').optional(),
  tierGraceDays: z.number().int().min(0, 'tierGraceDays must be 0-180').max(180, 'tierGraceDays must be 0-180').optional(),
  tierQualifiesOn: z.enum(['GRAND_TOTAL', 'EARN_BASE']).optional(),
  maxManualAdjustmentPoints: z.number().int().min(1, 'maxManualAdjustmentPoints must be >= 1').optional(),
  pointsPerRupeeRedemption: z.number().positive('pointsPerRupeeRedemption must be > 0').optional(),
  minimumRedemptionPoints: z.number().min(0, 'minimumRedemptionPoints must be >= 0').optional(),
  maxRedemptionPercent: z.number().min(0, 'maxRedemptionPercent must be 0-100').max(100, 'maxRedemptionPercent must be 0-100').optional(),
  reuseCodeAfterCancel: z.boolean().optional(),
  couponsEnabled: z.boolean().optional(),
  rewardsEnabled: z.boolean().optional(),
  stampsEnabled: z.boolean().optional(),
  milestonesEnabled: z.boolean().optional(),
  insightsEnabled: z.boolean().optional(),
  refundPointsOnVoucherExpiry: z.boolean().optional(),
  voucherExtensionDaysOnOrderCancel: z.number().int().min(0, 'voucherExtensionDaysOnOrderCancel must be 0-30').max(30, 'voucherExtensionDaysOnOrderCancel must be 0-30').optional(),
  maxActiveVouchersPerCustomer: z.number().int().min(1, 'maxActiveVouchersPerCustomer must be 1-50').max(50, 'maxActiveVouchersPerCustomer must be 1-50').optional(),
  maxManualVouchersPerDay: z.number().int().min(1, 'maxManualVouchersPerDay must be 1-500').max(500, 'maxManualVouchersPerDay must be 1-500').optional(),
  expiryMonths: z.number().int().min(0, 'expiryMonths must be >= 0').optional(),
  firstVisitBonusPoints: z.number().min(0, 'firstVisitBonusPoints must be >= 0').optional(),
  referralBonusPoints: z.number().min(0, 'referralBonusPoints must be >= 0').optional(),
  refereeBonusPoints: z.number().min(0, 'refereeBonusPoints must be >= 0').optional(),
  birthdayMultiplier: z.number().positive('birthdayMultiplier must be > 0').optional(),
  festivalOffers: z
    .array(
      z.object({
        name: z.string().min(1),
        multiplier: z.number().positive('Festival multiplier must be > 0'),
        from: z.coerce.date(),
        to: z.coerce.date(),
      })
    )
    .optional(),
  tiers: z
    .array(tierConfigSchema)
    .min(1, 'At least one tier is required')
    .superRefine((tiers, ctx) => {
      for (let i = 0; i < tiers.length; i++) {
        const cur = tiers[i];
        if (cur.maxSpend !== -1 && cur.maxSpend < cur.minSpend) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: `Tier ${cur.name} maxSpend must be >= minSpend or -1`,
          });
        }
        if (cur.maxSpend === -1 && i !== tiers.length - 1) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: `Only the highest tier can have unlimited maxSpend (-1)`,
          });
        }
        if (i > 0) {
          const prev = tiers[i - 1];
          if (cur.minSpend <= prev.minSpend) {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              message: `Tiers must be sorted by minSpend ascending`,
            });
          }
          if (prev.maxSpend !== -1 && cur.minSpend <= prev.maxSpend) {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              message: `Tiers ${prev.name} and ${cur.name} have overlapping spend ranges`,
            });
          }
        }
      }
    })
    .optional(),
  smsLanguage: z.enum(['EN', 'HI']).optional(),
  msg91AuthKey: z.string().optional(),
  msg91SenderId: z.string().optional(),
  msg91TemplateOtp: z.string().optional(),
  msg91TemplateCampaign: z.string().optional(),
  msg91TemplatePoints: z.string().optional(),
  offerBudgetPerCustomerQuarterINR: z.number().min(0).max(100000).optional(),
  maxOffersPerCustomerPerMonth: z.number().int().min(0).max(50).optional(),
  maxPointsRedeemedPerCustomerPerDay: z.number().int().min(1).nullable().optional(),
  redemptionOtpThresholdPoints: z.number().int().min(1).nullable().optional(),
  anomalySettings: z
    .object({
      minSampleSize: z.number().int().min(3).max(100).optional(),
      zScoreThreshold: z.number().min(1.5).max(10).optional(),
      ownerWhatsAppAlerts: z.boolean().optional(),
    })
    .optional(),
  aiInsightsEnabled: z.boolean().optional(),
  aiDailyLimit: z.number().int().min(1).max(50).optional(),
});

const hhmmRegex = /^([01]\d|2[0-3]):[0-5]\d$/;

export const loyaltyRuleBodySchema = z.object({
  name: z.string().trim().min(1, 'Rule name is required').max(120),
  isActive: z.boolean().optional().default(true),
  priority: z.number().int().min(0).optional().default(100),
  branchIds: z.array(z.string()).optional().default([]),
  effect: z.object({
    type: z.enum(['MULTIPLIER', 'FLAT_BONUS', 'RATE_OVERRIDE']),
    value: z.number().positive('Effect value must be > 0'),
  }),
  stacking: z.enum(['EXCLUSIVE', 'STACKABLE']).optional().default('STACKABLE'),
  conditions: z
    .object({
      orderTypes: z.array(z.enum(['DINE_IN', 'TAKEAWAY', 'DELIVERY'])).optional(),
      channels: z.array(z.enum(['POS', 'ONLINE', 'QR'])).optional(),
      categoryIds: z.array(z.string()).optional(),
      menuItemIds: z.array(z.string()).optional(),
      tiers: z.array(z.enum(['BRONZE', 'SILVER', 'GOLD', 'PLATINUM'])).optional(),
      segments: z.array(z.enum(['VIP', 'REGULAR', 'OCCASIONAL', 'LAPSED', 'NEW'])).optional(),
      daysOfWeek: z.array(z.number().int().min(0).max(6)).optional(),
      timeFrom: z.string().regex(hhmmRegex, 'timeFrom must be HH:mm').optional(),
      timeTo: z.string().regex(hhmmRegex, 'timeTo must be HH:mm').optional(),
      minBillINR: z.number().min(0).optional(),
      dateFrom: z.coerce.date().optional(),
      dateTo: z.coerce.date().optional(),
      firstVisitOnly: z.boolean().optional(),
      birthdayMonthOnly: z.boolean().optional(),
    })
    .optional()
    .default({}),
  maxPointsPerOrder: z.number().int().min(0).optional(),
});

export const loyaltySimulateBodySchema = z.object({
  branchId: z.string().optional(),
  customerId: z.string().optional(),
  phone: z.string().optional(),
  channel: z.enum(['POS', 'ONLINE', 'QR']).optional().default('POS'),
  orderType: z.enum(['DINE_IN', 'TAKEAWAY', 'DELIVERY']).optional().default('DINE_IN'),
  lines: z
    .array(
      z.object({
        menuItemId: z.string().optional(),
        categoryId: z.string().optional(),
        quantity: z.number().int().min(1),
        lineTotalINR: z.number().min(0),
      })
    )
    .optional()
    .default([]),
  subtotalINR: z.number().min(0),
  discountsINR: z.number().min(0).optional().default(0),
  taxINR: z.number().min(0).optional().default(0),
  grandTotalINR: z.number().min(0),
  requestedRedeemPoints: z.number().int().min(0).optional().default(0),
  at: z.coerce.date().optional(),
  isFirstVisit: z.boolean().optional().default(false),
  isBirthdayMonth: z.boolean().optional().default(false),
});

export const loyaltyAdjustBodySchema = z.object({
  points: z.number().int().refine((v) => v !== 0, 'points must be non-zero'),
  reason: z.string().trim().min(5, 'Reason must be at least 5 characters').max(500),
  idempotencyKey: z.string().trim().min(4, 'idempotencyKey is required').max(128),
});

export const loyaltyIncidentResolveSchema = z.object({
  resolutionNote: z.string().trim().min(5, 'Resolution note must be at least 5 characters').max(500),
  action: z.enum(['WRITTEN_OFF', 'RECOVERED']),
});

// ─── Coupon Schemas ───────────────────────────────────────────────────────────

export const couponBodySchema = z
  .object({
    branchIds: z.array(z.string()).optional().default([]),
    name: z.string().trim().min(2, 'Coupon name must be at least 2 characters').max(120),
    description: z.string().trim().max(500).optional(),
    internalNote: z.string().trim().max(500).optional(),
    isActive: z.boolean().optional().default(true),
    codeMode: z.enum(['SHARED', 'UNIQUE']).optional().default('SHARED'),
    code: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z0-9]{4,20}$/, 'Code must be 4-20 alphanumeric characters')
      .optional(),
    type: z.enum(['PERCENT', 'FLAT', 'BOGO']),
    value: z.number().min(0, 'Value must be >= 0').optional().default(0),
    maxDiscountINR: z.number().positive('maxDiscountINR must be > 0').nullable().optional(),
    bogo: z
      .object({
        buyQty: z.number().int().min(1).max(20).default(1),
        getQty: z.number().int().min(1).max(20).default(1),
        getDiscountPercent: z.number().min(1).max(100).default(100),
        scope: z.enum(['SAME_ITEM', 'SAME_CATEGORY']).default('SAME_ITEM'),
        freeUnitRule: z.enum(['CHEAPEST']).default('CHEAPEST'),
      })
      .optional(),
    applicability: z
      .object({
        categoryIds: z.array(z.string()).optional().default([]),
        menuItemIds: z.array(z.string()).optional().default([]),
        excludedMenuItemIds: z.array(z.string()).optional().default([]),
        excludedCategoryIds: z.array(z.string()).optional().default([]),
      })
      .optional(),
    conditions: z
      .object({
        minBillINR: z.number().min(0).nullable().optional(),
        orderTypes: z.array(z.enum(['DINE_IN', 'TAKEAWAY', 'DELIVERY'])).optional().default([]),
        channels: z.array(z.enum(['POS', 'ONLINE', 'QR'])).optional().default([]),
        daysOfWeek: z.array(z.number().int().min(0).max(6)).optional().default([]),
        timeFrom: z.string().regex(hhmmRegex, 'timeFrom must be HH:mm').optional().or(z.literal('')),
        timeTo: z.string().regex(hhmmRegex, 'timeTo must be HH:mm').optional().or(z.literal('')),
      })
      .optional(),
    validFrom: z.coerce.date().optional(),
    validTo: z.coerce.date().nullable().optional(),
    totalUsageLimit: z.number().int().min(1).nullable().optional(),
    perCustomerLimit: z.number().int().min(1).nullable().optional().default(1),
    audience: z
      .object({
        type: z
          .enum(['ALL', 'NEW_CUSTOMERS', 'TIERS', 'SEGMENTS', 'SPECIFIC_CUSTOMERS'])
          .default('ALL'),
        tiers: z.array(z.string()).optional().default([]),
        segments: z.array(z.string()).optional().default([]),
        customerIds: z.array(z.string()).optional().default([]),
      })
      .optional(),
    requiresCustomer: z.boolean().optional().default(false),
    stacking: z
      .object({
        withTierDiscount: z.boolean().default(false),
        withPointsRedemption: z.boolean().default(true),
      })
      .optional()
      .default({ withTierDiscount: false, withPointsRedemption: true }),
    autoApply: z.boolean().optional().default(false),
    visibility: z.enum(['PUBLIC', 'PRIVATE']).optional().default('PUBLIC'),
  })
  .superRefine((data, ctx) => {
    if (data.codeMode === 'SHARED' && !data.code) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['code'],
        message: 'Coupon code is required when codeMode is SHARED',
      });
    }
    if (data.type === 'PERCENT' && (data.value <= 0 || data.value > 100)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['value'],
        message: 'Percentage discount value must be between 0.01 and 100',
      });
    }
    if (data.type === 'FLAT' && data.value <= 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['value'],
        message: 'Flat discount value must be > 0',
      });
    }
    if (data.validFrom && data.validTo && data.validFrom > data.validTo) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['validTo'],
        message: 'validTo must be on or after validFrom',
      });
    }
  });

export const generateCouponCodesSchema = z.object({
  count: z.number().int().min(1).max(10_000),
  assignedCustomerIds: z.array(z.string()).optional(),
});

export const customerQuoteBodySchema = z.object({
  branchId: z.string().optional(),
  orderType: z.enum(['DINE_IN', 'TAKEAWAY', 'DELIVERY']).optional().default('DELIVERY'),
  lines: z
    .array(
      z.object({
        menuItemId: z.string().optional(),
        categoryId: z.string().optional(),
        quantity: z.number().int().min(1),
        lineTotalINR: z.number().min(0),
      })
    )
    .optional()
    .default([]),
  subtotalINR: z.number().min(0),
  discountsINR: z.number().min(0).optional().default(0),
  taxINR: z.number().min(0).optional().default(0),
  grandTotalINR: z.number().min(0).optional(),
  redeemPoints: z.number().int().min(0).optional().default(0),
  couponCode: z.string().trim().max(32).optional(),
  voucherCode: z.string().trim().max(32).optional(),
});

// ─── Rewards, Vouchers, Stamps & Milestones Schemas ──────────────────────────

export const rewardTemplateSchema = z
  .object({
    name: z.string().trim().min(1).max(120).optional(),
    kind: z.enum(['FREE_ITEM', 'FLAT', 'PERCENT']),
    freeItem: z
      .object({
        menuItemId: z.string().min(1),
        name: z.string().optional(),
        quantity: z.number().int().min(1).max(20).optional().default(1),
      })
      .optional(),
    value: z.number().min(0).optional().default(0),
    maxDiscountINR: z.number().positive().nullable().optional(),
    applicability: z
      .object({
        categoryIds: z.array(z.string()).optional().default([]),
        menuItemIds: z.array(z.string()).optional().default([]),
      })
      .optional()
      .default({ categoryIds: [], menuItemIds: [] }),
    conditions: z
      .object({
        minBillINR: z.number().min(0).nullable().optional(),
        orderTypes: z.array(z.enum(['DINE_IN', 'TAKEAWAY', 'DELIVERY'])).optional().default([]),
        channels: z.array(z.enum(['POS', 'ONLINE', 'QR'])).optional().default([]),
        daysOfWeek: z.array(z.number().int().min(0).max(6)).optional().default([]),
        timeFrom: z.string().regex(hhmmRegex, 'timeFrom must be HH:mm').optional().or(z.literal('')),
        timeTo: z.string().regex(hhmmRegex, 'timeTo must be HH:mm').optional().or(z.literal('')),
      })
      .optional()
      .default({ orderTypes: [], channels: [], daysOfWeek: [] }),
    termsText: z.string().trim().max(1000).optional(),
  })
  .superRefine((tpl, ctx) => {
    if (tpl.kind === 'FREE_ITEM' && !tpl.freeItem?.menuItemId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['freeItem', 'menuItemId'],
        message: 'freeItem.menuItemId is required for FREE_ITEM reward',
      });
    }
    if (tpl.kind === 'FLAT' && tpl.value <= 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['value'],
        message: 'FLAT value must be > 0',
      });
    }
    if (tpl.kind === 'PERCENT' && (tpl.value <= 0 || tpl.value > 100)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['value'],
        message: 'PERCENT value must be between 0.01 and 100',
      });
    }
  });

export const loyaltyRewardBodySchema = z
  .object({
    branchIds: z.array(z.string()).optional().default([]),
    name: z.string().trim().min(2, 'Reward name must be at least 2 characters').max(120),
    description: z.string().trim().max(500).optional(),
    imageUrl: z.string().trim().max(500).optional().or(z.literal('')),
    sortOrder: z.number().int().min(0).optional().default(0),
    isActive: z.boolean().optional().default(true),
    costPoints: z.number().int().min(1, 'costPoints must be > 0'),
    minTier: z.enum(['BRONZE', 'SILVER', 'GOLD', 'PLATINUM']).nullable().optional(),
    validFrom: z.coerce.date().nullable().optional(),
    validTo: z.coerce.date().nullable().optional(),
    stockTotal: z.number().int().min(1).nullable().optional(),
    stockRemaining: z.number().int().min(0).nullable().optional(),
    perCustomerLimit: z.number().int().min(1).nullable().optional(),
    perCustomerCooldownDays: z.number().int().min(0).max(3650).optional().default(0),
    voucherValidityDays: z.number().int().min(1).max(365).optional().default(30),
    termsText: z.string().trim().max(1000).optional(),
    template: rewardTemplateSchema,
  })
  .superRefine((data, ctx) => {
    if (data.validFrom && data.validTo && data.validFrom > data.validTo) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['validTo'],
        message: 'validTo must be on or after validFrom',
      });
    }
  });

export const stampProgramBodySchema = z
  .object({
    branchIds: z.array(z.string()).optional().default([]),
    name: z.string().trim().min(2, 'Program name must be at least 2 characters').max(120),
    isActive: z.boolean().optional().default(true),
    validFrom: z.coerce.date().nullable().optional(),
    validTo: z.coerce.date().nullable().optional(),
    stampsRequired: z.number().int().min(2, 'stampsRequired must be 2-50').max(50, 'stampsRequired must be 2-50'),
    earnMode: z.enum(['PER_VISIT', 'PER_ITEM', 'MIN_BILL']),
    qualifying: z
      .object({
        categoryIds: z.array(z.string()).optional().default([]),
        menuItemIds: z.array(z.string()).optional().default([]),
      })
      .optional()
      .default({ categoryIds: [], menuItemIds: [] }),
    minBillINR: z.number().min(0).nullable().optional(),
    orderTypes: z.array(z.enum(['DINE_IN', 'TAKEAWAY', 'DELIVERY'])).optional().default([]),
    channels: z.array(z.enum(['POS', 'ONLINE', 'QR'])).optional().default([]),
    maxStampsPerOrder: z.number().int().min(1).max(50).optional(),
    maxStampsPerDay: z.number().int().min(1).max(100).nullable().optional(),
    rewardTemplate: rewardTemplateSchema,
    voucherValidityDays: z.number().int().min(1).max(365).optional().default(30),
    cardExpiryDays: z.number().int().min(1).max(3650).nullable().optional(),
    expiryBasis: z.enum(['FIRST_STAMP', 'LAST_STAMP']).optional().default('LAST_STAMP'),
    carryOverExtraStamps: z.boolean().optional().default(true),
    artwork: z
      .object({
        emoji: z.string().max(16).optional(),
        imageUrl: z.string().max(500).optional().or(z.literal('')),
      })
      .optional()
      .default({ emoji: '☕' }),
  })
  .superRefine((data, ctx) => {
    if (data.validFrom && data.validTo && data.validFrom > data.validTo) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['validTo'],
        message: 'validTo must be on or after validFrom',
      });
    }
    if (data.earnMode === 'MIN_BILL' && (!data.minBillINR || data.minBillINR <= 0)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['minBillINR'],
        message: 'minBillINR > 0 is required for MIN_BILL earn mode',
      });
    }
    if (!data.rewardTemplate.name) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['rewardTemplate', 'name'],
        message: 'rewardTemplate.name is required',
      });
    }
  });

export const milestoneBodySchema = z
  .object({
    branchIds: z.array(z.string()).optional().default([]),
    name: z.string().trim().min(2, 'Milestone name must be at least 2 characters').max(120),
    isActive: z.boolean().optional().default(true),
    trigger: z.object({
      type: z.enum(['VISIT_COUNT', 'LIFETIME_SPEND', 'TIER_REACHED', 'BIRTHDAY', 'FIRST_ORDER']),
      threshold: z.number().min(1).nullable().optional(),
      tier: z.enum(['BRONZE', 'SILVER', 'GOLD', 'PLATINUM']).nullable().optional(),
      repeat: z.enum(['ONCE', 'EVERY_N', 'YEARLY']).optional().default('ONCE'),
      birthdayWindow: z.enum(['DAY', 'MONTH']).optional().default('DAY'),
    }),
    grant: z.object({
      type: z.enum(['BONUS_POINTS', 'VOUCHER']),
      points: z.number().int().min(1).optional(),
      rewardTemplate: rewardTemplateSchema.nullable().optional(),
      voucherValidityDays: z.number().int().min(1).max(365).optional().default(30),
    }),
    validFrom: z.coerce.date().nullable().optional(),
    validTo: z.coerce.date().nullable().optional(),
  })
  .superRefine((data, ctx) => {
    if ((data.trigger.type === 'VISIT_COUNT' || data.trigger.type === 'LIFETIME_SPEND') && !data.trigger.threshold) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['trigger', 'threshold'],
        message: 'trigger.threshold is required for visit or spend milestones',
      });
    }
    if (data.trigger.type === 'TIER_REACHED' && !data.trigger.tier) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['trigger', 'tier'],
        message: 'trigger.tier is required for TIER_REACHED milestones',
      });
    }
    if (data.trigger.repeat === 'EVERY_N' && data.trigger.type !== 'VISIT_COUNT') {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['trigger', 'repeat'],
        message: 'EVERY_N repeat is only valid for VISIT_COUNT triggers',
      });
    }
    if (data.trigger.repeat === 'YEARLY' && data.trigger.type !== 'BIRTHDAY') {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['trigger', 'repeat'],
        message: 'YEARLY repeat is only valid for BIRTHDAY triggers',
      });
    }
    if (data.grant.type === 'BONUS_POINTS' && (!data.grant.points || data.grant.points <= 0)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['grant', 'points'],
        message: 'grant.points > 0 is required for BONUS_POINTS grant',
      });
    }
    if (data.grant.type === 'VOUCHER' && (!data.grant.rewardTemplate || !data.grant.rewardTemplate.name)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['grant', 'rewardTemplate'],
        message: 'grant.rewardTemplate with name is required for VOUCHER grant',
      });
    }
  });

export const voucherVoidBodySchema = z.object({
  reason: z.string().trim().min(5, 'Reason must be at least 5 characters').max(500),
  refundPoints: z.boolean().optional().default(false),
});

export const manualVoucherIssueBodySchema = z
  .object({
    rewardId: z.string().optional(),
    rewardTemplate: rewardTemplateSchema.optional(),
    voucherValidityDays: z.number().int().min(1).max(365).optional().default(30),
    reason: z.string().trim().min(5, 'Reason must be at least 5 characters').max(500),
    idempotencyKey: z.string().trim().min(4, 'idempotencyKey is required').max(128),
  })
  .superRefine((data, ctx) => {
    if (!data.rewardId && (!data.rewardTemplate || !data.rewardTemplate.name)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['rewardTemplate'],
        message: 'Provide rewardId or rewardTemplate with name',
      });
    }
  });

export const rewardClaimBodySchema = z.object({
  idempotencyKey: z.string().trim().min(4, 'idempotencyKey is required').max(128),
});

export const posRewardClaimBodySchema = z.object({
  customerPhone: z.string().trim().min(10, 'Customer phone is required').max(20),
  idempotencyKey: z.string().trim().min(4, 'idempotencyKey is required').max(128),
});

// ─── Expense / TDS Schemas ────────────────────────────────────────────────────

export const createExpenseSchema = z.object({
  body: z.object({
    category: z.string().min(1),
    amount: z.number().positive(),
    date: z.string().optional(),
    isGstEligible: z.boolean().optional(),
    description: z.string().max(500).optional(),
  }),
});

export const createTdsSchema = z.object({
  body: z.object({
    vendorName: z.string().min(1).max(200),
    panNumber: z.string().regex(/^[A-Z]{5}\d{4}[A-Z]$/, 'Invalid PAN format').optional(),
    section: z.enum(['194C', '194I', '194J', '194H']),
    tdsAmount: z.number().positive(),
    tdsRate: z.number().min(0).max(100),
    paymentDate: z.string().optional(),
    branchId: z.string().optional(),
  }),
});

// ─── Menu Schemas ─────────────────────────────────────────────────────────────

export const createMenuItemSchema = z.object({
  body: z.object({
    categoryId: z.string().min(1),
    name: z.string().min(1).max(200),
    hindiName: z.string().max(200).optional(),
    description: z.string().max(1000).optional(),
    variants: z.array(z.object({
      name: z.string().min(1),
      priceINR: z.number().min(0),
      specialPriceINR: z.number().min(0).optional(),
    })).min(1, 'At least one variant is required'),
    isVeg: z.boolean().optional(),
    gstSlab: z.number().optional(),
    imageUrl: z.string().optional().or(z.literal('')),
    imageUrls: z.array(z.string()).optional(),
    isAvailable: z.boolean().optional(),
    allergenTags: z.array(z.string()).optional(),
    dietaryTags: z.array(z.string()).optional(),
    preparationTime: z.number().min(0).optional(),
    packingCharges: z.number().min(0).optional(),
    barcode: z.string().optional(),
    shortCode: z.string().optional(),
    costPriceINR: z.number().min(0).optional(),
    calories: z.number().min(0).optional(),
    order: z.number().optional(),
  }),
});

// ─── Branch Schemas ───────────────────────────────────────────────────────────

export const createBranchSchema = z.object({
  body: z.object({
    name: z.string().min(1).max(200),
    address: z.string().min(1).max(500),
    city: z.string().min(1).max(100),
    pincode: z.string().min(1).max(20),
    phone: z.string().min(1).max(100),
    gstin: z.string().max(64).optional(),
    fssaiNumber: z.string().max(64).optional(),
    invoicePrefix: z.string().min(1).max(10),
    countryCode: z.string().max(8).optional(),
    currencyCode: z.string().max(8).optional(),
    locale: z.string().max(24).optional(),
    timezone: z.string().max(64).optional(),
    useRestaurantTaxConfig: z.boolean().optional(),
    taxConfig: z.any().optional(),
    managerId: z.string().optional(),
    isActive: z.boolean().optional(),
  }),
});

// ─── Staff Schemas ────────────────────────────────────────────────────────────

export const createStaffSchema = z.object({
  body: z.object({
    name: z.string().min(1).max(200),
    phone: z.string().regex(GLOBAL_PHONE_REGEX),
    role: z.enum(['WAITER', 'KITCHEN_STAFF', 'BRANCH_MANAGER', 'ACCOUNTANT']),
    branchId: z.string().optional(),
    password: z.string().optional(),
    designation: z.string().max(100).optional(),
    salaryType: z.enum(['MONTHLY', 'DAILY']).optional(),
    salaryAmount: z.number().min(0).optional(),
    shift: z.string().optional(),
    joiningDate: z.string().optional(),
    email: z.string().email().optional().or(z.literal('')),
    address: z.string().max(500).optional(),
    emergencyContact: z.object({
      name: z.string().max(100),
      phone: z.string(),
      relation: z.string().max(50),
    }).optional(),
    bankDetails: z.object({
      accountName: z.string().max(200),
      accountNumber: z.string().max(30),
      ifscCode: z.string().max(15),
      bankName: z.string().max(100),
    }).optional(),
  }),
});

export const giveAdvanceSchema = z.object({
  body: z.object({
    staffId: z.string().min(1),
    amount: z.number().min(1),
    reason: z.string().max(500).optional(),
    date: z.string().optional(),
  }),
});

// ─── Wallet & Gift Card Schemas ───────────────────────────────────────────────

export const walletSettingsBodySchema = z
  .object({
    walletEnabled: z.boolean().optional(),
    giftCardsEnabled: z.boolean().optional(),
    maxWalletBalanceINR: z.number().int().min(100).max(500000).optional(),
    maxTopupPerTransactionINR: z.number().int().min(1).max(200000).optional(),
    maxTopupPerDayINR: z.number().int().min(1).max(500000).optional(),
    minTopupINR: z.number().int().min(1).max(100000).optional(),
    allowCustomTopupAmount: z.boolean().optional(),
    customTopupGetsBonus: z.boolean().optional(),
    walletSpendOtpThresholdINR: z.number().int().min(0).max(500000).nullable().optional(),
    earnPointsOnWalletSpend: z.boolean().optional(),
    earnPointsOnTopup: z.boolean().optional(),
    earnPointsOnGiftCardPurchase: z.boolean().optional(),
    giftCardValidityMonths: z.number().int().min(12, 'giftCardValidityMonths must be at least 12').max(120).optional(),
    giftCardMinINR: z.number().int().min(1).max(100000).optional(),
    giftCardMaxINR: z.number().int().min(1).max(200000).optional(),
    bonusExpiryDefaultDays: z.number().int().min(1).max(3650).nullable().optional(),
    walletBranchRestriction: z.boolean().optional(),
    walletBranchIds: z.array(z.string()).optional(),
    refundApprovalThresholdINR: z.number().int().min(0).max(500000).optional(),
    adjustmentApprovalThresholdINR: z.number().int().min(0).max(500000).optional(),
    maxManualAdjustmentINR: z.number().int().min(1).max(500000).optional(),
    maxCounterTopupPerDayINR: z.number().int().min(1).max(1000000).optional(),
    walletTermsText: z.string().max(4000).optional(),
  })
  .superRefine((d, ctx) => {
    if (d.minTopupINR !== undefined && d.maxTopupPerTransactionINR !== undefined && d.minTopupINR > d.maxTopupPerTransactionINR) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['minTopupINR'],
        message: 'minTopupINR cannot exceed maxTopupPerTransactionINR',
      });
    }
    if (d.giftCardMinINR !== undefined && d.giftCardMaxINR !== undefined && d.giftCardMinINR > d.giftCardMaxINR) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['giftCardMinINR'],
        message: 'giftCardMinINR cannot exceed giftCardMaxINR',
      });
    }
  });

export const walletTopupPlanBodySchema = z
  .object({
    name: z.string().trim().min(2, 'Plan name must be at least 2 characters').max(120),
    amountINR: z.number().int().min(1, 'amountINR must be >= 1'),
    bonusINR: z.number().int().min(0).nullable().optional(),
    bonusPercent: z.number().min(0).max(500).nullable().optional(),
    bonusExpiryDays: z.number().int().min(1).max(3650).nullable().optional(),
    isActive: z.boolean().optional().default(true),
    validFrom: z.coerce.date().nullable().optional(),
    validTo: z.coerce.date().nullable().optional(),
    minTier: z.enum(['BRONZE', 'SILVER', 'GOLD', 'PLATINUM']).nullable().optional(),
    perCustomerLimit: z.number().int().min(1).nullable().optional(),
    sortOrder: z.number().int().min(0).optional().default(0),
    badgeText: z.string().trim().max(40).optional(),
  })
  .superRefine((d, ctx) => {
    const hasFlat = typeof d.bonusINR === 'number' && d.bonusINR > 0;
    const hasPct = typeof d.bonusPercent === 'number' && d.bonusPercent > 0;
    const hasZeroFlat = d.bonusINR === 0;
    if ((hasFlat && hasPct) || (!hasFlat && !hasPct && !hasZeroFlat)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['bonusINR'],
        message: 'Provide exactly one of bonusINR (> 0 or 0) or bonusPercent (> 0)',
      });
    }
    if (d.validFrom && d.validTo && d.validFrom > d.validTo) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['validTo'],
        message: 'validTo must be on or after validFrom',
      });
    }
  });

export const customerWalletTopupBodySchema = z.object({
  planId: z.string().optional(),
  amountINR: z.number().positive().optional(),
  returnBaseUrl: z.string().url().max(300).optional(),
  idempotencyKey: z.string().trim().min(8).max(128),
});

export const counterWalletTopupBodySchema = z
  .object({
    customerPhone: z.string().regex(GLOBAL_PHONE_REGEX, 'Valid customer mobile required'),
    customerName: z.string().trim().max(100).optional(),
    planId: z.string().optional(),
    amountINR: z.number().positive().optional(),
    method: z.enum(['CASH', 'UPI_COUNTER', 'CARD_COUNTER']),
    paymentRef: z.string().trim().max(120).optional(),
    shiftOrRegisterRef: z.string().trim().max(64).optional(),
    idempotencyKey: z.string().trim().min(8).max(128),
  })
  .superRefine((d, ctx) => {
    if ((d.method === 'UPI_COUNTER' || d.method === 'CARD_COUNTER') && !d.paymentRef) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['paymentRef'],
        message: 'paymentRef is required for UPI_COUNTER and CARD_COUNTER',
      });
    }
  });

export const walletOtpRequestSchema = z.object({
  customerPhone: z.string().regex(GLOBAL_PHONE_REGEX, 'Valid mobile required'),
  amountINR: z.number().positive('amountINR must be positive'),
});

export const walletOtpVerifySchema = z.object({
  customerPhone: z.string().regex(GLOBAL_PHONE_REGEX, 'Valid mobile required'),
  amountINR: z.number().positive('amountINR must be positive'),
  otp: z.string().regex(/^\d{6}$/, '6-digit OTP required'),
});

export const giftCardPurchaseOnlineSchema = z.object({
  amountINR: z.number().positive('amountINR must be positive'),
  recipient: z.object({
    name: z.string().trim().min(1, 'Recipient name required').max(100),
    phone: z.string().regex(GLOBAL_PHONE_REGEX, 'Valid recipient phone required'),
    message: z.string().trim().max(300).optional(),
  }),
  returnBaseUrl: z.string().url().max(300).optional(),
  idempotencyKey: z.string().trim().min(8).max(128),
});

export const giftCardIssuePosSchema = z
  .object({
    amountINR: z.number().positive('amountINR must be positive'),
    recipient: z.object({
      name: z.string().trim().min(1, 'Recipient name required').max(100),
      phone: z.string().regex(GLOBAL_PHONE_REGEX, 'Valid recipient phone required'),
      message: z.string().trim().max(300).optional(),
    }),
    paymentMode: z.enum(['CASH', 'UPI', 'CARD', 'COMPLIMENTARY']),
    paymentRef: z.string().trim().max(120).optional(),
    purchaserPhone: z.string().regex(GLOBAL_PHONE_REGEX).optional(),
    idempotencyKey: z.string().trim().min(8).max(128),
  })
  .superRefine((d, ctx) => {
    if ((d.paymentMode === 'UPI' || d.paymentMode === 'CARD') && !d.paymentRef) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['paymentRef'],
        message: 'paymentRef is required for UPI/CARD gift card issuance',
      });
    }
  });

export const giftCardRedeemSchema = z.object({
  code: z.string().trim().min(8, 'Valid gift card code required').max(32),
  idempotencyKey: z.string().trim().min(8).max(128),
});

export const giftCardVoidSchema = z.object({
  reason: z.string().trim().min(5, 'Reason must be at least 5 characters').max(500),
});

export const giftCardExtendSchema = z.object({
  extendMonths: z.number().int().min(1).max(36).optional(),
  expiresAt: z.coerce.date().optional(),
});

export const walletFreezeSchema = z.object({
  reason: z.string().trim().min(5, 'Reason must be at least 5 characters').max(500),
});

export const walletAdjustSchema = z.object({
  bucket: z.enum(['PAID', 'GIFT', 'BONUS']),
  amountINR: z.number().refine((v) => v !== 0 && Number.isFinite(v), 'amountINR must be non-zero'),
  bonusExpiryDays: z.number().int().min(1).max(3650).nullable().optional(),
  reason: z.string().trim().min(5, 'Reason must be at least 5 characters').max(500),
  idempotencyKey: z.string().trim().min(8).max(128),
});

export const walletRefundRequestSchema = z.object({
  amountINR: z.number().positive('amountINR must be positive'),
  payoutMode: z.enum(['CASH', 'UPI_MANUAL', 'BANK_MANUAL']),
  reason: z.string().trim().min(5, 'Reason must be at least 5 characters').max(500),
  idempotencyKey: z.string().trim().min(8).max(128),
});

export const walletMarkPaidSchema = z.object({
  payoutRef: z.string().trim().min(2, 'payoutRef is required').max(120),
});

export const walletApprovalRejectSchema = z.object({
  reason: z.string().trim().min(5, 'Reason must be at least 5 characters').max(500),
});
