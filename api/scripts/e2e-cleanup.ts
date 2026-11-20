// Removes everything the E2E suites create: users on skedula.test (and its subdomains, used
// as "another company") plus one fixed Gmail test address, the workspaces they own alone, and those workspaces' uploaded files.
// Never touches other accounts.
import 'dotenv/config';
import fs from 'fs/promises';
import path from 'path';
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

(async () => {
  const testUsers = await prisma.user.findMany({
    where: {
      OR: [
        { email: { endsWith: '@skedula.test' } },
        { email: { endsWith: '.skedula.test' } },
        // chat.mjs's personal-address check; only created when ALLOW_PERSONAL_EMAIL_WORKSPACES is on.
        { email: 'e2e-personal-never-created@gmail.com' },
      ],
    },
    select: { id: true },
  });
  const ids = testUsers.map((u) => u.id);
  // Workspaces where every member is a test user.
  const orgs = await prisma.organization.findMany({
    where: { memberships: { some: { userId: { in: ids } }, every: { userId: { in: ids } } } },
    select: { id: true, name: true },
  });
  await prisma.organization.deleteMany({ where: { id: { in: orgs.map((o) => o.id) } } });
  // Chat files live on disk under <UPLOAD_DIR>/<organizationId>/ (services/StorageService.ts).
  const uploadRoot = path.resolve(process.env.UPLOAD_DIR || path.join(__dirname, '..', 'uploads'));
  await Promise.all(orgs.map((o) => fs.rm(path.join(uploadRoot, o.id), { recursive: true, force: true })));
  const { count } = await prisma.user.deleteMany({ where: { id: { in: ids } } });
  console.log(`Removed ${orgs.length} test workspaces (${orgs.map((o) => o.name).join(', ') || 'none'}) and ${count} test users`);
  await prisma.$disconnect();
})();
