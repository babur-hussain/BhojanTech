import Razorpay from 'razorpay';
import dotenv from 'dotenv';

dotenv.config();

const key_id = process.env.RAZORPAY_KEY_ID || '';
const key_secret = process.env.RAZORPAY_KEY_SECRET || '';

function applyBaseUrlOverride(instance: Razorpay) {
  const customBase = process.env.RAZORPAY_API_BASE_URL?.trim();
  if (customBase && (instance as any)?.api?.rq?.defaults) {
    (instance as any).api.rq.defaults.baseURL = customBase.replace(/\/$/, '');
  }
}

let razorpayInstance: Razorpay | null = null;

if (key_id && key_secret) {
  razorpayInstance = new Razorpay({
    key_id,
    key_secret,
  });
  applyBaseUrlOverride(razorpayInstance);
  console.log('Razorpay initialized.');
} else {
  console.warn('Razorpay keys are missing. Payments will not work.');
}

export function configureRazorpayForTesting(opts?: {
  keyId?: string;
  keySecret?: string;
  baseUrl?: string;
}): Razorpay | null {
  const id = opts?.keyId ?? process.env.RAZORPAY_KEY_ID ?? '';
  const secret = opts?.keySecret ?? process.env.RAZORPAY_KEY_SECRET ?? '';
  if (opts?.baseUrl !== undefined) {
    process.env.RAZORPAY_API_BASE_URL = opts.baseUrl;
  }
  if (!id || !secret) return razorpayInstance;
  razorpayInstance = new Razorpay({ key_id: id, key_secret: secret });
  applyBaseUrlOverride(razorpayInstance);
  razorpay = razorpayInstance;
  return razorpayInstance;
}

export let razorpay = razorpayInstance;
