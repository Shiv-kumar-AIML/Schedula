import type { ConnectedAccount } from '@prisma/client';
import { prisma } from '../../lib/prisma';
import { tryLock } from '../../lib/redis';
import { decryptSecret, encryptSecret } from '../../utils/secretEncryption';
import { providerConfig, type ProviderSlug } from '../oauth/providers';
import { CalendarAuthError, CalendarUnavailableError } from './types';

// A usable access token for a connected account: the stored one while it's fresh, otherwise a
// refreshed one (saved back, encrypted). A refresh the provider rejects marks the account
// "revoked" so the person is asked to reconnect, and it isn't retried on every request.

const SKEW_MS = 60_000;

const slugOf = (account: Pick<ConnectedAccount, 'provider'>): ProviderSlug => (account.provider === 'GOOGLE' ? 'google' : 'microsoft');

// Concurrent requests for the same account share one refresh: in-process via inFlight, and
// across API instances via a Redis lock (Microsoft rotates refresh tokens, so two parallel
// refreshes can leave the stored one already used).
const inFlight = new Map<string, Promise<string>>();

export const accessTokenFor = async (account: ConnectedAccount): Promise<string> => {
  if (account.status !== 'active') throw new CalendarAuthError('This calendar needs to be reconnected.');
  if (account.expiresAt && account.expiresAt.getTime() - SKEW_MS > Date.now()) return decryptSecret(account.accessTokenEnc);
  if (!account.expiresAt) return decryptSecret(account.accessTokenEnc);

  const running = inFlight.get(account.id);
  if (running) return running;
  const refresh = refreshOnce(account).finally(() => inFlight.delete(account.id));
  inFlight.set(account.id, refresh);
  return refresh;
};

const LOCK_TTL_MS = 30_000;
const WAIT_STEP_MS = 250;
const WAIT_MAX_MS = 12_000;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const refreshOnce = async (account: ConnectedAccount): Promise<string> => {
  const release = await tryLock(`lock:token:${account.id}`, LOCK_TTL_MS).catch(() => async () => undefined);
  if (release) {
    try {
      // Re-read under the lock: another instance may have refreshed (and, for Microsoft, rotated the
      // refresh token) since the caller loaded this row. Refreshing with that stale token would be
      // refused and wrongly mark the calendar revoked.
      const current = await prisma.connectedAccount.findUnique({ where: { id: account.id } });
      if (!current || current.status !== 'active') throw new CalendarAuthError('This calendar needs to be reconnected.');
      if (current.expiresAt && current.expiresAt.getTime() - SKEW_MS > Date.now()) return decryptSecret(current.accessTokenEnc);
      return await refreshAccount(current);
    } finally {
      await release();
    }
  }
  // Another instance is refreshing: wait for it to save the new token.
  for (let waited = 0; waited < WAIT_MAX_MS; waited += WAIT_STEP_MS) {
    await sleep(WAIT_STEP_MS);
    const now = await prisma.connectedAccount.findUnique({ where: { id: account.id } });
    if (!now || now.status !== 'active') throw new CalendarAuthError('This calendar needs to be reconnected.');
    if (now.expiresAt && now.expiresAt.getTime() - SKEW_MS > Date.now()) return decryptSecret(now.accessTokenEnc);
  }
  throw new CalendarUnavailableError('The calendar token is being refreshed. Try again in a moment.');
};

const refreshAccount = async (account: ConnectedAccount): Promise<string> => {
  if (!account.refreshTokenEnc) {
    await markRevoked(account.id);
    throw new CalendarAuthError('No refresh token stored; the person must sign in again.');
  }
  const config = providerConfig(slugOf(account));
  const body = new URLSearchParams({
    grant_type: 'refresh_token',
    refresh_token: decryptSecret(account.refreshTokenEnc),
    client_id: config.clientId ?? '',
    client_secret: config.clientSecret ?? '',
  });
  if (config.slug === 'microsoft') body.set('scope', config.scopes.join(' '));

  let response: Response;
  try {
    response = await fetch(config.tokenUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    throw new CalendarUnavailableError(`${config.label} could not be reached to refresh the token.`);
  }
  const data = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  if (!response.ok || typeof data.access_token !== 'string') {
    // invalid_grant = revoked or expired consent: only reconnecting fixes it.
    if (response.status === 400 || response.status === 401) {
      await markRevoked(account.id);
      throw new CalendarAuthError(`${config.label} refused to refresh the token (${String(data.error ?? response.status)}).`);
    }
    throw new CalendarUnavailableError(`${config.label} token refresh failed (${response.status}).`);
  }
  const expiresIn = Number(data.expires_in);
  await prisma.connectedAccount.update({
    where: { id: account.id },
    data: {
      accessTokenEnc: encryptSecret(data.access_token),
      // Microsoft rotates refresh tokens; Google usually doesn't resend one.
      ...(typeof data.refresh_token === 'string' ? { refreshTokenEnc: encryptSecret(data.refresh_token) } : {}),
      expiresAt: Number.isFinite(expiresIn) ? new Date(Date.now() + expiresIn * 1000) : null,
    },
  });
  return data.access_token;
};

const markRevoked = (id: string) => prisma.connectedAccount.update({ where: { id }, data: { status: 'revoked' } }).catch(() => undefined);
