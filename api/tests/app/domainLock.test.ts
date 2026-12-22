import request from 'supertest';
import { prismaMock, resetPrismaMock, activeMembership, sessionHeaders, ORG_ID, USER_ID } from '../prismaMock';

jest.mock('../../src/lib/prisma', () => ({ prisma: require('../prismaMock').prismaMock }));

import app from '../../src/index';
import { emailAllowedIn, workspaceDomainFor } from '../../src/services/InvitationService';
import { signAccessToken } from '../../src/utils/sessionToken';

const TOKEN = 'b'.repeat(43);
const browser = (req: request.Test, org: string | null = null) =>
  req.set('Cookie', `skedula_access_token=${signAccessToken({ sub: USER_ID, org })}; XSRF-TOKEN=t`).set('X-XSRF-TOKEN', 't');

/** The signed-in account: authenticateIdentity and the route both read user.findUnique. */
const signedInAs = (email: string) => prismaMock.user.findUnique.mockResolvedValue({ id: USER_ID, email, isActive: true });

const invitation = (emailDomain: string | null, over: Record<string, unknown> = {}) => ({
  id: '66666666-6666-4666-8666-666666666666', email: null, role: 'MEMBER', organizationId: ORG_ID, invitedById: USER_ID,
  revokedAt: null, acceptedAt: null, expiresAt: new Date(Date.now() + 86_400_000),
  organization: { id: ORG_ID, name: 'Mind Roots', isActive: true, emailDomain }, ...over,
});

const ENV_KEYS = ['NODE_ENV', 'ALLOW_PERSONAL_EMAIL_WORKSPACES'] as const;
const savedEnv = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
const restoreEnv = () => {
  for (const k of ENV_KEYS) {
    if (savedEnv[k] === undefined) delete process.env[k];
    else process.env[k] = savedEnv[k];
  }
};

beforeEach(() => {
  resetPrismaMock();
  delete process.env.ALLOW_PERSONAL_EMAIL_WORKSPACES;
});
afterEach(restoreEnv);

describe('workspaceDomainFor', () => {
  it('locks a workspace to the creator’s company domain (lowercased)', () => {
    expect(workspaceDomainFor('Raj@MindRoots.com')).toEqual({ domain: 'mindroots.com', allowed: true });
  });

  it('refuses a personal address by default', () => {
    expect(workspaceDomainFor('raj@gmail.com')).toEqual({ domain: null, allowed: false });
  });

  it('allows an unlocked personal workspace when ALLOW_PERSONAL_EMAIL_WORKSPACES=true outside production', () => {
    process.env.NODE_ENV = 'development';
    process.env.ALLOW_PERSONAL_EMAIL_WORKSPACES = 'true';
    expect(workspaceDomainFor('raj@gmail.com')).toEqual({ domain: null, allowed: true });
  });

  it('ignores ALLOW_PERSONAL_EMAIL_WORKSPACES in production', () => {
    process.env.NODE_ENV = 'production';
    process.env.ALLOW_PERSONAL_EMAIL_WORKSPACES = 'true';
    expect(workspaceDomainFor('raj@gmail.com')).toEqual({ domain: null, allowed: false });
  });
});

describe('emailAllowedIn', () => {
  it('admits only the workspace domain, case-insensitively', () => {
    expect(emailAllowedIn('mindroots.com', 'Raj@MINDROOTS.com')).toBe(true);
    expect(emailAllowedIn('MindRoots.com', 'raj@mindroots.com')).toBe(true);
    expect(emailAllowedIn('mindroots.com', 'raj@gmail.com')).toBe(false);
  });

  it('does not admit a lookalike subdomain or suffix', () => {
    expect(emailAllowedIn('mindroots.com', 'raj@evil.mindroots.com')).toBe(false);
    expect(emailAllowedIn('mindroots.com', 'raj@notmindroots.com')).toBe(false);
  });

  it('admits anyone into an unlocked (legacy) workspace', () => {
    expect(emailAllowedIn(null, 'raj@gmail.com')).toBe(true);
  });
});

describe('POST /api/app/organizations', () => {
  const create = () => browser(request(app).post('/api/app/organizations')).send({ name: 'Mind Roots', timezone: 'Asia/Kolkata' });

  it('refuses creating a workspace with a personal email', async () => {
    signedInAs('raj@gmail.com');
    const res = await create();
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('PERSONAL_EMAIL');
    expect(prismaMock.organization.create).not.toHaveBeenCalled();
  });

  it('a workspace name can’t be an email address', async () => {
    signedInAs('raj@mindroots.com');
    const res = await browser(request(app).post('/api/app/organizations')).send({ name: 'raj@mindroots.com', timezone: 'Asia/Kolkata' });
    expect(res.status).toBe(400);
    expect(JSON.stringify(res.body)).toMatch(/not an email/);
    expect(prismaMock.organization.create).not.toHaveBeenCalled();
  });

  it('locks a new workspace to the creator’s company domain', async () => {
    signedInAs('raj@mindroots.com');
    prismaMock.organization.create.mockImplementation(({ data }) => ({ id: ORG_ID, name: data.name, slug: data.slug, emailDomain: data.emailDomain }));
    const res = await create();
    expect(res.status).toBe(201);
    expect(prismaMock.organization.create.mock.calls[0][0].data).toMatchObject({
      name: 'Mind Roots',
      emailDomain: 'mindroots.com',
      memberships: { create: { userId: USER_ID, role: 'OWNER' } },
    });
    expect(res.body.organization.emailDomain).toBe('mindroots.com');
    expect(String(res.headers['set-cookie'])).toContain('skedula_access_token=');
  });

  it('lets a personal email create an unlocked workspace when the dev flag is on', async () => {
    process.env.ALLOW_PERSONAL_EMAIL_WORKSPACES = 'true';
    signedInAs('raj@gmail.com');
    prismaMock.organization.create.mockImplementation(({ data }) => ({ id: ORG_ID, name: data.name, slug: data.slug, emailDomain: data.emailDomain }));
    const res = await create();
    expect(res.status).toBe(201);
    expect(prismaMock.organization.create.mock.calls[0][0].data.emailDomain).toBeNull();
  });
});

describe('POST /api/app/invitations with a locked workspace', () => {
  beforeEach(() => {
    prismaMock.organizationMembership.findUnique.mockResolvedValue(activeMembership('ADMIN'));
    prismaMock.organization.findUnique.mockResolvedValue({ emailDomain: 'mindroots.com' });
  });

  it('refuses an email invite outside the company domain', async () => {
    const res = await request(app).post('/api/app/invitations').set(sessionHeaders()).send({ email: 'raj@gmail.com' });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('DOMAIN_MISMATCH');
    expect(prismaMock.organization.findUnique.mock.calls[0][0].where).toEqual({ id: ORG_ID });
    expect(prismaMock.invitation.create).not.toHaveBeenCalled();
  });

  it('creates an email invite on the company domain', async () => {
    prismaMock.organizationMembership.findFirst.mockResolvedValue(null);
    prismaMock.invitation.create.mockImplementation(({ data }) => ({ id: 'i1', email: data.email, role: data.role, expiresAt: data.expiresAt, createdAt: new Date() }));
    const res = await request(app).post('/api/app/invitations').set(sessionHeaders()).send({ email: 'Suraj@MindRoots.com' });
    expect(res.status).toBe(201);
    expect(prismaMock.invitation.create.mock.calls[0][0].data.email).toBe('suraj@mindroots.com');
  });

  it('still allows a link invite (the domain is checked when it is accepted)', async () => {
    prismaMock.invitation.create.mockImplementation(({ data }) => ({ id: 'i1', email: data.email, role: data.role, expiresAt: data.expiresAt, createdAt: new Date() }));
    const res = await request(app).post('/api/app/invitations').set(sessionHeaders()).send({});
    expect(res.status).toBe(201);
    expect(prismaMock.invitation.create.mock.calls[0][0].data.email).toBeNull();
  });
});

describe('POST /api/app/invitations/accept with a locked workspace', () => {
  const accept = () => browser(request(app).post('/api/app/invitations/accept')).send({ token: TOKEN });

  it('refuses a forwarded link invite for an account on another domain', async () => {
    signedInAs('raj@gmail.com');
    prismaMock.invitation.findUnique.mockResolvedValue(invitation('mindroots.com'));
    const res = await accept();
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('INVITE_DOMAIN_MISMATCH');
    expect(prismaMock.organizationMembership.create).not.toHaveBeenCalled();
  });

  it('admits an account on the company domain', async () => {
    signedInAs('raj@mindroots.com');
    prismaMock.invitation.findUnique.mockResolvedValue(invitation('mindroots.com'));
    prismaMock.organizationMembership.findUnique.mockResolvedValue(null);
    const res = await accept();
    expect(res.status).toBe(200);
    expect(prismaMock.organizationMembership.create.mock.calls[0][0].data).toEqual({ organizationId: ORG_ID, userId: USER_ID, role: 'MEMBER' });
  });

  it('lets a legacy workspace without an email domain admit anyone', async () => {
    signedInAs('raj@gmail.com');
    prismaMock.invitation.findUnique.mockResolvedValue(invitation(null));
    prismaMock.organizationMembership.findUnique.mockResolvedValue(null);
    const res = await accept();
    expect(res.status).toBe(200);
    expect(res.body.organizationId).toBe(ORG_ID);
    expect(prismaMock.organizationMembership.create).toHaveBeenCalled();
  });
});

describe('developer sign-up from a joining link', () => {
  it('creates just the account (no workspace of their own) and an onboarding session', async () => {
    prismaMock.user.findUnique.mockResolvedValue(null);
    prismaMock.user.create.mockResolvedValue({ id: USER_ID });
    prismaMock.userSession.create.mockResolvedValue({});
    const res = await request(app).post('/api/app/auth/register').set('Cookie', 'XSRF-TOKEN=t').set('X-XSRF-TOKEN', 't').send({ firstName: 'Shiv', email: 'shiv@shiva-roots.com', password: 'e2e-pass-1234' });
    expect(res.status).toBe(201);
    expect(res.body.organizationId).toBeNull();
    expect(prismaMock.organization.create).not.toHaveBeenCalled();
  });
});
