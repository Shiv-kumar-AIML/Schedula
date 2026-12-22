import type { OrganizationRole, TeamRole } from '@prisma/client';
import { prisma } from '../lib/prisma';

// Teams are small groups inside a workspace (like chat groups): "Dev Team", "AI Team",
// "Interview Panel". One person can be in any number of them.

const userSelect = {
  id: true,
  firstName: true,
  lastName: true,
  email: true,
  timezone: true,
  avatarUrl: true,
  connectedAccounts: { where: { status: 'active' }, select: { scopes: true } },
} as const;

type UserRow = {
  id: string;
  firstName: string;
  lastName: string;
  email: string;
  timezone: string | null;
  avatarUrl: string | null;
  connectedAccounts: { scopes: string[] }[];
};

const toPerson = (user: UserRow, role: string) => ({
  userId: user.id,
  name: [user.firstName, user.lastName].filter(Boolean).join(' '),
  email: user.email,
  timezone: user.timezone,
  avatarUrl: user.avatarUrl,
  // Whether Pimon can read this person's availability.
  calendarConnected: user.connectedAccounts.some((a) => a.scopes.some((s) => /calendar/i.test(s))),
  role,
});

const PREVIEW_SIZE = 5;

// Every query is scoped by organizationId — a team id from another organization reads as
// "not found", never as someone else's team.
export const listTeams = async (organizationId: string, viewerId: string, opts: { onlyMine?: boolean } = {}) => {
  const teams = await prisma.team.findMany({
    where: { organizationId, ...(opts.onlyMine ? { members: { some: { userId: viewerId } } } : {}) },
    orderBy: { name: 'asc' },
    select: {
      id: true,
      name: true,
      description: true,
      _count: { select: { members: true } },
      members: { where: { OR: [{ role: 'LEAD' }, { userId: viewerId }] }, select: { role: true, userId: true, user: { select: userSelect } } },
    },
  });

  // A few faces per team for the cards (leads first). One query for all teams on the page.
  const previewRows = await prisma.teamMembership.findMany({
    where: { teamId: { in: teams.map((t) => t.id) } },
    orderBy: [{ role: 'asc' }, { createdAt: 'asc' }],
    select: { teamId: true, role: true, user: { select: userSelect } },
  });
  const previews = new Map<string, ReturnType<typeof toPerson>[]>();
  for (const row of previewRows) {
    const list = previews.get(row.teamId) ?? [];
    if (list.length < PREVIEW_SIZE) list.push(toPerson(row.user, row.role));
    previews.set(row.teamId, list);
  }

  return teams.map((t) => ({
    id: t.id,
    name: t.name,
    description: t.description,
    memberCount: t._count.members,
    leads: t.members.filter((m) => m.role === 'LEAD').map((m) => toPerson(m.user, m.role)),
    preview: previews.get(t.id) ?? [],
    // The viewer's own role in this team, or null if they're not in it.
    myRole: (t.members.find((m) => m.userId === viewerId)?.role ?? null) as TeamRole | null,
  }));
};

export const getTeam = async (organizationId: string, teamId: string) => {
  const team = await prisma.team.findFirst({
    where: { id: teamId, organizationId },
    select: {
      id: true,
      name: true,
      description: true,
      createdAt: true,
      members: { select: { role: true, user: { select: userSelect } }, orderBy: [{ role: 'asc' }, { createdAt: 'asc' }] },
    },
  });
  if (!team) return null;
  return { ...team, members: team.members.map((m) => toPerson(m.user, m.role)) };
};

/** Workspace managers manage every team; a team's LEADs manage their own team. */
/**
 * Who may create teams: workspace managers (owner, admin, HR, managers). A regular member works in
 * the teams they're put in; they don't create teams or add people (D38).
 */
export const TEAM_CREATOR_ROLES: OrganizationRole[] = ['OWNER', 'ADMIN', 'HR', 'MANAGER'];

export const canManageTeam = async (actor: { id: string; role: OrganizationRole }, teamId: string) => {
  // HR places people into teams (joining links), so HR manages team membership too.
  if (actor.role === 'OWNER' || actor.role === 'ADMIN' || actor.role === 'HR' || actor.role === 'MANAGER') return true;
  const membership = await prisma.teamMembership.findUnique({ where: { teamId_userId: { teamId, userId: actor.id } }, select: { role: true } });
  return membership?.role === 'LEAD';
};

export const listOrganizationMembers = async (organizationId: string, query?: string) => {
  const q = query?.trim();
  const rows = await prisma.organizationMembership.findMany({
    where: {
      organizationId,
      isActive: true,
      ...(q
        ? {
            user: {
              OR: [
                { firstName: { contains: q, mode: 'insensitive' } },
                { lastName: { contains: q, mode: 'insensitive' } },
                { email: { contains: q, mode: 'insensitive' } },
              ],
            },
          }
        : {}),
    },
    orderBy: { createdAt: 'asc' },
    take: 200,
    select: { role: true, user: { select: userSelect } },
  });
  return rows.map((m) => toPerson(m.user, m.role));
};

/** Each person's teams in this workspace (for the People table). Teams are visible to everyone in it. */
export const teamsByMember = async (organizationId: string, userIds: string[]) => {
  const byUser = new Map<string, { id: string; name: string }[]>();
  if (userIds.length === 0) return byUser;
  const rows = await prisma.teamMembership.findMany({
    where: { userId: { in: userIds }, team: { organizationId } },
    select: { userId: true, team: { select: { id: true, name: true } } },
    orderBy: { team: { name: 'asc' } },
  });
  for (const row of rows) byUser.set(row.userId, [...(byUser.get(row.userId) ?? []), row.team]);
  return byUser;
};
