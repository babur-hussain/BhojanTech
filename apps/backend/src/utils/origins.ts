const PROD_ORIGINS = [
  'https://bhojantech.com',
  'https://pos.bhojantech.com',
  'https://bhojan-tech-web.vercel.app',
  'https://bhojan-tech-super-admin.vercel.app',
  'https://restaurantos.lfvs.in',
  'https://restaurantsos.lfvs.in',
  'https://admin.restaurantsos.lfvs.in',
  'https://superadmin.restaurantsos.lfvs.in',
  'https://super-admin.restaurantsos.lfvs.in',
  'https://customer.lfvs.in',
  ...(process.env.CORS_ORIGINS
    ? process.env.CORS_ORIGINS.split(',').map((s) => s.trim()).filter(Boolean)
    : []),
];

const DEV_ORIGINS = [
  'http://localhost:5173',
  'http://localhost:3000',
  'http://localhost:5174',
  'http://localhost:5175',
];

export const ALLOWED_ORIGINS: string[] =
  process.env.NODE_ENV === 'production' ? PROD_ORIGINS : DEV_ORIGINS;

export function isTrustedOrigin(originHeader?: string, refererHeader?: string): boolean {
  if (originHeader) {
    return ALLOWED_ORIGINS.includes(originHeader);
  }
  if (refererHeader) {
    try {
      const refOrigin = new URL(refererHeader).origin;
      return ALLOWED_ORIGINS.includes(refOrigin);
    } catch {
      return false;
    }
  }
  return false;
}
