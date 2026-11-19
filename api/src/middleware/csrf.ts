import crypto from 'crypto';
import type { NextFunction, Request, Response } from 'express';
import { isValidInternalServiceKey } from '../utils/internalServiceKey';

const CSRF_COOKIE_NAME = 'XSRF-TOKEN';
const CSRF_HEADER_NAME = 'x-xsrf-token';

function csrfCookieOptions() {
  const isProduction = process.env.NODE_ENV === 'production';
  return {
    // Not httpOnly: same-site JS must read it and mirror it into the header — that is
    // the proof the request didn't originate cross-site.
    httpOnly: false,
    secure: isProduction,
    sameSite: isProduction ? ('none' as const) : ('lax' as const),
    path: '/',
  };
}

// Mounted globally, before routes, so every client already holds a CSRF cookie by the
// time it needs to send one back — no "give me a token" endpoint needed.
export const ensureCsrfCookie = (req: Request, res: Response, next: NextFunction) => {
  if (!req.cookies?.[CSRF_COOKIE_NAME]) {
    res.cookie(CSRF_COOKIE_NAME, crypto.randomBytes(32).toString('hex'), csrfCookieOptions());
  }
  next();
};

// Double-submit check on every mutating request. ai-service (no browser, no cookies) is
// exempt; it proves itself with the internal key instead.
export const verifyCsrfToken = (req: Request, res: Response, next: NextFunction) => {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  if (isValidInternalServiceKey(req.headers['x-internal-service-key'])) return next();

  const tokenFromHeader = req.headers[CSRF_HEADER_NAME];
  const tokenFromCookie = req.cookies?.[CSRF_COOKIE_NAME];
  if (typeof tokenFromHeader !== 'string' || typeof tokenFromCookie !== 'string') {
    return res.status(403).json({ message: 'CSRF token missing or invalid' });
  }

  const headerBuf = Buffer.from(tokenFromHeader);
  const cookieBuf = Buffer.from(tokenFromCookie);
  if (headerBuf.length !== cookieBuf.length || !crypto.timingSafeEqual(headerBuf, cookieBuf)) {
    return res.status(403).json({ message: 'CSRF token mismatch' });
  }
  next();
};
