// A hand-rolled Prisma stand-in: each test sets only the calls its route makes.
export const prismaMock = {
  organizationMembership: { findUnique: jest.fn(), findFirst: jest.fn(), findMany: jest.fn() },
  team: { findMany: jest.fn(), findFirst: jest.fn(), create: jest.fn() },
  teamMembership: { create: jest.fn() },
  user: { findUnique: jest.fn() },
  organization: { findUnique: jest.fn() },
  idempotencyKey: { findUnique: jest.fn(), upsert: jest.fn() },
  auditEvent: { create: jest.fn() },
  userSession: { create: jest.fn(), findUnique: jest.fn(), update: jest.fn(), delete: jest.fn(), deleteMany: jest.fn() },
  $transaction: jest.fn(),
};

export const resetPrismaMock = () => {
  for (const model of Object.values(prismaMock)) {
    if (typeof model === 'function') (model as jest.Mock).mockReset();
    else for (const fn of Object.values(model)) (fn as jest.Mock).mockReset();
  }
};

export const USER_ID = '11111111-1111-4111-8111-111111111111';
export const ORG_ID = '22222222-2222-4222-8222-222222222222';

export const activeMembership = (role = 'MANAGER') => ({
  role,
  isActive: true,
  user: { isActive: true },
  organization: { isActive: true },
});

export const pimonHeaders = (overrides: Record<string, string> = {}) => ({
  'X-Internal-Service-Key': process.env.INTERNAL_SERVICE_KEY as string,
  'X-User-Id': USER_ID,
  'X-Organization-Id': ORG_ID,
  ...overrides,
});
