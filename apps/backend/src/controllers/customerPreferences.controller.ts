import { Response } from 'express';
import { CustomerAuthRequest } from './customerLoyalty.controller';
import { computePhoneHash, Customer } from '../models/Customer';
import { ConsentChannel, ConsentPurpose, CustomerConsent } from '../models/CustomerConsent';
import { MessageSuppression } from '../models/MessageSuppression';
import {
  getOrInitMessagingSettings,
  recordCustomerConsent,
  suppressPhone,
} from '../services/messaging';

export const getCustomerPreferences = async (req: CustomerAuthRequest, res: Response) => {
  try {
    const { customerId, restaurantId } = req.customerAuth!;
    const [customer, settings] = await Promise.all([
      Customer.findOne({ _id: customerId, restaurantId })
        .select('consentState preferredLanguage smsOptIn whatsappOptIn')
        .lean(),
      getOrInitMessagingSettings(restaurantId),
    ]);

    if (!customer) return res.status(404).json({ error: 'Customer not found' });

    const history = await CustomerConsent.find({ restaurantId, customerId })
      .sort({ at: -1 })
      .limit(20)
      .select('channel purpose status source noticeVersion at')
      .lean();

    const waState = (customer as any).consentState?.WHATSAPP || {};
    const smsState = (customer as any).consentState?.SMS || {};

    return res.json({
      preferredLanguage: (customer as any).preferredLanguage || settings.defaultLanguage || 'en',
      hasRecordedConsent: history.length > 0,
      preferences: {
        whatsappMarketing: waState.MARKETING === 'GRANTED',
        whatsappLoyaltyUpdates: waState.LOYALTY_UPDATES === 'GRANTED',
        smsMarketing: smsState.MARKETING === 'GRANTED',
        smsLoyaltyUpdates: smsState.LOYALTY_UPDATES === 'GRANTED',
      },
      notice: settings.consentNotice,
      history,
    });
  } catch (err: any) {
    return res.status(500).json({ error: 'Failed to process preferences' });
  }
};

export const updateCustomerPreferences = async (req: CustomerAuthRequest, res: Response) => {
  try {
    const { customerId, restaurantId } = req.customerAuth!;
    const customer = await Customer.findOne({ _id: customerId, restaurantId });
    if (!customer) return res.status(404).json({ error: 'Customer not found' });

    const settings = await getOrInitMessagingSettings(restaurantId);
    const noticeVersion = settings.consentNotice?.version || 'v1';

    const {
      whatsappMarketing,
      whatsappLoyaltyUpdates,
      smsMarketing,
      smsLoyaltyUpdates,
      preferredLanguage,
    } = req.body || {};

    if (preferredLanguage === 'en' || preferredLanguage === 'hi') {
      customer.preferredLanguage = preferredLanguage;
      await customer.save();
    }

    const updates: Array<{
      channel: ConsentChannel;
      purpose: ConsentPurpose;
      value: boolean;
    }> = [];

    if (typeof whatsappMarketing === 'boolean') {
      updates.push({ channel: 'WHATSAPP', purpose: 'MARKETING', value: whatsappMarketing });
    }
    if (typeof whatsappLoyaltyUpdates === 'boolean') {
      updates.push({ channel: 'WHATSAPP', purpose: 'LOYALTY_UPDATES', value: whatsappLoyaltyUpdates });
    }
    if (typeof smsMarketing === 'boolean') {
      updates.push({ channel: 'SMS', purpose: 'MARKETING', value: smsMarketing });
    }
    if (typeof smsLoyaltyUpdates === 'boolean') {
      updates.push({ channel: 'SMS', purpose: 'LOYALTY_UPDATES', value: smsLoyaltyUpdates });
    }

    for (const u of updates) {
      await recordCustomerConsent({
        restaurantId,
        customerId,
        channel: u.channel,
        purpose: u.purpose,
        status: u.value ? 'GRANTED' : 'WITHDRAWN',
        source: 'CUSTOMER_WEB',
        noticeVersion,
      });
    }

    const hash = customer.phoneHash || computePhoneHash(customer.phone || '');
    if (hash) {
      const updatedCust = await Customer.findById(customerId).select('consentState').lean();
      const wa = (updatedCust as any)?.consentState?.WHATSAPP || {};
      if (wa.MARKETING === 'GRANTED' || wa.LOYALTY_UPDATES === 'GRANTED') {
        await MessageSuppression.deleteOne({
          restaurantId,
          phoneHash: hash,
          channel: 'WHATSAPP',
          reason: 'OPT_OUT',
        });
      } else if (updates.some((u) => u.channel === 'WHATSAPP' && !u.value)) {
        await suppressPhone({
          restaurantId,
          phoneHash: hash,
          channel: 'WHATSAPP',
          reason: 'OPT_OUT',
          note: 'Withdrawn in customer preferences',
        });
      }
    }

    const latest = await Customer.findById(customerId)
      .select('consentState preferredLanguage')
      .lean();

    return res.json({
      success: true,
      preferredLanguage: (latest as any)?.preferredLanguage || 'en',
      consentState: (latest as any)?.consentState || {},
    });
  } catch (err: any) {
    return res.status(500).json({ error: 'Failed to process preferences' });
  }
};
