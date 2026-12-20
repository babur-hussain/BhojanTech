import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import { UserRole } from '@restaurant/types';

const JWT_SECRET = process.env.JWT_SECRET;
if (!JWT_SECRET) {
  throw new Error('FATAL: JWT_SECRET environment variable is not set. Server cannot start without it.');
}
// Use a separate secret for refresh tokens — derive from JWT_SECRET if REFRESH_SECRET not set
const REFRESH_SECRET = process.env.REFRESH_SECRET || `${JWT_SECRET}:refresh`;

export const ACCESS_TOKEN_TTL_SECONDS = 60 * 60; // 1 hour
export const REFRESH_TOKEN_TTL_SECONDS = 7 * 24 * 60 * 60; // 7 days
const JWT_EXPIRES_IN = '1h';
const REFRESH_EXPIRES_IN = '7d';
const TOKEN_ISSUER = 'bhojantech-api';
const TOKEN_AUDIENCE = 'bhojantech-web';

export interface JwtPayload {
  userId: string;
  sid?: string;
  name?: string;
  role: UserRole;
  restaurantId?: string;
  branchId?: string; // Set for staff/waiters
  accessibleBranches?: string[]; // Set for branch managers
  permissions?: string[];
}

export interface RefreshJwtPayload {
  userId: string;
  sid?: string;
  jti?: string;
  type: string;
}

export const generateTokens = (payload: JwtPayload & { sid: string }) => {
  if (!payload.sid) {
    throw new Error('Session ID (sid) is required to generate tokens');
  }
  const jti = crypto.randomBytes(16).toString('hex');

  const accessToken = jwt.sign(payload, JWT_SECRET, {
    algorithm: 'HS256',
    expiresIn: JWT_EXPIRES_IN,
    issuer: TOKEN_ISSUER,
    audience: TOKEN_AUDIENCE,
  });
  const refreshToken = jwt.sign(
    { userId: payload.userId, sid: payload.sid, jti, type: 'refresh' },
    REFRESH_SECRET,
    {
      algorithm: 'HS256',
      expiresIn: REFRESH_EXPIRES_IN,
      issuer: TOKEN_ISSUER,
      audience: TOKEN_AUDIENCE,
    }
  );

  return { accessToken, refreshToken };
};

export const verifyToken = (token: string): JwtPayload => {
  return jwt.verify(token, JWT_SECRET, {
    algorithms: ['HS256'],
    issuer: TOKEN_ISSUER,
    audience: TOKEN_AUDIENCE,
  }) as JwtPayload;
};

export const verifyRefreshToken = (token: string): RefreshJwtPayload => {
  return jwt.verify(token, REFRESH_SECRET, {
    algorithms: ['HS256'],
    issuer: TOKEN_ISSUER,
    audience: TOKEN_AUDIENCE,
  }) as RefreshJwtPayload;
};
