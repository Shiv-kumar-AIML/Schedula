import crypto from 'crypto';
import type { EmploymentType, OrganizationRole, Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { notifyTeamChannelChanged } from './ChatService';
import { emailAllowedIn, inviteUrl } from './InvitationService';
import { notify } from './NotificationService';

// The company's record of each person (docs/15_HR_DATA_MODEL.md §3). Every function takes the
// organizationId from req.user and scopes every query by it; the composite foreign keys make a
// cross-company reference impossible even if a check here were missed.

/** Who runs people operations: add employees, send joining links, edit job fields. */
export const PEOPLE_ADMIN_ROLES: OrganizationRole[] = ['OWNER', 'ADMIN', 'HR'];
export const isPeopleAdmin = (role: OrganizationRole) => PEOPLE_ADMIN_ROLES.includes(role);

/** A joining link works this long (longer than a plain invite: offers go out weeks ahead). */
export const JOINING_LINK_TTL_DAYS = 14;

export class EmployeeError extends Error {
  constructor(
    public status: 400 | 403 | 404 | 409,
    message: string,
    public code?: string,
  ) {
    super(message);
  }
}

/** "YYYY-MM-DD" ↔ a @db.Date value (stored as midnight UTC, so no timezone shift). */
export const toDbDate = (day: string) => new Date(`${day}T00:00:00.000Z`);
export const fromDbDate = (value: Date | null) => (value ? value.toISOString().slice(0, 10) : null);

const fullName = (p: { firstName: string; lastName: string }) => [p.firstName, p.lastName].filter(Boolean).join(' ');

const EMPLOYEE_SELECT = {
  id: true,
  userId: true,
  employeeCode: true,
  firstName: true,
  lastName: true,
  workEmail: true,
  designation: true,
  employmentType: true,
  status: true,
  joiningDate: true,
  joiningDateConfirmed: true,
  probationEndsOn: true,
  createdAt: true,
  department: { select: { id: true, name: true } },
  location: { select: { id: true, name: true, timezone: true } },
  manager: { select: { id: true, firstName: true, lastName: true, userId: true } },
  membership: { select: { role: true, user: { select: { avatarUrl: true } } } },
  needsReview: true,
  joinedVia: { select: { label: true } },
} satisfies Prisma.EmployeeProfileSelect;

type EmployeeRow = Prisma.EmployeeProfileGetPayload<{ select: typeof EMPLOYEE_SELECT }>;

/** The public shape of an employee: job facts only, never personal details. */
export const toEmployee = (e: EmployeeRow) => ({
  id: e.id,
  userId: e.userId,
  employeeCode: e.employeeCode,
  name: fullName(e),
  firstName: e.firstName,
  lastName: e.lastName,
  workEmail: e.workEmail,
  designation: e.designation,
  employmentType: e.employmentType,
  status: e.status,
  joiningDate: fromDbDate(e.joiningDate),
  joiningDateConfirmed: e.joiningDateConfirmed,
  probationEndsOn: fromDbDate(e.probationEndsOn),
  department: e.department,
  location: e.location,
  manager: e.manager ? { id: e.manager.id, name: fullName(e.manager), userId: e.manager.userId } : null,
  role: e.membership?.role ?? null,
  avatarUrl: e.membership?.user.avatarUrl ?? null,
  // Self-entered through a company join link; HR hasn't confirmed the details yet.
  needsReview: e.needsReview,
  joinedViaLink: e.joinedVia ? (e.joinedVia.label ?? 'Join link') : null,
});

// ─── Joining records for everyone ────────────────────────────────────────────

/**
 * Makes sure a member has their company record. Called by every way into a workspace
 * (invite, auto-join, creating it), so People and the org chart always list everyone.
 * Re-joining after leaving re-activates the old record instead of making a second one.
 */
export const ensureEmployeeProfile = async (
  tx: Prisma.TransactionClient,
  organizationId: string,
  user: { id: string; email: string; firstName: string; lastName: string },
) => {
  const existing = await tx.employeeProfile.findUnique({
    where: { organizationId_userId: { organizationId, userId: user.id } },
    select: { id: true, status: true },
  });
  if (existing) {
    if (existing.status === 'EXITED') {
      await tx.employeeProfile.update({ where: { id: existing.id }, data: { status: 'ACTIVE', exitDate: null, exitReason: null } });
    }
    return existing.id;
  }
  const workEmail = user.email.toLowerCase();
  // HR may already have a record for this email without an account linked (e.g. they joined by
  // a plain link instead of their joining link): link it rather than duplicating the person.
  const byEmail = await tx.employeeProfile.findUnique({
    where: { organizationId_workEmail: { organizationId, workEmail } },
    select: { id: true, userId: true },
  });
  if (byEmail && !byEmail.userId) {
    await tx.employeeProfile.update({ where: { id: byEmail.id }, data: { userId: user.id, status: 'ACTIVE' } });
    return byEmail.id;
  }
  const created = await tx.employeeProfile.create({
    data: {
      organizationId,
      userId: user.id,
      firstName: user.firstName,
      lastName: user.lastName,
      workEmail,
      status: 'ACTIVE',
      // Only the day they arrived in Skedula: they (or HR) confirm the real first day (D41).
      joiningDate: toDbDate(new Date().toISOString().slice(0, 10)),
      joiningDateConfirmed: false,
    },
    select: { id: true },
  });
  return created.id;
};

// ─── Directory ──────────────────────────────────────────────────────────────

export const listEmployees = async (
  organizationId: string,
  opts: { q?: string; status?: 'INVITED' | 'ACTIVE' | 'NOTICE' | 'EXITED'; needsReview?: boolean; includeInvites: boolean },
) => {
  // Every word must match some field, so a full name ("Riya Sharma") finds the person even
  // though first and last name are separate columns.
  const words = (opts.q ?? '').trim().split(/\s+/).filter(Boolean).slice(0, 5);
  const rows = await prisma.employeeProfile.findMany({
    where: {
      organizationId,
      ...(opts.status ? { status: opts.status } : { status: { not: 'EXITED' } }),
      ...(opts.needsReview ? { needsReview: true } : {}),
      ...(words.length
        ? {
            AND: words.map((word) => ({
              OR: [
                { firstName: { contains: word, mode: 'insensitive' as const } },
                { lastName: { contains: word, mode: 'insensitive' as const } },
                { workEmail: { contains: word, mode: 'insensitive' as const } },
                { employeeCode: { contains: word, mode: 'insensitive' as const } },
                { designation: { contains: word, mode: 'insensitive' as const } },
              ],
            })),
          }
        : {}),
    },
    orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }],
    take: 1000,
    select: {
      ...EMPLOYEE_SELECT,
      // Only people admins see the joining-link state (it says nothing to anyone else).
      invitations: opts.includeInvites
        ? { where: { acceptedAt: null }, orderBy: { createdAt: 'desc' }, take: 1, select: { id: true, expiresAt: true, revokedAt: true } }
        : false,
    },
  });
  const now = Date.now();
  return rows.map((row) => {
    const invite = 'invitations' in row ? (row.invitations as { id: string; expiresAt: Date; revokedAt: Date | null }[])[0] : undefined;
    return {
      ...toEmployee(row),
      ...(row.status === 'INVITED' && opts.includeInvites
        ? {
            invite: invite
              ? {
                  id: invite.id,
                  expiresAt: invite.expiresAt,
                  state: invite.revokedAt ? 'cancelled' : invite.expiresAt.getTime() <= now ? 'expired' : 'pending',
                }
              : null,
          }
        : {}),
    };
  });
};

export const getEmployee = async (organizationId: string, id: string) => {
  const row = await prisma.employeeProfile.findFirst({ where: { id, organizationId }, select: EMPLOYEE_SELECT });
  return row ? toEmployee(row) : null;
};

/** The next free code in the company's own pattern ("EMP-0141" → "EMP-0142"), or null. */
export const suggestEmployeeCode = async (organizationId: string) => {
  const rows = await prisma.employeeProfile.findMany({
    where: { organizationId, employeeCode: { not: null } },
    select: { employeeCode: true },
  });
  let best: { prefix: string; n: number; width: number } | null = null;
  for (const { employeeCode } of rows) {
    const m = /^(.*?)(\d+)$/.exec(employeeCode ?? '');
    if (!m) continue;
    const n = Number(m[2]);
    if (!best || n > best.n) best = { prefix: m[1]!, n, width: m[2]!.length };
  }
  if (!best) return 'EMP-0001';
  return `${best.prefix}${String(best.n + 1).padStart(best.width, '0')}`;
};

// ─── Structure checks ───────────────────────────────────────────────────────

/** Refuses a manager that would make a loop (A reports to B who reports to A). */
export const assertNoManagerLoop = async (db: Prisma.TransactionClient | typeof prisma, organizationId: string, employeeId: string | null, managerId: string) => {
  let current: string | null = managerId;
  for (let depth = 0; current && depth < 64; depth += 1) {
    if (current === employeeId) throw new EmployeeError(400, 'That would make a reporting loop: they already manage this manager.', 'MANAGER_LOOP');
    const next: { managerId: string | null } | null = await db.employeeProfile.findFirst({ where: { id: current, organizationId }, select: { managerId: true } });
    current = next?.managerId ?? null;
  }
};

/** Department, manager, location and teams must belong to this company (else 400, not 500). */
export const assertRefsInCompany = async (
  db: Prisma.TransactionClient,
  organizationId: string,
  refs: { departmentId?: string | null; managerId?: string | null; locationId?: string | null; teamIds?: string[] },
) => {
  const checks: Promise<void>[] = [];
  const need = async (found: Promise<unknown>, message: string) => {
    if (!(await found)) throw new EmployeeError(400, message);
  };
  if (refs.departmentId) checks.push(need(db.department.findFirst({ where: { id: refs.departmentId, organizationId }, select: { id: true } }), 'That department doesn’t exist.'));
  if (refs.locationId) checks.push(need(db.workLocation.findFirst({ where: { id: refs.locationId, organizationId }, select: { id: true } }), 'That office doesn’t exist.'));
  if (refs.managerId) {
    checks.push(
      need(db.employeeProfile.findFirst({ where: { id: refs.managerId, organizationId, status: { in: ['ACTIVE', 'NOTICE'] } }, select: { id: true } }), 'Pick a manager who works here.'),
    );
  }
  if (refs.teamIds?.length) {
    checks.push(
      db.team.count({ where: { organizationId, id: { in: refs.teamIds } } }).then((n) => {
        if (n !== refs.teamIds!.length) throw new EmployeeError(400, 'One of those teams doesn’t exist.');
      }),
    );
  }
  await Promise.all(checks);
};

// ─── HR adds an employee (joining link) ─────────────────────────────────────

export interface NewEmployeeInput {
  firstName: string;
  lastName: string;
  workEmail: string;
  employeeCode?: string | null;
  designation?: string | null;
  departmentId?: string | null;
  managerId?: string | null;
  locationId?: string | null;
  employmentType: EmploymentType;
  joiningDate: string;
  probationEndsOn?: string | null;
  teamIds: string[];
  role: OrganizationRole;
}

const hashToken = (raw: string) => crypto.createHash('sha256').update(raw).digest('hex');

/** A fresh single-use joining link for an employee record, into the given teams. */
const issueJoiningLink = async (
  tx: Prisma.TransactionClient,
  input: { organizationId: string; employeeId: string; email: string; role: OrganizationRole; invitedById: string; teamIds: string[] },
) => {
  const raw = crypto.randomBytes(32).toString('base64url');
  const invitation = await tx.invitation.create({
    data: {
      organizationId: input.organizationId,
      employeeId: input.employeeId,
      email: input.email,
      role: input.role,
      invitedById: input.invitedById,
      tokenHash: hashToken(raw),
      expiresAt: new Date(Date.now() + JOINING_LINK_TTL_DAYS * 24 * 60 * 60 * 1000),
    },
    select: { id: true, expiresAt: true },
  });
  if (input.teamIds.length) {
    await tx.invitationTeam.createMany({
      data: input.teamIds.map((teamId) => ({ organizationId: input.organizationId, invitationId: invitation.id, teamId })),
    });
  }
  // The raw token exists only in this response — it can't be shown again later.
  return { invitation, url: inviteUrl(raw) };
};

/**
 * Every rule for a new employee, without writing anything: role, dates, company domain, unique
 * email and employee ID, and department/manager/office/teams in this company. Used on create
 * (inside its transaction) and by Pimon's proposal, so a bad proposal is refused up front.
 */
export const checkNewEmployee = async (
  db: Prisma.TransactionClient | typeof prisma,
  actor: { organizationId: string; role: OrganizationRole },
  input: NewEmployeeInput,
) => {
  const { organizationId } = actor;
  if (!isPeopleAdmin(actor.role)) throw new EmployeeError(403, 'Only HR, admins and the owner can add employees.', 'FORBIDDEN');
  if (input.role === 'OWNER') throw new EmployeeError(400, 'A new employee can’t join as owner.');
  if (input.role === 'ADMIN' && actor.role !== 'OWNER') throw new EmployeeError(403, 'Only the workspace owner can add admins.', 'FORBIDDEN');
  if (input.probationEndsOn && input.probationEndsOn < input.joiningDate) throw new EmployeeError(400, 'Probation can’t end before the joining date.');
  const workEmail = input.workEmail.toLowerCase();
  const org = await db.organization.findUnique({ where: { id: organizationId }, select: { emailDomain: true } });
  if (org?.emailDomain && !emailAllowedIn(org.emailDomain, workEmail)) {
    throw new EmployeeError(400, `Use their @${org.emailDomain} work email.`, 'DOMAIN_MISMATCH');
  }
  await assertRefsInCompany(db as Prisma.TransactionClient, organizationId, input);
  const sameEmail = await db.employeeProfile.findUnique({ where: { organizationId_workEmail: { organizationId, workEmail } }, select: { status: true } });
  if (sameEmail) {
    throw new EmployeeError(409, sameEmail.status === 'INVITED' ? 'They already have a joining link. Resend it from People.' : 'Someone with that email already works here.', 'EMAIL_TAKEN');
  }
  if (input.employeeCode) {
    const sameCode = await db.employeeProfile.findFirst({ where: { organizationId, employeeCode: { equals: input.employeeCode, mode: 'insensitive' } }, select: { id: true } });
    if (sameCode) throw new EmployeeError(409, `${input.employeeCode} is already someone’s employee ID.`, 'CODE_TAKEN');
  }
  return workEmail;
};

export const createEmployeeWithJoiningLink = async (
  actor: { id: string; organizationId: string; role: OrganizationRole },
  input: NewEmployeeInput,
) => {
  const { organizationId } = actor;
  return prisma.$transaction(async (tx) => {
    const workEmail = await checkNewEmployee(tx, actor, input);
    const employee = await tx.employeeProfile.create({
      data: {
        organizationId,
        firstName: input.firstName,
        lastName: input.lastName,
        workEmail,
        employeeCode: input.employeeCode || null,
        designation: input.designation || null,
        departmentId: input.departmentId || null,
        managerId: input.managerId || null,
        locationId: input.locationId || null,
        employmentType: input.employmentType,
        status: 'INVITED',
        joiningDate: toDbDate(input.joiningDate),
        probationEndsOn: input.probationEndsOn ? toDbDate(input.probationEndsOn) : null,
      },
      select: EMPLOYEE_SELECT,
    });
    const link = await issueJoiningLink(tx, {
      organizationId,
      employeeId: employee.id,
      email: workEmail,
      role: input.role,
      invitedById: actor.id,
      teamIds: input.teamIds,
    });
    return { employee: toEmployee(employee), invitation: link.invitation, url: link.url };
  });
};

/** A new link for someone who hasn't joined: the old link stops working, the teams carry over. */
export const resendJoiningLink = async (actor: { id: string; organizationId: string }, employeeId: string) =>
  prisma.$transaction(async (tx) => {
    const employee = await tx.employeeProfile.findFirst({ where: { id: employeeId, organizationId: actor.organizationId }, select: { id: true, status: true, workEmail: true } });
    if (!employee) throw new EmployeeError(404, 'Employee not found');
    if (employee.status !== 'INVITED') throw new EmployeeError(409, 'They have already joined.', 'ALREADY_JOINED');
    const last = await tx.invitation.findFirst({
      where: { organizationId: actor.organizationId, employeeId, acceptedAt: null },
      orderBy: { createdAt: 'desc' },
      select: { role: true, teams: { select: { teamId: true } } },
    });
    await tx.invitation.updateMany({ where: { organizationId: actor.organizationId, employeeId, acceptedAt: null, revokedAt: null }, data: { revokedAt: new Date() } });
    return issueJoiningLink(tx, {
      organizationId: actor.organizationId,
      employeeId,
      email: employee.workEmail,
      role: last?.role ?? 'MEMBER',
      invitedById: actor.id,
      teamIds: last?.teams.map((t) => t.teamId) ?? [],
    });
  });

/** Voids every open joining link for the employee. The record stays for HR. */
export const cancelJoiningLink = async (organizationId: string, employeeId: string) => {
  const employee = await prisma.employeeProfile.findFirst({ where: { id: employeeId, organizationId }, select: { status: true } });
  if (!employee) throw new EmployeeError(404, 'Employee not found');
  const { count } = await prisma.invitation.updateMany({ where: { organizationId, employeeId, acceptedAt: null, revokedAt: null }, data: { revokedAt: new Date() } });
  if (count === 0) throw new EmployeeError(409, 'There is no open joining link to cancel.', 'NO_OPEN_LINK');
};

// ─── Editing job facts ──────────────────────────────────────────────────────

export interface EmployeeJobUpdate {
  firstName?: string;
  lastName?: string;
  employeeCode?: string | null;
  designation?: string | null;
  departmentId?: string | null;
  managerId?: string | null;
  locationId?: string | null;
  employmentType?: EmploymentType;
  joiningDate?: string;
  probationEndsOn?: string | null;
}

export const updateEmployeeJob = async (organizationId: string, id: string, input: EmployeeJobUpdate) =>
  prisma.$transaction(async (tx) => {
    const current = await tx.employeeProfile.findFirst({ where: { id, organizationId }, select: { id: true, joiningDate: true } });
    if (!current) throw new EmployeeError(404, 'Employee not found');
    await assertRefsInCompany(tx, organizationId, input);
    if (input.managerId) await assertNoManagerLoop(tx, organizationId, id, input.managerId);
    if (input.employeeCode) {
      const sameCode = await tx.employeeProfile.findFirst({
        where: { organizationId, id: { not: id }, employeeCode: { equals: input.employeeCode, mode: 'insensitive' } },
        select: { id: true },
      });
      if (sameCode) throw new EmployeeError(409, `${input.employeeCode} is already someone’s employee ID.`, 'CODE_TAKEN');
    }
    const joining = input.joiningDate ?? fromDbDate(current.joiningDate)!;
    if (input.probationEndsOn && input.probationEndsOn < joining) throw new EmployeeError(400, 'Probation can’t end before the joining date.');
    const { joiningDate, probationEndsOn, ...rest } = input;
    const row = await tx.employeeProfile.update({
      where: { id },
      data: {
        ...rest,
        ...(joiningDate ? { joiningDate: toDbDate(joiningDate), joiningDateConfirmed: true } : {}),
        ...(probationEndsOn !== undefined ? { probationEndsOn: probationEndsOn ? toDbDate(probationEndsOn) : null } : {}),
      },
      select: EMPLOYEE_SELECT,
    });
    return toEmployee(row);
  });

// ─── Personal details (the employee's own) ──────────────────────────────────

export const PERSONAL_SELECT = {
  phone: true,
  personalEmail: true,
  dateOfBirth: true,
  pronouns: true,
  bio: true,
  skills: true,
  currentAddress: true,
  emergencyContactName: true,
  emergencyContactPhone: true,
  emergencyContactRelation: true,
} satisfies Prisma.EmployeePersonalSelect;

export const toPersonal = (p: Prisma.EmployeePersonalGetPayload<{ select: typeof PERSONAL_SELECT }> | null) =>
  p ? { ...p, dateOfBirth: fromDbDate(p.dateOfBirth) } : null;

export type PersonalInput = Partial<Omit<Prisma.EmployeePersonalUncheckedCreateInput, 'employeeId' | 'organizationId' | 'createdAt' | 'updatedAt' | 'dateOfBirth'>> & {
  dateOfBirth?: string | null;
};

export const savePersonal = async (organizationId: string, employeeId: string, input: PersonalInput) => {
  const { dateOfBirth, ...rest } = input;
  const data = { ...rest, ...(dateOfBirth !== undefined ? { dateOfBirth: dateOfBirth ? toDbDate(dateOfBirth) : null } : {}) };
  const row = await prisma.employeePersonal.upsert({
    where: { employeeId },
    create: { employeeId, organizationId, ...data },
    update: data,
    select: PERSONAL_SELECT,
  });
  return toPersonal(row);
};

// ─── Joining: link the account, put them in their teams, tell people ────────

/**
 * Accepting a joining link (inside the invite-accept transaction): ties the account to the
 * employee record HR made, activates it and adds the teams HR picked. A team deleted since then
 * is simply skipped (its InvitationTeam row was cascaded) — joining never fails over a team.
 */
export const linkJoiningEmployee = async (
  tx: Prisma.TransactionClient,
  invitation: { id: string; organizationId: string; employeeId: string },
  userId: string,
) => {
  const employee = await tx.employeeProfile.findFirst({
    where: { id: invitation.employeeId, organizationId: invitation.organizationId },
    select: { id: true, userId: true },
  });
  if (!employee) return;
  if (employee.userId && employee.userId !== userId) throw new EmployeeError(409, 'This joining link was already used by another account.', 'LINK_USED');
  // No second record can exist for this account: the work email is unique per company and the
  // link only accepts that email, which is also the email ensureEmployeeProfile records.
  await tx.employeeProfile.update({ where: { id: employee.id }, data: { userId, status: 'ACTIVE' } });
  const teams = await tx.invitationTeam.findMany({ where: { organizationId: invitation.organizationId, invitationId: invitation.id }, select: { teamId: true, role: true } });
  for (const team of teams) {
    await tx.teamMembership.upsert({
      where: { teamId_userId: { teamId: team.teamId, userId } },
      create: { teamId: team.teamId, userId, role: team.role },
      update: {},
    });
  }
};

/**
 * After someone joins: a note for whoever sent the link, their manager and the leads of the
 * teams they joined (the bell + a socket push), and a refresh for team channel lists.
 * Best-effort — joining has already committed.
 */
export const announceJoin = async (organizationId: string, userId: string) => {
  try {
    const employee = await prisma.employeeProfile.findUnique({
      where: { organizationId_userId: { organizationId, userId } },
      select: {
        id: true,
        firstName: true,
        lastName: true,
        designation: true,
        employeeCode: true,
        manager: { select: { userId: true } },
        invitations: { where: { acceptedById: userId }, orderBy: { acceptedAt: 'desc' }, take: 1, select: { invitedById: true } },
        needsReview: true,
        joinedVia: { select: { invitedById: true, label: true } },
      },
    });
    if (!employee) return;
    const teams = await prisma.teamMembership.findMany({
      where: { userId, team: { organizationId } },
      select: { teamId: true, team: { select: { name: true, members: { where: { role: 'LEAD' }, select: { userId: true } } } } },
    });
    const name = fullName(employee);
    const what = [employee.designation, teams.map((t) => t.team.name).join(', ')].filter(Boolean).join(' · ');
    const recipients = new Map<string, string>();
    const hr = employee.invitations[0]?.invitedById;
    if (hr) recipients.set(hr, `${name} joined${employee.employeeCode ? ` (${employee.employeeCode})` : ''}`);
    // Joined through a company join link: whoever made the link reviews the self-entered details.
    if (employee.joinedVia && employee.needsReview) {
      recipients.set(employee.joinedVia.invitedById, `${name} joined via “${employee.joinedVia.label ?? 'join link'}” — review their details`);
    }
    if (employee.manager?.userId) recipients.set(employee.manager.userId, `${name} joined — they report to you`);
    for (const t of teams) for (const lead of t.team.members) if (!recipients.has(lead.userId)) recipients.set(lead.userId, `${name} joined ${t.team.name}`);
    recipients.delete(userId);
    await Promise.all(
      [...recipients].map(([recipient, title]) =>
        notify({ organizationId, userId: recipient, kind: 'employee.joined', title, body: what || null, entityType: 'EmployeeProfile', entityId: employee.id }),
      ),
    );
    // Team members' channel lists pick up the new member.
    await Promise.all(teams.map((t) => notifyTeamChannelChanged(organizationId, t.teamId)));
  } catch (error) {
    console.error('announceJoin failed (non-fatal):', error);
  }
};


// ─── Company join links (D37) ───────────────────────────────────────────────

export interface JoinLinkInput {
  label?: string;
  expiresInDays: number;
  maxUses?: number | null;
}

/** The longest a company join link may work (D37). */
export const JOIN_LINK_MAX_DAYS = 3;

/**
 * One link HR posts in the company group: anyone on the company domain who opens it joins, then
 * fills in their own job details, which wait for HR's review. Returns the URL once.
 */
export const createJoinLink = async (actor: { id: string; organizationId: string }, input: JoinLinkInput) => {
  const raw = crypto.randomBytes(32).toString('base64url');
  const invitation = await prisma.invitation.create({
    data: {
      organizationId: actor.organizationId,
      invitedById: actor.id,
      email: null,
      // Everyone joins as a member; HR gives anyone a bigger role later in People → Access.
      role: 'MEMBER',
      tokenHash: hashToken(raw),
      expiresAt: new Date(Date.now() + Math.min(input.expiresInDays, JOIN_LINK_MAX_DAYS) * 24 * 60 * 60 * 1000),
      label: input.label?.trim() || `Join link · ${new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}`,
      maxUses: input.maxUses ?? null,
      collectProfile: true,
    },
    select: { id: true, label: true, role: true, expiresAt: true, maxUses: true, useCount: true, createdAt: true },
  });
  return { link: invitation, url: inviteUrl(raw) };
};

/** Open company join links (not revoked, not expired), with how many joined and how many wait for review. */
export const listJoinLinks = async (organizationId: string) => {
  const rows = await prisma.invitation.findMany({
    where: { organizationId, email: null, employeeId: null, collectProfile: true, revokedAt: null, expiresAt: { gt: new Date() } },
    orderBy: { createdAt: 'desc' },
    select: {
      id: true,
      label: true,
      role: true,
      expiresAt: true,
      maxUses: true,
      useCount: true,
      createdAt: true,
      invitedById: true,
      joiners: { select: { needsReview: true } },
    },
  });
  const creators = await prisma.user.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.invitedById))] } }, select: { id: true, firstName: true, lastName: true } });
  const names = new Map(creators.map((u) => [u.id, fullName(u)]));
  return rows.map(({ joiners, invitedById, ...r }) => ({
    ...r,
    createdBy: names.get(invitedById) ?? null,
    joined: joiners.length,
    waitingForReview: joiners.filter((j) => j.needsReview).length,
  }));
};

export const revokeJoinLink = async (organizationId: string, id: string) => {
  const { count } = await prisma.invitation.updateMany({ where: { id, organizationId, email: null, employeeId: null, revokedAt: null }, data: { revokedAt: new Date() } });
  if (count === 0) throw new EmployeeError(404, 'Join link not found');
};

export interface OwnJobInput {
  employeeCode?: string | null;
  designation?: string | null;
  departmentId?: string | null;
  managerId?: string | null;
  locationId?: string | null;
  employmentType?: EmploymentType;
  joiningDate?: string;
  teamIds?: string[];
}

/**
 * Someone who joined through a company join link fills in their own job details — only while HR
 * hasn't reviewed them yet. Picking teams adds them to those teams. Once HR confirms, only HR
 * changes job details.
 */
export const saveOwnJob = async (organizationId: string, userId: string, input: OwnJobInput) =>
  prisma.$transaction(async (tx) => {
    const me = await tx.employeeProfile.findUnique({
      where: { organizationId_userId: { organizationId, userId } },
      select: { id: true, needsReview: true, joinedViaInvitationId: true },
    });
    if (!me) throw new EmployeeError(404, 'You have no employee record in this workspace yet.');
    if (!me.needsReview || !me.joinedViaInvitationId) throw new EmployeeError(403, 'Your job details are set by HR. Use “Tell HR” if something is wrong.', 'HR_OWNS_JOB');
    await assertRefsInCompany(tx, organizationId, input);
    if (input.managerId) {
      if (input.managerId === me.id) throw new EmployeeError(400, 'You can’t be your own manager.');
      await assertNoManagerLoop(tx, organizationId, me.id, input.managerId);
    }
    if (input.employeeCode) {
      const sameCode = await tx.employeeProfile.findFirst({ where: { organizationId, id: { not: me.id }, employeeCode: { equals: input.employeeCode, mode: 'insensitive' } }, select: { id: true } });
      if (sameCode) throw new EmployeeError(409, `${input.employeeCode} is already someone’s employee ID. Check it with HR.`, 'CODE_TAKEN');
    }
    const { teamIds, joiningDate, ...rest } = input;
    const row = await tx.employeeProfile.update({
      where: { id: me.id },
      data: { ...rest, ...(joiningDate ? { joiningDate: toDbDate(joiningDate), joiningDateConfirmed: true } : {}) },
      select: EMPLOYEE_SELECT,
    });
    for (const teamId of teamIds ?? []) {
      await tx.teamMembership.upsert({ where: { teamId_userId: { teamId, userId } }, create: { teamId, userId, role: 'MEMBER' }, update: {} });
    }
    return toEmployee(row);
  });

/** HR confirms self-entered details (after correcting them, if needed). */
export const markReviewed = async (organizationId: string, id: string) => {
  const { count } = await prisma.employeeProfile.updateMany({ where: { id, organizationId, needsReview: true }, data: { needsReview: false } });
  if (count === 0) {
    const exists = await prisma.employeeProfile.findFirst({ where: { id, organizationId }, select: { id: true } });
    throw exists ? new EmployeeError(409, 'Already reviewed.', 'ALREADY_REVIEWED') : new EmployeeError(404, 'Employee not found');
  }
};

/**
 * Someone whose record was made automatically (the owner, a plain invite, auto-join, a join link)
 * tells Skedula their real first day — once. It drives leave proration and work anniversaries.
 * A regular member's answer waits for HR's review like other self-entered details (D37); people
 * admins confirm their own. After that only HR changes it.
 */
export const confirmOwnJoiningDate = async (organizationId: string, userId: string, role: OrganizationRole, joiningDate: string, today: string) => {
  if (joiningDate > today) throw new EmployeeError(400, 'Your joining date can’t be in the future.');
  const me = await prisma.employeeProfile.findUnique({ where: { organizationId_userId: { organizationId, userId } }, select: { id: true, joiningDateConfirmed: true } });
  if (!me) throw new EmployeeError(404, 'You have no employee record in this workspace yet.');
  if (me.joiningDateConfirmed) throw new EmployeeError(403, 'Your joining date is set by HR. Use “Tell HR” if it’s wrong.', 'HR_OWNS_JOB');
  const { count } = await prisma.employeeProfile.updateMany({
    where: { id: me.id, organizationId, joiningDateConfirmed: false },
    data: {
      joiningDate: toDbDate(joiningDate),
      joiningDateConfirmed: true,
      ...(isPeopleAdmin(role) ? {} : { needsReview: true }),
    },
  });
  if (!count) throw new EmployeeError(403, 'Your joining date is set by HR. Use “Tell HR” if it’s wrong.', 'HR_OWNS_JOB');
  const row = await prisma.employeeProfile.findUniqueOrThrow({ where: { id: me.id }, select: EMPLOYEE_SELECT });
  return toEmployee(row);
};
