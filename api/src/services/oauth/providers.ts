import type { AuthProvider } from '@prisma/client';

// Google and Microsoft sign-in. Both use the authorization-code flow with PKCE; signing in
// also grants calendar access, so one consent screen connects the account and the calendar.
// Scopes and endpoints are documented in docs/05_INTEGRATIONS.md.

export type ProviderSlug = 'google' | 'microsoft';

export interface OAuthTokens {
  accessToken: string;
  refreshToken: string | null;
  expiresAt: Date | null;
  scopes: string[];
}

export interface OAuthProfile {
  providerAccountId: string;
  email: string;
  emailVerified: boolean;
  firstName: string;
  lastName: string;
  avatarUrl: string | null;
}

export interface ProviderConfig {
  slug: ProviderSlug;
  enumValue: AuthProvider;
  label: string;
  clientId: string | undefined;
  clientSecret: string | undefined;
  authorizeUrl: string;
  tokenUrl: string;
  scopes: string[];
  // Scopes that mean "Pimon can use this calendar".
  calendarScopes: string[];
  extraAuthorizeParams: Record<string, string>;
  fetchProfile: (accessToken: string) => Promise<OAuthProfile>;
}

const getJson = async (url: string, accessToken: string): Promise<Record<string, unknown>> => {
  const response = await fetch(url, { headers: { Authorization: `Bearer ${accessToken}` }, signal: AbortSignal.timeout(10_000) });
  if (!response.ok) throw new Error(`Profile request failed (${response.status})`);
  return (await response.json()) as Record<string, unknown>;
};

const str = (value: unknown): string => (typeof value === 'string' ? value : '');

const GOOGLE_CALENDAR_SCOPES = [
  'https://www.googleapis.com/auth/calendar.freebusy',
  'https://www.googleapis.com/auth/calendar.events',
];

const MICROSOFT_CALENDAR_SCOPES = ['Calendars.ReadWrite'];

export const providerConfig = (slug: ProviderSlug): ProviderConfig => {
  if (slug === 'google') {
    return {
      slug,
      enumValue: 'GOOGLE',
      label: 'Google',
      clientId: process.env.GOOGLE_CLIENT_ID,
      clientSecret: process.env.GOOGLE_CLIENT_SECRET,
      authorizeUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
      tokenUrl: 'https://oauth2.googleapis.com/token',
      scopes: ['openid', 'email', 'profile', ...GOOGLE_CALENDAR_SCOPES],
      calendarScopes: GOOGLE_CALENDAR_SCOPES,
      // offline + consent → a refresh token every time, so Pimon can reach the calendar later.
      extraAuthorizeParams: { access_type: 'offline', prompt: 'consent select_account', include_granted_scopes: 'true' },
      fetchProfile: async (accessToken) => {
        const p = await getJson('https://openidconnect.googleapis.com/v1/userinfo', accessToken);
        return {
          providerAccountId: str(p.sub),
          email: str(p.email).toLowerCase(),
          emailVerified: p.email_verified === true,
          firstName: str(p.given_name) || str(p.name) || str(p.email).split('@')[0] || 'there',
          lastName: str(p.family_name),
          avatarUrl: str(p.picture) || null,
        };
      },
    };
  }
  const tenant = process.env.MICROSOFT_TENANT || 'common';
  return {
    slug,
    enumValue: 'MICROSOFT',
    label: 'Microsoft',
    clientId: process.env.MICROSOFT_CLIENT_ID,
    clientSecret: process.env.MICROSOFT_CLIENT_SECRET,
    authorizeUrl: `https://login.microsoftonline.com/${tenant}/oauth2/v2.0/authorize`,
    tokenUrl: `https://login.microsoftonline.com/${tenant}/oauth2/v2.0/token`,
    scopes: ['openid', 'profile', 'email', 'offline_access', 'User.Read', ...MICROSOFT_CALENDAR_SCOPES],
    calendarScopes: MICROSOFT_CALENDAR_SCOPES,
    extraAuthorizeParams: { response_mode: 'query', prompt: 'select_account' },
    fetchProfile: async (accessToken) => {
      const p = await getJson('https://graph.microsoft.com/v1.0/me', accessToken);
      // Only the userPrincipalName is proven: it must sit on a domain the tenant has verified (or be
      // the personal Microsoft account's own address). `mail` is a free-text field any tenant admin
      // can set to someone else's address ("nOAuth"), so it is never used to identify a person.
      // Guest UPNs (`…#EXT#@…`) are not real addresses and are refused.
      const email = str(p.userPrincipalName).toLowerCase();
      return {
        providerAccountId: str(p.id),
        email,
        emailVerified: isMicrosoftVerifiedEmail(email),
        firstName: str(p.givenName) || str(p.displayName) || email.split('@')[0] || 'there',
        lastName: str(p.surname),
        avatarUrl: null,
      };
    },
  };
};

/** A UPN that is a plain address on a tenant-verified domain. */
export const isMicrosoftVerifiedEmail = (upn: string) =>
  /^[^\s@#]+@[^\s@#]+\.[^\s@#]+$/.test(upn);

export const isProviderConfigured = (slug: ProviderSlug) => {
  const c = providerConfig(slug);
  return !!(c.clientId && c.clientSecret);
};

export const callbackUrl = (slug: ProviderSlug) =>
  `${(process.env.PUBLIC_API_URL || 'http://localhost:4050').replace(/\/+$/, '')}/api/app/auth/${slug}/callback`;

export const exchangeCode = async (config: ProviderConfig, code: string, codeVerifier: string): Promise<OAuthTokens> => {
  const body = new URLSearchParams({
    grant_type: 'authorization_code',
    code,
    code_verifier: codeVerifier,
    redirect_uri: callbackUrl(config.slug),
    client_id: config.clientId ?? '',
    client_secret: config.clientSecret ?? '',
  });
  if (config.slug === 'microsoft') body.set('scope', config.scopes.join(' '));

  const response = await fetch(config.tokenUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
    signal: AbortSignal.timeout(10_000),
  });
  const data = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  if (!response.ok || typeof data.access_token !== 'string') {
    throw new Error(`Token exchange failed (${response.status}): ${str(data.error) || 'unknown error'}`);
  }
  const expiresIn = typeof data.expires_in === 'number' ? data.expires_in : Number(data.expires_in);
  return {
    accessToken: data.access_token,
    refreshToken: typeof data.refresh_token === 'string' ? data.refresh_token : null,
    expiresAt: Number.isFinite(expiresIn) ? new Date(Date.now() + expiresIn * 1000) : null,
    scopes: str(data.scope).split(/\s+/).filter(Boolean),
  };
};
