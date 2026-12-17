import mongoose, { Schema, Document } from 'mongoose';

export type LegacyOptInTreatment = 'EXPLICIT_ONLY' | 'TREAT_AS_CONSENT';
export type SupportedLanguage = 'en' | 'hi';

export interface IMessagingSettings extends Document {
  restaurantId: mongoose.Types.ObjectId;
  messagingEnabled: boolean;
  messagingPaused: boolean;
  defaultLanguage: SupportedLanguage;
  quietHours: {
    start: string; // HH:mm IST
    end: string; // HH:mm IST
  };
  frequencyCap: {
    maxMarketingPerWeek: number;
    maxPromotionalAndUpdatesPerDay: number;
    minGapHours: number;
  };
  dailySendCapPerRestaurant: number;
  monthlyBudgetINR: number | null;
  costRatesINR: {
    MARKETING: number;
    UTILITY: number;
  };
  autoPauseOnBudget: boolean;
  attributionWindowDays: number;
  defaultHoldoutPercent: number;
  optOutKeywords: string[];
  optInKeywords: string[];
  legacyOptInTreatment: LegacyOptInTreatment;
  legacyOptInAck: {
    confirmed: boolean;
    confirmedByUserId?: mongoose.Types.ObjectId;
    confirmedAt?: Date;
    statement?: string;
  };
  consentNotice: {
    version: string;
    en: string;
    hi: string;
  };
  unsubscribeBaseUrl?: string;
  updatedAt: Date;
}

export const DEFAULT_CONSENT_NOTICE_EN =
  'Draft (for owner and counsel review): By checking these boxes, you agree to receive loyalty updates and/or promotional offers from this restaurant via WhatsApp/SMS. You can reply STOP or use the unsubscribe link in any message to withdraw consent anytime.';

export const DEFAULT_CONSENT_NOTICE_HI =
  'ड्राफ्ट (मालिक और कानूनी सलाहकार की समीक्षा हेतु): इन बॉक्स पर टिक करके आप इस रेस्टोरेंट से WhatsApp/SMS के माध्यम से लॉयल्टी अपडेट और/या प्रमोशनल ऑफ़र प्राप्त करने की सहमति देते हैं। आप किसी भी समय STOP लिखकर या अनसब्स्क्राइब लिंक से सहमति वापस ले सकते हैं।';

const MessagingSettingsSchema = new Schema<IMessagingSettings>(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true, unique: true },
    messagingEnabled: { type: Boolean, default: false },
    messagingPaused: { type: Boolean, default: false },
    defaultLanguage: { type: String, enum: ['en', 'hi'], default: 'en' },
    quietHours: {
      start: { type: String, default: '21:00' },
      end: { type: String, default: '09:00' },
    },
    frequencyCap: {
      maxMarketingPerWeek: { type: Number, default: 2, min: 0 },
      maxPromotionalAndUpdatesPerDay: { type: Number, default: 3, min: 0 },
      minGapHours: { type: Number, default: 24, min: 0 },
    },
    dailySendCapPerRestaurant: { type: Number, default: 500, min: 1 },
    monthlyBudgetINR: { type: Number, default: null },
    costRatesINR: {
      MARKETING: { type: Number, default: 0, min: 0 },
      UTILITY: { type: Number, default: 0, min: 0 },
    },
    autoPauseOnBudget: { type: Boolean, default: true },
    attributionWindowDays: { type: Number, default: 7, min: 1, max: 90 },
    defaultHoldoutPercent: { type: Number, default: 10, min: 0, max: 50 },
    optOutKeywords: {
      type: [String],
      default: ['STOP', 'UNSUBSCRIBE', 'STOP ALL', 'BAND', 'बंद'],
    },
    optInKeywords: {
      type: [String],
      default: ['START', 'SUBSCRIBE'],
    },
    legacyOptInTreatment: {
      type: String,
      enum: ['EXPLICIT_ONLY', 'TREAT_AS_CONSENT'],
      default: 'EXPLICIT_ONLY',
    },
    legacyOptInAck: {
      confirmed: { type: Boolean, default: false },
      confirmedByUserId: { type: Schema.Types.ObjectId, ref: 'User' },
      confirmedAt: { type: Date },
      statement: { type: String },
    },
    consentNotice: {
      version: { type: String, default: 'v1' },
      en: { type: String, default: DEFAULT_CONSENT_NOTICE_EN },
      hi: { type: String, default: DEFAULT_CONSENT_NOTICE_HI },
    },
    unsubscribeBaseUrl: { type: String },
  },
  { timestamps: true }
);

export const MessagingSettings = mongoose.model<IMessagingSettings>(
  'MessagingSettings',
  MessagingSettingsSchema
);
