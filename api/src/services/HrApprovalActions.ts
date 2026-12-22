import type { OrganizationRole, Prisma } from '@prisma/client';
import type { Request } from 'express';
import { z } from 'zod';
import { prisma } from '../lib/prisma';
import type { ActionDef, ActionResult, AnyActionDef, Described } from './approvalTypes';
import { ActionError } from './approvalTypes';
import { recordAuditEvent } from './AuditEventService';
import { notifyTeamChannelChanged } from './ChatService';
import {
  EmployeeError,
  assertNoManagerLoop,
  assertRefsInCompany,
  checkNewEmployee,
  createEmployeeWithJoiningLink,
  createJoinLink,
  isPeopleAdmin,
  resendJoiningLink,
  updateEmployeeJob,
} from './EmployeeService';
import { createEmployeeSchema, departmentSchema, locationSchema, settingsSchema, updateEmployeeSchema } from './hrSchemas';
import { TEAM_CREATOR_ROLES, canManageTeam } from './TeamService';

// Pimon's HR actions (docs/06 "Built: company"). Each goes through the approval flow: Pimon
// proposes, the API checks it with the SAME schema and rules as the manual route and with the
// person's OWN role (here, and again on confirm), the card's words are written by this code, and
// it runs only when the person confirms in the app. A joining link made on confirm is returned
// once in that confirm response (`reveal`) and never stored, so Pimon can't read it.

type Fail = { ok: false; message: string };
const fail = (message: string): Fail => ({ ok: false, message });
const firstIssue = (error: z.ZodError) => error.issues[0]?.message ?? 'That request isn’t valid.';
const fullName = (p: { firstName: string; lastName: string }) => [p.firstName, p.lastName].filter(Boolean).join(' ');
const dayText = (day: string) => new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${day}T12:00:00Z`));
const ROLE_WORD: Record<OrganizationRole, string> = { OWNER: 'Owner', ADMIN: 'Admin', HR: 'HR', MANAGER: 'Manager', MEMBER: 'Member' };
const EMPLOYMENT_WORD = { FULL_TIME: 'Full-time', PART_TIME: 'Part-time', CONTRACT: 'Contract', INTERN: 'Intern', CONSULTANT: 'Consultant' } as const;
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** The requester's current role in the workspace (null = not an active member). */
const roleOf = async (organizationId: string, userId: string) =>
  (await prisma.organizationMembership.findFirst({ where: { organizationId, userId, isActive: true }, select: { role: true } }))?.role ?? null;

const asMessage = (error: unknown) => {
  if (error instanceof EmployeeError) return error.message;
  throw error;
};

/** EmployeeError → a FAILED approval with its own words (not "something went wrong"). */
const run = async <T>(work: () => Promise<T>) => {
  try {
    return await work();
  } catch (error) {
    if (error instanceof EmployeeError) throw new ActionError(error.message);
    throw error;
  }
};

const employeeName = async (organizationId: string, id: string | null | undefined) => {
  if (!id) return null;
  const row = await prisma.employeeProfile.findFirst({ where: { id, organizationId }, select: { firstName: true, lastName: true } });
  return row ? fullName(row) : null;
};
const departmentName = async (organizationId: string, id: string | null | undefined) =>
  id ? ((await prisma.department.findFirst({ where: { id, organizationId }, select: { name: true } }))?.name ?? null) : null;
const locationName = async (organizationId: string, id: string | null | undefined) =>
  id ? ((await prisma.workLocation.findFirst({ where: { id, organizationId }, select: { name: true } }))?.name ?? null) : null;
const teamNames = async (organizationId: string, ids: string[]) =>
  ids.length ? (await prisma.team.findMany({ where: { organizationId, id: { in: ids } }, select: { name: true }, orderBy: { name: 'asc' } })).map((t) => t.name) : [];

// ─── employee.create ────────────────────────────────────────────────────────

type NewEmployee = z.infer<typeof createEmployeeSchema>;
interface CreateOk {
  ok: true;
  input: NewEmployee;
  names: { department: string | null; manager: string | null; location: string | null; teams: string[] };
}

const employeeCreate: ActionDef<CreateOk> = {
  validate: async (organizationId, userId, payload) => {
    const parsed = createEmployeeSchema.safeParse(payload);
    if (!parsed.success) return fail(firstIssue(parsed.error));
    const role = await roleOf(organizationId, userId);
    if (!role) return fail('You are no longer in this workspace.');
    try {
      await checkNewEmployee(prisma, { organizationId, role }, parsed.data);
    } catch (error) {
      return fail(asMessage(error));
    }
    const input = parsed.data;
    const [department, manager, location, teams] = await Promise.all([
      departmentName(organizationId, input.departmentId),
      employeeName(organizationId, input.managerId),
      locationName(organizationId, input.locationId),
      teamNames(organizationId, input.teamIds),
    ]);
    return { ok: true, input, names: { department, manager, location, teams } };
  },
  describe: ({ input, names }): Described => {
    const name = [input.firstName, input.lastName].filter(Boolean).join(' ');
    return {
      summary: `Add ${name}${input.designation ? ` as ${input.designation}` : ''} and make their joining link`,
      details: [
        `Joins ${dayText(input.joiningDate)}${input.probationEndsOn ? ` · probation until ${dayText(input.probationEndsOn)}` : ''}`,
        `Work email: ${input.workEmail}${input.employeeCode ? ` · Employee ID ${input.employeeCode}` : ''}`,
        [names.department && `Department: ${names.department}`, `Reports to: ${names.manager ?? 'nobody (top of the chart)'}`].filter(Boolean).join(' · '),
        `${EMPLOYMENT_WORD[input.employmentType]}${names.location ? ` · ${names.location}` : ''} · Workspace role: ${ROLE_WORD[input.role]}`,
        names.teams.length ? `Teams: ${names.teams.join(', ')}` : 'No teams yet',
        'A single-use link for that email, valid 14 days. You’ll see it once, right after you confirm.',
      ],
    };
  },
  execute: async (req: Request, { input }): Promise<ActionResult> => {
    const result = await run(() => createEmployeeWithJoiningLink(req.user!, input));
    await recordAuditEvent(req, { action: 'employee.created', entityType: 'EmployeeProfile', entityId: result.employee.id, metadata: { email: result.employee.workEmail, via: 'pimon_approval' } });
    return {
      entityId: result.employee.id,
      text: `${result.employee.name} is added. Send them the joining link below — it’s shown only now.`,
      reveal: { label: `Joining link for ${result.employee.workEmail}`, url: result.url },
    };
  },
};

// ─── employee.update ────────────────────────────────────────────────────────

const updatePayload = z.object({ employeeId: z.string().uuid() }).and(updateEmployeeSchema);
type UpdateInput = z.infer<typeof updatePayload>;
interface UpdateOk {
  ok: true;
  input: UpdateInput;
  names: { employee: string; department?: string | null; manager?: string | null; location?: string | null };
}

const employeeUpdate: ActionDef<UpdateOk> = {
  validate: async (organizationId, userId, payload) => {
    const parsed = updatePayload.safeParse(payload);
    if (!parsed.success) return fail(firstIssue(parsed.error));
    const role = await roleOf(organizationId, userId);
    if (!role || !isPeopleAdmin(role)) return fail('Only HR, admins and the owner can change job details.');
    const input = parsed.data;
    const employee = await employeeName(organizationId, input.employeeId);
    if (!employee) return fail('That person isn’t in this company.');
    try {
      await assertRefsInCompany(prisma as unknown as Prisma.TransactionClient, organizationId, input);
      if (input.managerId) await assertNoManagerLoop(prisma, organizationId, input.employeeId, input.managerId);
    } catch (error) {
      return fail(asMessage(error));
    }
    return {
      ok: true,
      input,
      names: {
        employee,
        ...(input.departmentId !== undefined ? { department: await departmentName(organizationId, input.departmentId) } : {}),
        ...(input.managerId !== undefined ? { manager: await employeeName(organizationId, input.managerId) } : {}),
        ...(input.locationId !== undefined ? { location: await locationName(organizationId, input.locationId) } : {}),
      },
    };
  },
  describe: ({ input, names }) => {
    const lines: string[] = [];
    if (input.firstName !== undefined || input.lastName !== undefined) lines.push(`Name → ${[input.firstName, input.lastName].filter(Boolean).join(' ')}`);
    if (input.designation !== undefined) lines.push(`Designation → ${input.designation ?? 'none'}`);
    if (input.departmentId !== undefined) lines.push(`Department → ${names.department ?? 'none'}`);
    if (input.managerId !== undefined) lines.push(`Reports to → ${names.manager ?? 'nobody'}`);
    if (input.locationId !== undefined) lines.push(`Office → ${names.location ?? 'not set'}`);
    if (input.employmentType !== undefined) lines.push(`Employment → ${EMPLOYMENT_WORD[input.employmentType]}`);
    if (input.employeeCode !== undefined) lines.push(`Employee ID → ${input.employeeCode ?? 'none'}`);
    if (input.joiningDate !== undefined) lines.push(`Joining date → ${dayText(input.joiningDate)}`);
    if (input.probationEndsOn !== undefined) lines.push(`Probation until → ${input.probationEndsOn ? dayText(input.probationEndsOn) : 'none'}`);
    return { summary: `Update ${names.employee}’s job details`, details: lines };
  },
  execute: async (req, { input, names }) => {
    const { employeeId, ...changes } = input;
    const employee = await run(() => updateEmployeeJob(req.user!.organizationId, employeeId, changes));
    await recordAuditEvent(req, { action: 'employee.updated', entityType: 'EmployeeProfile', entityId: employee.id, metadata: { fields: Object.keys(changes), via: 'pimon_approval' } });
    return { entityId: employee.id, text: `${names.employee}’s job details are updated.` };
  },
};

// ─── employee.resend_link ───────────────────────────────────────────────────

const resendPayload = z.object({ employeeId: z.string().uuid() }).strict();
interface ResendOk {
  ok: true;
  input: z.infer<typeof resendPayload>;
  names: { employee: string; email: string };
}

const employeeResendLink: ActionDef<ResendOk> = {
  validate: async (organizationId, userId, payload) => {
    const parsed = resendPayload.safeParse(payload);
    if (!parsed.success) return fail(firstIssue(parsed.error));
    const role = await roleOf(organizationId, userId);
    if (!role || !isPeopleAdmin(role)) return fail('Only HR, admins and the owner can send joining links.');
    const e = await prisma.employeeProfile.findFirst({ where: { id: parsed.data.employeeId, organizationId }, select: { firstName: true, lastName: true, workEmail: true, status: true } });
    if (!e) return fail('That person isn’t in this company.');
    if (e.status !== 'INVITED') return fail(`${fullName(e)} has already joined.`);
    return { ok: true, input: parsed.data, names: { employee: fullName(e), email: e.workEmail } };
  },
  describe: ({ names }) => ({
    summary: `Make a new joining link for ${names.employee}`,
    details: [`For ${names.email}, valid 14 days`, 'Their old link stops working. You’ll see the new one once, right after you confirm.'],
  }),
  execute: async (req, { input, names }) => {
    const link = await run(() => resendJoiningLink(req.user!, input.employeeId));
    await recordAuditEvent(req, { action: 'employee.link_resent', entityType: 'EmployeeProfile', entityId: input.employeeId, metadata: { via: 'pimon_approval' } });
    return { entityId: input.employeeId, text: `New joining link for ${names.employee} — shown only now.`, reveal: { label: `Joining link for ${names.email}`, url: link.url } };
  },
};

// ─── department.create / location.create / company.settings ─────────────────

interface DepartmentOk {
  ok: true;
  input: z.infer<typeof departmentSchema>;
  names: { parent: string | null; head: string | null };
}

const departmentCreate: ActionDef<DepartmentOk> = {
  validate: async (organizationId, userId, payload) => {
    const parsed = departmentSchema.safeParse(payload);
    if (!parsed.success) return fail(firstIssue(parsed.error));
    const role = await roleOf(organizationId, userId);
    if (!role || !isPeopleAdmin(role)) return fail('Only HR, admins and the owner can change departments.');
    const input = parsed.data;
    const taken = await prisma.department.findFirst({ where: { organizationId, name: { equals: input.name, mode: 'insensitive' } }, select: { id: true } });
    if (taken) return fail(`There’s already a department called ${input.name}.`);
    const parent = await departmentName(organizationId, input.parentId);
    if (input.parentId && !parent) return fail('That parent department doesn’t exist.');
    const head = await employeeName(organizationId, input.headId);
    if (input.headId && !head) return fail('Pick a head who works here.');
    return { ok: true, input, names: { parent, head } };
  },
  describe: ({ input, names }) => ({
    summary: `Add the department “${input.name}”`,
    details: [names.parent ? `Inside ${names.parent}` : 'At the top level', names.head ? `Head: ${names.head}` : 'No head yet'],
  }),
  execute: async (req, { input }) => {
    const row = await prisma.department.create({ data: { organizationId: req.user!.organizationId, ...input }, select: { id: true, name: true } });
    await recordAuditEvent(req, { action: 'department.created', entityType: 'Department', entityId: row.id, metadata: { name: row.name, via: 'pimon_approval' } });
    return { entityId: row.id, text: `Department “${row.name}” added.` };
  },
};

interface LocationOk {
  ok: true;
  input: z.infer<typeof locationSchema> & { timezone: string };
}

const locationCreate: ActionDef<LocationOk> = {
  validate: async (organizationId, userId, payload) => {
    const parsed = locationSchema.safeParse(payload);
    if (!parsed.success) return fail(firstIssue(parsed.error));
    const role = await roleOf(organizationId, userId);
    if (!role || !isPeopleAdmin(role)) return fail('Only HR, admins and the owner can change offices.');
    const taken = await prisma.workLocation.findFirst({ where: { organizationId, name: { equals: parsed.data.name, mode: 'insensitive' } }, select: { id: true } });
    if (taken) return fail(`There’s already an office called ${parsed.data.name}.`);
    const timezone = parsed.data.timezone ?? (await prisma.organization.findUnique({ where: { id: organizationId }, select: { timezone: true } }))?.timezone ?? 'UTC';
    return { ok: true, input: { ...parsed.data, timezone } };
  },
  describe: ({ input }) => ({
    summary: `Add the office “${input.name}”`,
    details: [[input.city, input.timezone.replace(/_/g, ' ')].filter(Boolean).join(' · ')],
  }),
  execute: async (req, { input }) => {
    const row = await prisma.workLocation.create({ data: { organizationId: req.user!.organizationId, ...input }, select: { id: true, name: true } });
    await recordAuditEvent(req, { action: 'location.created', entityType: 'WorkLocation', entityId: row.id, metadata: { name: row.name, via: 'pimon_approval' } });
    return { entityId: row.id, text: `Office “${row.name}” added.` };
  },
};

interface SettingsOk {
  ok: true;
  input: z.infer<typeof settingsSchema>;
}

const companySettings: ActionDef<SettingsOk> = {
  validate: async (organizationId, userId, payload) => {
    const parsed = settingsSchema.safeParse(payload);
    if (!parsed.success) return fail(firstIssue(parsed.error));
    const role = await roleOf(organizationId, userId);
    if (!role || !isPeopleAdmin(role)) return fail('Only HR, admins and the owner can change company settings.');
    return { ok: true, input: parsed.data };
  },
  describe: ({ input }) => ({
    summary: input.name ? `Rename the company to “${input.name}”` : 'Change the company’s HR settings',
    details: [
      ...(input.name ? [`New name: ${input.name}`] : []),
      ...(input.leaveYearStartMonth ? [`Leave year starts 1 ${MONTHS[input.leaveYearStartMonth - 1]}`] : []),
      ...(input.weekendDays ? [`Weekend: ${input.weekendDays.length ? input.weekendDays.map((d) => WEEKDAYS[d]).join(', ') : 'none'}`] : []),
      ...(input.timezone ? [`Company timezone: ${input.timezone.replace(/_/g, ' ')}`] : []),
    ],
  }),
  execute: async (req, { input }) => {
    await prisma.organization.update({ where: { id: req.user!.organizationId }, data: input });
    await recordAuditEvent(req, { action: 'company.settings_updated', entityType: 'Organization', entityId: req.user!.organizationId, metadata: { ...input, via: 'pimon_approval' } });
    return { entityId: req.user!.organizationId, text: 'Company settings updated.' };
  },
};

// ─── team.create / team.add_members ─────────────────────────────────────────

const teamCreatePayload = z
  .object({
    name: z.string().trim().min(1, 'Team name is required').max(80),
    description: z.string().trim().max(500).nullish(),
    memberIds: z.array(z.string().uuid()).max(100).optional().default([]),
  })
  .strict();
interface TeamCreateOk {
  ok: true;
  input: z.infer<typeof teamCreatePayload>;
  names: { members: string[] };
}

const activeMembers = async (organizationId: string, userIds: string[]) =>
  userIds.length
    ? prisma.organizationMembership.findMany({
        where: { organizationId, isActive: true, userId: { in: userIds } },
        select: { userId: true, user: { select: { firstName: true, lastName: true } } },
      })
    : [];

const teamCreate: ActionDef<TeamCreateOk> = {
  validate: async (organizationId, userId, payload) => {
    const parsed = teamCreatePayload.safeParse(payload);
    if (!parsed.success) return fail(firstIssue(parsed.error));
    const role = await roleOf(organizationId, userId);
    if (!role) return fail('You are no longer in this workspace.');
    if (!TEAM_CREATOR_ROLES.includes(role)) return fail('Teams are created by managers, HR, admins or the owner.');
    const input = { ...parsed.data, memberIds: [...new Set(parsed.data.memberIds)].filter((id) => id !== userId) };
    const taken = await prisma.team.findFirst({ where: { organizationId, name: { equals: input.name, mode: 'insensitive' } }, select: { id: true } });
    if (taken) return fail(`There’s already a team called ${input.name}.`);
    const members = await activeMembers(organizationId, input.memberIds);
    if (members.length !== input.memberIds.length) return fail('Some of those people are not in this workspace.');
    return { ok: true, input, names: { members: members.map((m) => fullName(m.user)) } };
  },
  describe: ({ input, names }) => ({
    summary: `Create the team “${input.name}”`,
    details: [names.members.length ? `With you as lead, and ${names.members.join(', ')}` : 'With you as lead', ...(input.description ? [input.description] : []), 'It gets its own chat channel.'],
  }),
  execute: async (req, { input }) => {
    const { id: userId, organizationId } = req.user!;
    const team = await prisma.team.create({
      data: {
        organizationId,
        name: input.name,
        description: input.description ?? null,
        members: { create: [{ userId, role: 'LEAD' }, ...input.memberIds.map((id) => ({ userId: id, role: 'MEMBER' as const }))] },
      },
      select: { id: true, name: true },
    });
    await recordAuditEvent(req, { action: 'team.created', entityType: 'Team', entityId: team.id, metadata: { members: input.memberIds.length + 1, via: 'pimon_approval' } });
    void notifyTeamChannelChanged(organizationId, team.id);
    return { entityId: team.id, text: `Team “${team.name}” created.` };
  },
};

const addMembersPayload = z.object({ teamId: z.string().uuid(), userIds: z.array(z.string().uuid()).min(1).max(100) }).strict();
interface AddMembersOk {
  ok: true;
  input: z.infer<typeof addMembersPayload>;
  names: { team: string; members: string[] };
}

const teamAddMembers: ActionDef<AddMembersOk> = {
  validate: async (organizationId, userId, payload) => {
    const parsed = addMembersPayload.safeParse(payload);
    if (!parsed.success) return fail(firstIssue(parsed.error));
    const role = await roleOf(organizationId, userId);
    if (!role) return fail('You are no longer in this workspace.');
    const team = await prisma.team.findFirst({ where: { id: parsed.data.teamId, organizationId }, select: { id: true, name: true } });
    if (!team) return fail('That team isn’t in this workspace.');
    if (!(await canManageTeam({ id: userId, role }, team.id))) return fail(`Only ${team.name}’s leads or workspace managers can add people to it.`);
    const userIds = [...new Set(parsed.data.userIds)];
    const members = await activeMembers(organizationId, userIds);
    if (members.length !== userIds.length) return fail('Some of those people are not in this workspace.');
    return { ok: true, input: { teamId: team.id, userIds }, names: { team: team.name, members: members.map((m) => fullName(m.user)) } };
  },
  describe: ({ names }) => ({ summary: `Add ${names.members.join(', ')} to ${names.team}`, details: ['They join the team and its chat channel.'] }),
  execute: async (req, { input, names }) => {
    const { count } = await prisma.teamMembership.createMany({ data: input.userIds.map((userId) => ({ teamId: input.teamId, userId, role: 'MEMBER' as const })), skipDuplicates: true });
    await recordAuditEvent(req, { action: 'team.members_added', entityType: 'Team', entityId: input.teamId, metadata: { userIds: input.userIds, added: count, via: 'pimon_approval' } });
    void notifyTeamChannelChanged(req.user!.organizationId, input.teamId);
    return { entityId: input.teamId, text: count ? `Added to ${names.team}.` : `They were already in ${names.team}.` };
  },
};

// ─── join_link.create ───────────────────────────────────────────────────────

const joinLinkPayload = z
  .object({
    label: z.string().trim().max(80).optional(),
    expiresInDays: z.number().int().min(1).max(3, 'A join link works for at most 3 days').optional().default(3),
    maxUses: z.number().int().min(1).max(5000).nullish(),
  })
  .strict();
interface JoinLinkOk {
  ok: true;
  input: z.infer<typeof joinLinkPayload>;
  names: { domain: string | null };
}

const joinLinkCreate: ActionDef<JoinLinkOk> = {
  validate: async (organizationId, userId, payload) => {
    const parsed = joinLinkPayload.safeParse(payload);
    if (!parsed.success) return fail(firstIssue(parsed.error));
    const role = await roleOf(organizationId, userId);
    if (!role || !isPeopleAdmin(role)) return fail('Only HR, admins and the owner can make join links.');
    const org = await prisma.organization.findUnique({ where: { id: organizationId }, select: { emailDomain: true } });
    return { ok: true, input: parsed.data, names: { domain: org?.emailDomain ?? null } };
  },
  describe: ({ input, names }) => ({
    summary: input.label ? `Make a company join link: “${input.label}”` : 'Make a company join link',
    details: [
      `Works for ${input.expiresInDays} day${input.expiresInDays === 1 ? '' : 's'}${input.maxUses ? ` · up to ${input.maxUses} people` : ' · no limit on people'}`,
      names.domain ? `Only @${names.domain} accounts can use it, even if it’s forwarded` : 'Anyone with the link can join (this workspace has no company domain)',
      'Everyone joins as a member and fills in their own position and team; you review them in People',
      'You’ll see the link once, right after you confirm — post it in your group.',
    ],
  }),
  execute: async (req, { input }) => {
    const result = await createJoinLink(req.user!, input);
    await recordAuditEvent(req, { action: 'join_link.created', entityType: 'Invitation', entityId: result.link.id, metadata: { label: input.label, via: 'pimon_approval' } });
    const name = result.link.label ?? 'Join link';
    return { entityId: result.link.id, text: `“${name}” is ready — copy it below, it’s shown only now.`, reveal: { label: name, url: result.url } };
  },
};

export const HR_ACTIONS: Record<string, AnyActionDef> = {
  'join_link.create': joinLinkCreate,
  'employee.create': employeeCreate,
  'employee.update': employeeUpdate,
  'employee.resend_link': employeeResendLink,
  'department.create': departmentCreate,
  'location.create': locationCreate,
  'company.settings': companySettings,
  'team.create': teamCreate,
  'team.add_members': teamAddMembers,
};
