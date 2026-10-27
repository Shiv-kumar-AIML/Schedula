// Removes everything the E2E suites create: users on @skedula.test and the workspaces they own
// alone. Never touches other accounts.
import 'dotenv/config';
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

(async () => {
  const testUsers = await prisma.user.findMany({ where: { email: { endsWith: '@skedula.test' } }, select: { id: true } });
  const ids = testUsers.map((u) => u.id);
  // Workspaces where every member is a test user.
  const orgs = await prisma.organization.findMany({
    where: { memberships: { some: { userId: { in: ids } }, every: { userId: { in: ids } } } },
    select: { id: true, name: true },
  });
  await prisma.organization.deleteMany({ where: { id: { in: orgs.map((o) => o.id) } } });
  const { count } = await prisma.user.deleteMany({ where: { id: { in: ids } } });
  console.log(`Removed ${orgs.length} test workspaces (${orgs.map((o) => o.name).join(', ') || 'none'}) and ${count} test users`);
  await prisma.$disconnect();
})();
