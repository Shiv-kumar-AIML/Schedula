import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import type { Prisma } from '@prisma/client';
import { encryptSecret } from '../../utils/secretEncryption';
import type { OAuthProfile, OAuthTokens, ProviderConfig, ProviderSlug } from './providers';
import { callbackUrl } from './providers';

// The short-lived cookie that carries PKCE + state across the provider redirect. Signed, so
// it can't be forged; httpOnly + SameSite=Lax, so it comes back on the provider's top-level
// GET redirect and nowhere else.
export const OAUTH_COOKIE = 'skedula_oauth';
const OAUTH_TTL_SECONDS = 10 * 60;

export interface OAuthFlowState {
  provider: ProviderSlug;
  state: string;
  codeVerifier: string;
  // Raw invite token when signing in from an invite link — accepted after sign-in.
  invite: string | null;
}

const secret = () => {
  const s = process.env.JWT_SECRET;
  if (!s) throw new Error('FATAL: JWT_SECRET environment variable is required');
  return s;
};

const base64url = (buf: Buffer) => buf.toString('base64url');

export const startFlow = (config: ProviderConfig, invite: string | null) => {
  const flow: OAuthFlowState = {
    provider: config.slug,
    state: base64url(crypto.randomBytes(24)),
    codeVerifier: base64url(crypto.randomBytes(48)),
    invite,
  };
  const challenge = base64url(crypto.createHash('sha256').update(flow.codeVerifier).digest());
  const params = new URLSearchParams({
    client_id: config.clientId ?? '',
    redirect_uri: callbackUrl(config.slug),
    response_type: 'code',
    scope: config.scopes.join(' '),
    state: flow.state,
    code_challenge: challenge,
    code_challenge_method: 'S256',
    ...config.extraAuthorizeParams,
  });
  return {
    url: `${config.authorizeUrl}?${params.toString()}`,
    cookie: jwt.sign(flow, secret(), { expiresIn: OAUTH_TTL_SECONDS }),
    maxAgeMs: OAUTH_TTL_SECONDS * 1000,
  };
};

// The flow from the cookie, only if it is ours, unexpired, for this provider, and its state
// matches the one the provider echoed back (constant-time).
export const readFlow = (cookie: unknown, provider: ProviderSlug, returnedState: unknown): OAuthFlowState | null => {
  if (typeof cookie !== 'string' || typeof returnedState !== 'string') return null;
  try {
    const flow = jwt.verify(cookie, secret(), { algorithms: ['HS256'] }) as OAuthFlowState;
    if (flow.provider !== provider) return null;
    const a = Buffer.from(flow.state);
    const b = Buffer.from(returnedState);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
    return flow;
  } catch {
    return null;
  }
};

export const hasCalendarAccess = (config: ProviderConfig, scopes: string[]) =>
  config.calendarScopes.every((scope) =>
    scopes.some((granted) => granted === scope || granted.toLowerCase() === scope.toLowerCase() || granted.endsWith(`/${scope}`)),
  );

/**
 * Finds or creates the user for a provider profile and stores the account's tokens.
 * Matching: the same provider account first, then the same (verified) email — so one person
 * signing in with Google and later Microsoft under the same address is one Skedula user.
 */
export const upsertUserFromProfile = async (
  tx: Prisma.TransactionClient,
  config: ProviderConfig,
  profile: OAuthProfile,
  tokens: OAuthTokens,
) => {
  const existingAccount = await tx.connectedAccount.findUnique({
    where: { provider_providerAccountId: { provider: config.enumValue, providerAccountId: profile.providerAccountId } },
    select: { userId: true, refreshTokenEnc: true },
  });

  // Linking by email is only safe when the provider proved the address; the route refuses
  // unverified profiles, and this re-checks so no other caller can link an account by email.
  if (!existingAccount && !profile.emailVerified) throw new Error('Refusing to link an unverified email');
  let user =
    (existingAccount && (await tx.user.findUnique({ where: { id: existingAccount.userId } }))) ||
    (await tx.user.findUnique({ where: { email: profile.email } }));

  if (!user) {
    user = await tx.user.create({
      data: {
        email: profile.email,
        firstName: profile.firstName,
        lastName: profile.lastName,
        avatarUrl: profile.avatarUrl,
      },
    });
  } else if (!user.avatarUrl && profile.avatarUrl) {
    user = await tx.user.update({ where: { id: user.id }, data: { avatarUrl: profile.avatarUrl } });
  }

  const tokenData = {
    userId: user.id,
    email: profile.email,
    scopes: tokens.scopes.length ? tokens.scopes : config.scopes,
    accessTokenEnc: encryptSecret(tokens.accessToken),
    // Providers only sometimes resend a refresh token — keep the one we have otherwise.
    refreshTokenEnc: tokens.refreshToken ? encryptSecret(tokens.refreshToken) : (existingAccount?.refreshTokenEnc ?? null),
    expiresAt: tokens.expiresAt,
    status: 'active',
  };
  await tx.connectedAccount.upsert({
    where: { provider_providerAccountId: { provider: config.enumValue, providerAccountId: profile.providerAccountId } },
    create: { provider: config.enumValue, providerAccountId: profile.providerAccountId, ...tokenData },
    update: tokenData,
  });

  return user;
};
