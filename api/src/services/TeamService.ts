import { prisma } from '../lib/prisma';

const memberSelect = {
  role: true,
  user: { select: { id: true, firstName: true, lastName: true, email: true, timezone: true } },
} as const;

type MemberRow = { role: string; user: { id: string; firstName: string; lastName: string; email: string; timezone: string | null } };

const toMember = (m: MemberRow) => ({
  userId: m.user.id,
  name: [m.user.firstName, m.user.lastName].filter(Boolean).join(' '),
  email: m.user.email,
  timezone: m.user.timezone,
  role: m.role,
});

// Every query is scoped by organizationId — a team id from another organization reads as
// "not found", never as someone else's team.
export const listTeams = async (organizationId: string, opts: { memberUserId?: string } = {}) => {
  const teams = await prisma.team.findMany({
    where: { organizationId, ...(opts.memberUserId ? { members: { some: { userId: opts.memberUserId } } } : {}) },
    orderBy: { name: 'asc' },
    select: {
      id: true,
      name: true,
      description: true,
      _count: { select: { members: true } },
      members: { where: { role: 'LEAD' }, select: memberSelect },
    },
  });
  return teams.map((t) => ({
    id: t.id,
    name: t.name,
    description: t.description,
    memberCount: t._count.members,
    leads: t.members.map(toMember),
  }));
};

export const getTeam = async (organizationId: string, teamId: string) => {
  const team = await prisma.team.findFirst({
    where: { id: teamId, organizationId },
    select: { id: true, name: true, description: true, createdAt: true, members: { select: memberSelect, orderBy: { createdAt: 'asc' } } },
  });
  if (!team) return null;
  return { ...team, members: team.members.map(toMember) };
};

export const isActiveOrganizationMember = async (organizationId: string, userId: string) =>
  !!(await prisma.organizationMembership.findFirst({ where: { organizationId, userId, isActive: true }, select: { id: true } }));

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
    take: 100,
    select: memberSelect,
  });
  return rows.map(toMember);
};
