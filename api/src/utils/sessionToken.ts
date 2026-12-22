import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import type { Response } from 'express';

export const ACCESS_COOKIE = 'skedula_access_token';
export const REFRESH_COOKIE = 'skedula_refresh_token';

const ACCESS_TTL_SECONDS = 15 * 60;
export const REFRESH_TTL_MS = 30 * 24 * 60 * 60 * 1000;

export interface AccessTokenPayload {
  sub: string; // user id
  org: string | null; // active organization id; null while onboarding (no workspace yet)
}

const jwtSecret = (): string => {
  const secret = process.env.JWT_SECRET;
  if (!secret) throw new Error('FATAL: JWT_SECRET environment variable is required');
  return secret;
};

export const signAccessToken = (payload: AccessTokenPayload): string =>
  jwt.sign(payload, jwtSecret(), { expiresIn: ACCESS_TTL_SECONDS });

export const verifyAccessToken = (token: string): AccessTokenPayload | null => {
  try {
    const decoded = jwt.verify(token, jwtSecret(), { algorithms: ['HS256'] });
    if (typeof decoded !== 'object' || typeof decoded.sub !== 'string') return null;
    if (decoded.org !== null && typeof decoded.org !== 'string') return null;
    return { sub: decoded.sub, org: decoded.org };
  } catch {
    return null;
  }
};

// The raw refresh token lives only in the cookie; the DB keeps its sha256, so a leaked
// sessions table can't be replayed.
export const generateSessionToken = (): { raw: string; hash: string } => {
  const raw = crypto.randomBytes(48).toString('hex');
  return { raw, hash: hashSessionToken(raw) };
};

export const hashSessionToken = (raw: string): string => crypto.createHash('sha256').update(raw).digest('hex');

const cookieOptions = () => {
  const isProduction = process.env.NODE_ENV === 'production';
  return {
    httpOnly: true,
    secure: isProduction,
    sameSite: isProduction ? ('none' as const) : ('lax' as const),
    path: '/',
  };
};

export const setAuthCookies = (res: Response, accessToken: string, refreshToken: string) => {
  res.cookie(ACCESS_COOKIE, accessToken, { ...cookieOptions(), maxAge: ACCESS_TTL_SECONDS * 1000 });
  res.cookie(REFRESH_COOKIE, refreshToken, { ...cookieOptions(), maxAge: REFRESH_TTL_MS });
};

export const clearAuthCookies = (res: Response) => {
  res.clearCookie(ACCESS_COOKIE, cookieOptions());
  res.clearCookie(REFRESH_COOKIE, cookieOptions());
};
