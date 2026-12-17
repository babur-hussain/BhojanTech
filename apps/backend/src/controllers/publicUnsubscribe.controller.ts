import { Request, Response } from 'express';
import { Customer } from '../models/Customer';
import { ConsentPurpose } from '../models/CustomerConsent';
import { Restaurant } from '../models/Restaurant';
import { verifyUnsubscribeToken } from '../utils/security';
import { getOrInitMessagingSettings, recordCustomerConsent, suppressPhone } from '../services/messaging';
import { MessageSuppression } from '../models/MessageSuppression';
import { computePhoneHash } from '../models/Customer';

export const getPublicUnsubscribeInfo = async (req: Request, res: Response) => {
  try {
    const token = String(req.query.token || '').trim();
    const verified = verifyUnsubscribeToken(token);
    if (!verified) {
      return res.json({ valid: false });
    }

    const [restaurant, customer] = await Promise.all([
      Restaurant.findById(verified.restaurantId).select('name').lean(),
      Customer.findOne({ _id: verified.customerId, restaurantId: verified.restaurantId })
        .select('consentState preferredLanguage')
        .lean(),
    ]);

    if (!customer) return res.json({ valid: false });

    return res.json({
      valid: true,
      restaurantName: restaurant?.name || 'Restaurant',
      purposes: verified.purposes,
      consentState: (customer as any).consentState?.WHATSAPP || null,
      preferredLanguage: (customer as any).preferredLanguage || 'en',
    });
  } catch {
    return res.json({ valid: false });
  }
};

export const postPublicUnsubscribe = async (req: Request, res: Response) => {
  try {
    const token = String(req.body?.token || req.query?.token || '').trim();
    const action = req.body?.action === 'RESUBSCRIBE' ? 'RESUBSCRIBE' : 'UNSUBSCRIBE';
    const verified = verifyUnsubscribeToken(token);

    // Always return neutral 200 to prevent customer existence or token oracle probing
    if (!verified) {
      return res.json({ processed: true });
    }

    const customer = await Customer.findOne({
      _id: verified.customerId,
      restaurantId: verified.restaurantId,
    });
    if (!customer) {
      return res.json({ processed: true });
    }

    const settings = await getOrInitMessagingSettings(verified.restaurantId);
    const requestedPurposes: ConsentPurpose[] = Array.isArray(req.body?.purposes)
      ? req.body.purposes.filter(
          (p: any): p is ConsentPurpose =>
            p === 'MARKETING' || p === 'LOYALTY_UPDATES'
        )
      : (verified.purposes.filter(
          (p): p is ConsentPurpose => p === 'MARKETING' || p === 'LOYALTY_UPDATES'
        ) as ConsentPurpose[]);

    const purposes: ConsentPurpose[] =
      requestedPurposes.length > 0 ? requestedPurposes : ['MARKETING', 'LOYALTY_UPDATES'];

    const status = action === 'RESUBSCRIBE' ? 'GRANTED' : 'WITHDRAWN';

    for (const purpose of purposes) {
      await recordCustomerConsent({
        restaurantId: verified.restaurantId,
        customerId: customer._id.toString(),
        channel: 'WHATSAPP',
        purpose,
        status,
        source: 'UNSUBSCRIBE_LINK',
        noticeVersion: settings.consentNotice?.version || 'v1',
        note: action === 'RESUBSCRIBE' ? 'Re-subscribed via unsubscribe page' : 'Unsubscribed via link',
      });
    }

    const hash = customer.phoneHash || computePhoneHash(customer.phone || '');
    if (action === 'UNSUBSCRIBE' && purposes.includes('MARKETING') && purposes.includes('LOYALTY_UPDATES')) {
      if (hash) {
        await suppressPhone({
          restaurantId: verified.restaurantId,
          phoneHash: hash,
          channel: 'WHATSAPP',
          reason: 'OPT_OUT',
          note: 'Unsubscribed via public unsubscribe link',
        });
      }
    } else if (action === 'RESUBSCRIBE' && hash) {
      await MessageSuppression.deleteOne({
        restaurantId: verified.restaurantId,
        phoneHash: hash,
        channel: 'WHATSAPP',
        reason: 'OPT_OUT',
      });
    }

    return res.json({ processed: true, action });
  } catch {
    return res.json({ processed: true });
  }
};
