import { Request, Response, NextFunction, CookieOptions } from 'express';
import crypto from 'crypto';
import { constantTimeEqual } from '../utils/security';
import { isTrustedOrigin } from '../utils/origins';
import { REFRESH_TOKEN_TTL_SECONDS } from '../utils/jwt';

export const REFRESH_COOKIE_NAME = 'bhojantech_rt';
export const CSRF_COOKIE_NAME = 'bhojantech_csrf';

function resolveCookieSameSite(): 'strict' | 'lax' | 'none' {
  const raw = (process.env.AUTH_COOKIE_SAMESITE || '').trim().toLowerCase();
  if (raw === 'strict' || raw === 'lax' || raw === 'none') {
    return raw;
  }
  // Web is deployed on separate eTLD+1 origins (e.g. bhojantech.com / vercel.app -> server.bhojantech.lfvs.in)
  return process.env.NODE_ENV === 'production' ? 'none' : 'lax';
}

export function getRefreshCookieOptions(): CookieOptions {
  const isProd = process.env.NODE_ENV === 'production';
  const sameSite = resolveCookieSameSite();
  const domain = process.env.AUTH_COOKIE_DOMAIN?.trim() || undefined;
  return {
    httpOnly: true,
    secure: isProd || sameSite === 'none',
    sameSite,
    path: '/api/auth',
    maxAge: REFRESH_TOKEN_TTL_SECONDS * 1000,
    ...(domain ? { domain } : {}),
  };
}

export function getCsrfCookieOptions(): CookieOptions {
  const isProd = process.env.NODE_ENV === 'production';
  const sameSite = resolveCookieSameSite();
  const domain = process.env.AUTH_COOKIE_DOMAIN?.trim() || undefined;
  return {
    httpOnly: true,
    secure: isProd || sameSite === 'none',
    sameSite,
    path: '/api/auth',
    maxAge: 24 * 60 * 60 * 1000,
    ...(domain ? { domain } : {}),
  };
}

export function getClearAuthCookieOptions(): CookieOptions {
  const isProd = process.env.NODE_ENV === 'production';
  const sameSite = resolveCookieSameSite();
  const domain = process.env.AUTH_COOKIE_DOMAIN?.trim() || undefined;
  return {
    httpOnly: true,
    secure: isProd || sameSite === 'none',
    sameSite,
    path: '/api/auth',
    ...(domain ? { domain } : {}),
  };
}

export function ensureCsrfTokenCookie(req: Request, res: Response): string {
  const existing = req.cookies?.[CSRF_COOKIE_NAME];
  if (typeof existing === 'string' && /^[a-f0-9]{64}$/i.test(existing)) {
    return existing;
  }
  const token = crypto.randomBytes(32).toString('hex');
  res.cookie(CSRF_COOKIE_NAME, token, getCsrfCookieOptions());
  return token;
}

export const csrfTokenGenerator = (req: Request, res: Response, next: NextFunction) => {
  ensureCsrfTokenCookie(req, res);
  next();
};

/**
 * Enforces Origin/Referer allowlist + double-submit HttpOnly CSRF cookie verification
 * for browser cookie-authenticated endpoints (/api/auth/refresh, /logout, /logout-all).
 * Non-browser mobile clients sending body refreshToken without cookies are allowed through
 * provided they do not spoof an untrusted browser Origin.
 */
export const verifyCookieCsrf = (req: Request, res: Response, next: NextFunction) => {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
    return next();
  }

  const origin = req.headers.origin as string | undefined;
  const referer = req.headers.referer as string | undefined;

  if (origin || referer) {
    if (!isTrustedOrigin(origin, referer)) {
      return res.status(403).json({
        error: 'Untrusted request origin',
        code: 'CSRF_ORIGIN_REJECTED',
      });
    }
  }

  const hasRefreshCookie = Boolean(req.cookies?.[REFRESH_COOKIE_NAME]);
  const clientPlatform = String(req.headers['x-client-platform'] || '').toLowerCase();
  const isBrowserContext = hasRefreshCookie || clientPlatform === 'web' || Boolean(origin);

  // Mobile native apps without cookies / Origin send refreshToken in JSON body
  if (!isBrowserContext) {
    return next();
  }

  // If browser sent Authorization: Bearer without cookies (e.g. legacy or Bearer-only call), Bearer is not auto-sent by browser CSRF
  if (!hasRefreshCookie && req.headers.authorization?.startsWith('Bearer ')) {
    return next();
  }

  const cookieToken = req.cookies?.[CSRF_COOKIE_NAME];
  const headerToken = req.headers['x-xsrf-token'];

  if (
    typeof cookieToken !== 'string' ||
    typeof headerToken !== 'string' ||
    !cookieToken ||
    !headerToken ||
    !constantTimeEqual(cookieToken, headerToken)
  ) {
    return res.status(403).json({
      error: 'CSRF token mismatch or missing',
      code: 'CSRF_TOKEN_INVALID',
    });
  }

  return next();
};

export const csrfVerifier = verifyCookieCsrf;
