// Seeds the one E2E user that can't be created through the API: a password user with no
// workspace (to exercise onboarding). Development only — everything E2E uses @skedula.test.
import 'dotenv/config';
import bcrypt from 'bcrypt';
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

(async () => {
  await prisma.user.upsert({
    where: { email: 'nayi@skedula.test' },
    update: {},
    create: { email: 'nayi@skedula.test', firstName: 'Nayi', lastName: 'Joiner', passwordHash: await bcrypt.hash('nayi-pass-1234', 12) },
  });
  console.log('E2E seed ready');
  await prisma.$disconnect();
})();
