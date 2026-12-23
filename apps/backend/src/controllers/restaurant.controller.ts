import { Request, Response } from 'express';
import { Restaurant } from '../models/Restaurant';
import { Branch } from '../models/Branch';
import { User } from '../models/User';
import { AuthRequest } from '../middleware/auth.middleware';
import {
  CURRENCY_CATALOG,
  DEFAULT_INDIA_TAX_CONFIG,
  PaymentGatewayProvider,
  getCountryPreset,
  getCurrencyMeta,
  normalizeTaxConfig,
} from '@restaurant/types';
import { isStripeConfigured, resolveOnlineGateway } from '../services/paymentGateway';
import { sanitizeTimezone } from '../utils/timezoneDate';
import { redis } from '../config/redis';

const HHMM_REGEX = /^([01]\d|2[0-3]):([0-5]\d)$/;

export const DEFAULT_AUTO_CLOSE_SETTINGS = {
  autoCloseEnabled: true,
  storeCloseTime: '00:00',
  firstSweepMinAgeHours: 2,
  finalSweepTime: '03:00',
};

export const createRestaurant = async (req: Request, res: Response) => {
  try {
    const {
      name,
      address,
      gstin,
      fssaiNumber,
      city,
      pincode,
      phone,
      countryCode: rawCountry,
      currencyCode: rawCurrency,
      locale: rawLocale,
      timezone: rawTimezone,
      taxConfig: rawTaxConfig,
    } = req.body;
    // @ts-ignore
    const user = req.user;

    // Only allow creating a restaurant if the caller is an owner/unassigned account
    const caller = await User.findById(user.userId).select('restaurantId role').lean();
    if (!caller) {
      return res.status(401).json({ error: 'Unauthorized' });
    }
    if (caller.restaurantId) {
      return res.status(400).json({ error: 'User already belongs to a restaurant' });
    }
    if (caller.role !== 'OWNER' && caller.role !== 'SUPER_OWNER') {
      return res.status(403).json({ error: 'Only owners can create a restaurant' });
    }

    if (!name) {
      return res.status(400).json({ error: 'Restaurant name is required' });
    }

    const countryCode = (typeof rawCountry === 'string' && rawCountry.trim() ? rawCountry.trim().toUpperCase() : 'IN');
    const preset = getCountryPreset(countryCode);
    const currencyCode =
      typeof rawCurrency === 'string' && rawCurrency.trim()
        ? rawCurrency.trim().toUpperCase()
        : preset.currencyCode;
    const currencyMeta = getCurrencyMeta(currencyCode);
    const locale = typeof rawLocale === 'string' && rawLocale.trim() ? rawLocale.trim() : currencyMeta.locale;
    const timezone = sanitizeTimezone(typeof rawTimezone === 'string' && rawTimezone.trim() ? rawTimezone : preset.timezone);
    const taxConfig = normalizeTaxConfig(
      {
        ...(rawTaxConfig && typeof rawTaxConfig === 'object' ? rawTaxConfig : {}),
        ...(gstin ? { registrationNumber: gstin } : {}),
        ...(fssaiNumber ? { secondaryRegNumber: fssaiNumber } : {}),
      },
      countryCode
    );

    // Create the restaurant
    const restaurant = await Restaurant.create({
      ownerId: user.userId,
      name,
      address,
      gstin: gstin || taxConfig.registrationNumber,
      fssaiNumber: fssaiNumber || taxConfig.secondaryRegNumber,
      countryCode,
      currencyCode,
      locale,
      timezone,
      taxConfig,
      gstLineLevelDiscountAllocation: Boolean(taxConfig.lineLevelDiscountAllocation),
    });

    // Auto-create a default "Main Branch" so invoicing works from day one
    const mainBranch = await Branch.create({
      restaurantId: restaurant._id,
      name: 'Main Branch',
      address: address || 'Main Location',
      city: city || 'City',
      pincode: pincode || '000000',
      phone: phone || '0000000000',
      gstin: gstin || taxConfig.registrationNumber,
      fssaiNumber: fssaiNumber || taxConfig.secondaryRegNumber,
      countryCode,
      currencyCode,
      locale,
      timezone,
      useRestaurantTaxConfig: true,
      invoicePrefix: 'INV',
      isActive: true,
    });

    // Update the user's restaurantId AND branchId
    await User.findByIdAndUpdate(user.userId, {
      restaurantId: restaurant._id,
      branchId: mainBranch._id,
    });

    return res.status(201).json({
      message: 'Restaurant created successfully',
      restaurant,
      branch: mainBranch,
    });
  } catch (error) {
    console.error('Error creating restaurant:', error);
    return res.status(500).json({ error: 'Internal server error while creating restaurant' });
  }
};

export const getRestaurantInfo = async (req: AuthRequest, res: Response) => {
  try {
    const restaurant = await Restaurant.findById(req.user!.restaurantId).lean() as any;
    if (!restaurant) return res.status(404).json({ error: 'Restaurant not found' });
    const countryCode = (restaurant.countryCode || 'IN').toUpperCase();
    const preset = getCountryPreset(countryCode);
    const currencyCode = (restaurant.currencyCode || preset.currencyCode || 'INR').toUpperCase();
    const meta = getCurrencyMeta(currencyCode);
    const taxConfig = restaurant.taxConfig
      ? normalizeTaxConfig(restaurant.taxConfig, countryCode)
      : restaurant.countryCode
        ? normalizeTaxConfig(null, countryCode)
        : DEFAULT_INDIA_TAX_CONFIG;

    return res.json({
      ...restaurant,
      countryCode,
      currencyCode,
      currencySymbol: meta.symbol,
      locale: restaurant.locale || meta.locale,
      timezone: restaurant.timezone || preset.timezone,
      taxConfig: {
        ...taxConfig,
        registrationNumber: taxConfig.registrationNumber || restaurant.gstin || '',
        secondaryRegNumber: taxConfig.secondaryRegNumber || restaurant.fssaiNumber || '',
      },
      gstLineLevelDiscountAllocation: Boolean(restaurant.gstLineLevelDiscountAllocation),
      autoCloseSettings: {
        ...DEFAULT_AUTO_CLOSE_SETTINGS,
        ...(restaurant.autoCloseSettings || {}),
      },
    });
  } catch (error) {
    return res.status(500).json({ error: 'Server error' });
  }
};

export const getRestaurantPrintInfo = async (req: AuthRequest, res: Response) => {
  try {
    const restaurant = await Restaurant.findById(req.user!.restaurantId).lean() as any;
    if (!restaurant) return res.status(404).json({ error: 'Restaurant not found' });

    const headerBranch = typeof req.headers['x-branch-id'] === 'string' && req.headers['x-branch-id'] !== 'all'
      ? req.headers['x-branch-id']
      : undefined;
    const effectiveBranchId = req.user!.branchId || headerBranch;

    // If a branch is selected, override global restaurant details with branch-specific ones
    let branch: any = null;
    if (effectiveBranchId) {
      branch = await Branch.findOne({
        _id: effectiveBranchId,
        restaurantId: req.user!.restaurantId,
      }).lean() as any;
      if (branch) {
        restaurant.address = branch.address || restaurant.address;
        restaurant.contactNumber = branch.phone || restaurant.contactNumber;
        if (branch.gstin) restaurant.gstin = branch.gstin;
        if (branch.fssaiNumber) restaurant.fssaiNumber = branch.fssaiNumber;
      }
    }

    const branchOverridesTax = Boolean(branch && branch.useRestaurantTaxConfig === false && branch.taxConfig);
    const countryCode = ((branchOverridesTax ? branch?.countryCode : undefined) || branch?.countryCode || restaurant.countryCode || 'IN').toUpperCase();
    const preset = getCountryPreset(countryCode);
    const currencyCode = (branch?.currencyCode || restaurant.currencyCode || preset.currencyCode || 'INR').toUpperCase();
    const meta = getCurrencyMeta(currencyCode);
    const taxConfig = branchOverridesTax
      ? normalizeTaxConfig(branch.taxConfig, countryCode)
      : restaurant.taxConfig
        ? normalizeTaxConfig(restaurant.taxConfig, countryCode)
        : restaurant.countryCode || branch?.countryCode
          ? normalizeTaxConfig(null, countryCode)
          : DEFAULT_INDIA_TAX_CONFIG;

    const paymentGateway: PaymentGatewayProvider =
      restaurant.paymentGateway === 'STRIPE' || restaurant.paymentGateway === 'RAZORPAY'
        ? restaurant.paymentGateway
        : 'AUTO';

    return res.json({
      ...restaurant,
      countryCode,
      currencyCode,
      currencySymbol: meta.symbol,
      locale: branch?.locale || restaurant.locale || meta.locale,
      timezone: sanitizeTimezone(branch?.timezone || restaurant.timezone || preset.timezone),
      paymentGateway,
      activeOnlineGateway: resolveOnlineGateway(paymentGateway, currencyCode),
      stripeConfigured: isStripeConfigured(),
      taxConfig: {
        ...taxConfig,
        registrationNumber:
          (branchOverridesTax ? branch?.taxConfig?.registrationNumber : undefined) ||
          branch?.gstin ||
          taxConfig.registrationNumber ||
          restaurant.gstin ||
          '',
        secondaryRegNumber:
          (branchOverridesTax ? branch?.taxConfig?.secondaryRegNumber : undefined) ||
          branch?.fssaiNumber ||
          taxConfig.secondaryRegNumber ||
          restaurant.fssaiNumber ||
          '',
      },
    });
  } catch (error) {
    return res.status(500).json({ error: 'Server error' });
  }
};

export const updateRestaurantInfo = async (req: AuthRequest, res: Response) => {
  try {
    const {
      name, address, contactNumber, gstin, fssaiNumber, logoUrl, upiId,
      printerName, businessType, bookingCategories, defaultBookingCategory,
      autoCloseSettings, gstLineLevelDiscountAllocation,
      countryCode, currencyCode, locale, timezone, taxConfig, paymentGateway,
    } = req.body;

    const updates: Record<string, any> = {};
    if (name !== undefined) updates.name = name;
    if (address !== undefined) updates.address = address;
    if (contactNumber !== undefined) updates.contactNumber = contactNumber;
    if (gstin !== undefined) updates.gstin = gstin;
    if (fssaiNumber !== undefined) updates.fssaiNumber = fssaiNumber;
    if (logoUrl !== undefined) {
      if (logoUrl && (typeof logoUrl !== 'string' || (!/^https?:\/\/.+/i.test(logoUrl.trim()) && !logoUrl.startsWith('/api/media/')))) {
        return res.status(400).json({ error: 'logoUrl must be an http(s) URL or /api/media/ path' });
      }
      updates.logoUrl = typeof logoUrl === 'string' ? logoUrl.trim() : '';
    }
    if (upiId !== undefined) updates.upiId = upiId;
    if (printerName !== undefined) updates.printerName = printerName;
    if (businessType !== undefined) updates.businessType = businessType;
    if (bookingCategories !== undefined) updates.bookingCategories = bookingCategories;
    if (defaultBookingCategory !== undefined) updates.defaultBookingCategory = defaultBookingCategory;
    if (typeof gstLineLevelDiscountAllocation === 'boolean') {
      updates.gstLineLevelDiscountAllocation = gstLineLevelDiscountAllocation;
    }

    if (typeof countryCode === 'string' && countryCode.trim()) {
      updates.countryCode = countryCode.trim().toUpperCase().slice(0, 8);
    }
    if (typeof currencyCode === 'string' && currencyCode.trim()) {
      const code = currencyCode.trim().toUpperCase();
      if (!CURRENCY_CATALOG[code] && !/^[A-Z]{3}$/.test(code)) {
        return res.status(400).json({ error: 'currencyCode must be a valid 3-letter ISO currency code' });
      }
      updates.currencyCode = code;
    }
    if (typeof locale === 'string' && locale.trim()) {
      updates.locale = locale.trim().slice(0, 24);
    }
    if (typeof timezone === 'string' && timezone.trim()) {
      updates.timezone = sanitizeTimezone(timezone);
    }
    if (paymentGateway !== undefined) {
      const gw = String(paymentGateway).trim().toUpperCase();
      if (!['AUTO', 'RAZORPAY', 'STRIPE'].includes(gw)) {
        return res.status(400).json({ error: 'paymentGateway must be AUTO, RAZORPAY, or STRIPE' });
      }
      updates.paymentGateway = gw;
    }
    if (taxConfig && typeof taxConfig === 'object') {
      const normalizedTax = normalizeTaxConfig(taxConfig, updates.countryCode || 'IN');
      const compSum = normalizedTax.components.reduce((s, c) => s + Number(c.sharePercent || 0), 0);
      if (normalizedTax.components.length > 1 && Math.abs(compSum - 100) > 0.5) {
        return res.status(400).json({ error: 'Tax component shares must add up to 100%' });
      }
      updates.taxConfig = normalizedTax;
      if (normalizedTax.registrationNumber !== undefined && gstin === undefined) {
        updates.gstin = normalizedTax.registrationNumber;
      }
      if (normalizedTax.secondaryRegNumber !== undefined && fssaiNumber === undefined) {
        updates.fssaiNumber = normalizedTax.secondaryRegNumber;
      }
      if (typeof taxConfig.lineLevelDiscountAllocation === 'boolean' && gstLineLevelDiscountAllocation === undefined) {
        updates.gstLineLevelDiscountAllocation = taxConfig.lineLevelDiscountAllocation;
      }
    }

    if (autoCloseSettings && typeof autoCloseSettings === 'object') {
      if (typeof autoCloseSettings.autoCloseEnabled === 'boolean') {
        updates['autoCloseSettings.autoCloseEnabled'] = autoCloseSettings.autoCloseEnabled;
      }
      if (typeof autoCloseSettings.storeCloseTime === 'string') {
        if (!HHMM_REGEX.test(autoCloseSettings.storeCloseTime)) {
          return res.status(400).json({ error: 'storeCloseTime must be in HH:mm (24h) format' });
        }
        updates['autoCloseSettings.storeCloseTime'] = autoCloseSettings.storeCloseTime;
      }
      if (typeof autoCloseSettings.finalSweepTime === 'string') {
        if (!HHMM_REGEX.test(autoCloseSettings.finalSweepTime)) {
          return res.status(400).json({ error: 'finalSweepTime must be in HH:mm (24h) format' });
        }
        updates['autoCloseSettings.finalSweepTime'] = autoCloseSettings.finalSweepTime;
      }
      if (autoCloseSettings.firstSweepMinAgeHours !== undefined) {
        const hrs = Number(autoCloseSettings.firstSweepMinAgeHours);
        if (!Number.isFinite(hrs) || hrs < 0 || hrs > 24) {
          return res.status(400).json({ error: 'firstSweepMinAgeHours must be between 0 and 24' });
        }
        updates['autoCloseSettings.firstSweepMinAgeHours'] = +hrs.toFixed(2);
      }
    }

    const restaurant = await Restaurant.findByIdAndUpdate(
      req.user!.restaurantId,
      { $set: updates },
      { new: true, runValidators: true }
    ).lean();
    if (!restaurant) return res.status(404).json({ error: 'Restaurant not found' });
    if (redis.status === 'ready') {
      void (async () => {
        try {
          const ridStr = String(req.user!.restaurantId);
          const keys = await redis.keys(`menu_public:${ridStr}:*`);
          if (keys.length > 0) await redis.unlink(...keys);
        } catch { /* ignore */ }
      })();
    }
    return res.json({
      message: 'Restaurant updated successfully',
      restaurant: {
        ...restaurant,
        autoCloseSettings: {
          ...DEFAULT_AUTO_CLOSE_SETTINGS,
          ...((restaurant as any).autoCloseSettings || {}),
        },
      },
    });
  } catch (error) {
    console.error('Error updating restaurant:', error);
    return res.status(500).json({ error: 'Server error' });
  }
};
