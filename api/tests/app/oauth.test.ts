import request from 'supertest';
import { prismaMock, resetPrismaMock, ORG_ID, USER_ID } from '../prismaMock';

jest.mock('../../src/lib/prisma', () => ({ prisma: require('../prismaMock').prismaMock }));

import app from '../../src/index';

const fetchMock = jest.fn();
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

beforeAll(() => {
  global.fetch = fetchMock as unknown as typeof fetch;
});

beforeEach(() => {
  resetPrismaMock();
  fetchMock.mockReset();
});

/** Starts the Google flow and returns the oauth cookie + the state Google would echo back. */
const startGoogle = async (query = '') => {
  const res = await request(app).get(`/api/app/auth/google${query}`);
  const location = new URL(res.headers.location);
  const cookie = (res.headers['set-cookie'] as unknown as string[]).find((c) => c.startsWith('skedula_oauth='))!.split(';')[0];
  return { res, location, cookie, state: location.searchParams.get('state')! };
};

const googleSucceeds = () =>
  fetchMock
    .mockResolvedValueOnce(json(200, { access_token: 'at', refresh_token: 'rt', expires_in: 3600, scope: 'openid email https://www.googleapis.com/auth/calendar.freebusy https://www.googleapis.com/auth/calendar.events' }))
    .mockResolvedValueOnce(json(200, { sub: 'g-123', email: 'Asha@MindRoots.com', email_verified: true, given_name: 'Asha', family_name: 'Verma' }));

const user = { id: USER_ID, email: 'asha@mindroots.com', isActive: true, avatarUrl: null };

describe('GET /api/app/auth/google', () => {
  it('redirects to Google with PKCE and state, and sets the flow cookie', async () => {
    const { res, location, cookie } = await startGoogle();
    expect(res.status).toBe(302);
    expect(location.origin + location.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth');
    expect(location.searchParams.get('code_challenge_method')).toBe('S256');
    expect(location.searchParams.get('redirect_uri')).toBe('http://api.test/api/app/auth/google/callback');
    expect(location.searchParams.get('scope')).toContain('calendar.events');
    expect(cookie).toMatch(/^skedula_oauth=/);
  });

  it('says so when a provider is not configured', async () => {
    const res = await request(app).get('/api/app/auth/microsoft');
    expect(res.headers.location).toBe('http://web.test/sign-in?error=microsoft_not_configured');
  });
});

describe('GET /api/app/auth/google/callback', () => {
  it('refuses a state that does not match the cookie (CSRF)', async () => {
    const { cookie } = await startGoogle();
    const res = await request(app).get('/api/app/auth/google/callback?code=abc&state=forged').set('Cookie', cookie);
    expect(res.headers.location).toBe('http://web.test/sign-in?error=session_expired');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('refuses a callback with no flow cookie', async () => {
    const res = await request(app).get('/api/app/auth/google/callback?code=abc&state=x');
    expect(res.headers.location).toBe('http://web.test/sign-in?error=session_expired');
  });

  it('signs a new person in with encrypted tokens and sends them to onboarding', async () => {
    const { cookie, state } = await startGoogle();
    googleSucceeds();
    prismaMock.connectedAccount.findUnique.mockResolvedValue(null);
    prismaMock.user.findUnique.mockResolvedValue(null);
    prismaMock.user.create.mockResolvedValue(user);
    prismaMock.organizationMembership.findFirst.mockResolvedValue(null);
    prismaMock.organization.findFirst.mockResolvedValue(null); // no domain auto-join

    const res = await request(app).get(`/api/app/auth/google/callback?code=abc&state=${state}`).set('Cookie', cookie);

    expect(res.headers.location).toBe('http://web.test/onboarding');
    // PKCE verifier was sent with the code exchange.
    expect(String(fetchMock.mock.calls[0][1].body)).toMatch(/code_verifier=/);
    expect(prismaMock.user.create.mock.calls[0][0].data.email).toBe('asha@mindroots.com');
    const stored = prismaMock.connectedAccount.upsert.mock.calls[0][0].create;
    expect(stored.accessTokenEnc).not.toBe('at');
    expect(stored.refreshTokenEnc).not.toBe('rt');
    // An onboarding session: refresh session with no workspace.
    expect(prismaMock.userSession.create.mock.calls[0][0].data.organizationId).toBeNull();
  });

  it('lands an existing member in the app', async () => {
    const { cookie, state } = await startGoogle();
    googleSucceeds();
    prismaMock.connectedAccount.findUnique.mockResolvedValue({ userId: USER_ID, refreshTokenEnc: null });
    prismaMock.user.findUnique.mockResolvedValue(user);
    prismaMock.organizationMembership.findFirst.mockResolvedValue({ organizationId: ORG_ID });

    const res = await request(app).get(`/api/app/auth/google/callback?code=abc&state=${state}`).set('Cookie', cookie);
    expect(res.headers.location).toBe('http://web.test/app');
    expect(prismaMock.userSession.create.mock.calls[0][0].data.organizationId).toBe(ORG_ID);
  });

  it('rejects an unverified Google email', async () => {
    const { cookie, state } = await startGoogle();
    fetchMock
      .mockResolvedValueOnce(json(200, { access_token: 'at', expires_in: 3600 }))
      .mockResolvedValueOnce(json(200, { sub: 'g-1', email: 'x@y.com', email_verified: false }));
    const res = await request(app).get(`/api/app/auth/google/callback?code=abc&state=${state}`).set('Cookie', cookie);
    expect(res.headers.location).toBe('http://web.test/sign-in?error=email_not_verified');
    expect(prismaMock.user.create).not.toHaveBeenCalled();
  });

  it('accepts the invite it started from and joins that workspace', async () => {
    const invite = 'a'.repeat(43);
    const { cookie, state } = await startGoogle(`?invite=${invite}`);
    googleSucceeds();
    prismaMock.connectedAccount.findUnique.mockResolvedValue(null);
    prismaMock.user.findUnique.mockResolvedValue(user);
    prismaMock.invitation.findUnique.mockResolvedValue({
      id: 'inv', email: null, role: 'MEMBER', organizationId: ORG_ID, revokedAt: null, acceptedAt: null,
      expiresAt: new Date(Date.now() + 60_000), organization: { id: ORG_ID, name: 'Mind Roots', isActive: true },
    });
    prismaMock.organizationMembership.findUnique.mockResolvedValue(null);

    const res = await request(app).get(`/api/app/auth/google/callback?code=abc&state=${state}`).set('Cookie', cookie);
    expect(res.headers.location).toBe('http://web.test/app/welcome'); // a new joiner sees the welcome steps first
    expect(prismaMock.organizationMembership.create.mock.calls[0][0].data).toMatchObject({ organizationId: ORG_ID, userId: USER_ID, role: 'MEMBER' });
  });

  it('sends a consent refusal back with a clear error', async () => {
    const { cookie, state } = await startGoogle();
    const res = await request(app).get(`/api/app/auth/google/callback?error=access_denied&state=${state}`).set('Cookie', cookie);
    expect(res.headers.location).toBe('http://web.test/sign-in?error=consent_denied');
  });
});

describe('Microsoft profile (nOAuth)', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { providerConfig, isMicrosoftVerifiedEmail } = require('../../src/services/oauth/providers');

  it('identifies the person by the tenant-verified UPN, never by the free-text mail field', async () => {
    fetchMock.mockResolvedValueOnce(json(200, { id: 'ms-1', mail: 'victim@company.com', userPrincipalName: 'Eve@Attacker.com', givenName: 'Eve' }));
    const profile = await providerConfig('microsoft').fetchProfile('at');
    expect(profile.email).toBe('eve@attacker.com');
    expect(profile.emailVerified).toBe(true);
  });

  it('treats guest UPNs as unverified', () => {
    expect(isMicrosoftVerifiedEmail('victim_company.com#ext#@attacker.onmicrosoft.com')).toBe(false);
    expect(isMicrosoftVerifiedEmail('')).toBe(false);
    expect(isMicrosoftVerifiedEmail('asha@mindroots.com')).toBe(true);
  });
});
