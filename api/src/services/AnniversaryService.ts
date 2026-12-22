import { prisma } from '../lib/prisma';
import { notify } from './NotificationService';
import { todayIn } from './LeaveService';

// Work anniversaries (D41): every completed year at the company, counted from the confirmed
// joining date in the company's timezone. The person hears it from Pimon (bell + Pimon's first
// reply that day), and their manager is told. Written by a scheduled job, once per person per year.

const isLeap = (y: number) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;

/** Years completed today, or null when today isn't the anniversary. 29 Feb joiners celebrate on 28 Feb in other years. */
export const anniversaryYears = (joiningDate: string, today: string): number | null => {
  const [jy, jm, jd] = joiningDate.split('-').map(Number) as [number, number, number];
  const [ty, tm, td] = today.split('-').map(Number) as [number, number, number];
  const years = ty - jy;
  if (years < 1) return null;
  const day = jm === 2 && jd === 29 && !isLeap(ty) ? 28 : jd;
  return tm === jm && td === day ? years : null;
};

export const yearsText = (n: number) => `${n} year${n === 1 ? '' : 's'}`;

const dayOf = (d: Date) => d.toISOString().slice(0, 10);

/** The signed-in person's anniversary today in this workspace, for /auth/me (and so Pimon). */
export const myWorkAnniversary = async (organizationId: string, userId: string, timeZone: string) => {
  const me = await prisma.employeeProfile.findUnique({
    where: { organizationId_userId: { organizationId, userId } },
    select: { joiningDate: true, joiningDateConfirmed: true, status: true },
  });
  if (!me || !me.joiningDateConfirmed || me.status === 'EXITED') return null;
  const years = anniversaryYears(dayOf(me.joiningDate), todayIn(timeZone));
  return years ? { years, since: dayOf(me.joiningDate) } : null;
};

/** Sends today's anniversary notifications in every company. Idempotent (dedupeKey); returns how many were sent. */
export const sendWorkAnniversaries = async () => {
  const orgs = await prisma.organization.findMany({ where: { isActive: true }, select: { id: true, name: true, timezone: true } });
  let sent = 0;
  for (const org of orgs) {
    const today = todayIn(org.timezone);
    const [, m, d] = today.split('-').map(Number) as [number, number, number];
    const days = m === 2 && d === 28 && !isLeap(Number(today.slice(0, 4))) ? [28, 29] : [d];
    // Month/day match in SQL, so only today's people are loaded.
    const people = await prisma.$queryRaw<{ id: string; userId: string; firstName: string; lastName: string; joiningDate: Date; managerUserId: string | null }[]>`
      SELECT e.id, e."userId", e."firstName", e."lastName", e."joiningDate", mgr."userId" AS "managerUserId"
      FROM "EmployeeProfile" e
      JOIN "OrganizationMembership" om ON om."organizationId" = e."organizationId" AND om."userId" = e."userId" AND om."isActive"
      LEFT JOIN "EmployeeProfile" mgr ON mgr."organizationId" = e."organizationId" AND mgr.id = e."managerId"
      WHERE e."organizationId" = ${org.id} AND e."joiningDateConfirmed" AND e.status IN ('ACTIVE', 'NOTICE') AND e."userId" IS NOT NULL
        AND EXTRACT(MONTH FROM e."joiningDate") = ${m} AND EXTRACT(DAY FROM e."joiningDate") = ANY(${days})`;
    for (const p of people) {
      const years = anniversaryYears(dayOf(p.joiningDate), today);
      if (!years) continue;
      const year = today.slice(0, 4);
      const sends = [
        notify({
          organizationId: org.id,
          userId: p.userId,
          kind: 'employee.anniversary',
          title: `Happy ${yearsText(years)} at ${org.name}, ${p.firstName}!`,
          body: `Thank you for ${yearsText(years)} — from Pimon and everyone at ${org.name}.`,
          entityType: 'EmployeeProfile',
          entityId: p.id,
          dedupeKey: `anniversary:${p.id}:${p.userId}:${year}`,
        }),
        ...(p.managerUserId && p.managerUserId !== p.userId
          ? [
              notify({
                organizationId: org.id,
                userId: p.managerUserId,
                kind: 'employee.anniversary_report',
                title: `${p.firstName} ${p.lastName} completes ${yearsText(years)} at ${org.name} today`,
                body: 'Maybe say congratulations?',
                entityType: 'EmployeeProfile',
                entityId: p.id,
                dedupeKey: `anniversary:${p.id}:${p.managerUserId}:${year}`,
              }),
            ]
          : []),
      ];
      for (const n of await Promise.all(sends)) if (n) sent++;
    }
  }
  return sent;
};
