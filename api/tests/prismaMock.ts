// A Prisma stand-in: every `prismaMock.<model>.<method>` is a jest.fn created on first use,
// so each test only sets the calls its route makes. `$transaction(fn)` runs fn with the mock.
type MockModel = Record<string, jest.Mock>;

const models = new Map<string, MockModel>();

const modelProxy = (name: string): MockModel => {
  if (!models.has(name)) {
    const fns: MockModel = {};
    models.set(
      name,
      new Proxy(fns, {
        get: (target, method: string) => (target[method] ??= jest.fn()),
      }),
    );
  }
  return models.get(name)!;
};

const transaction = jest.fn();
const resetTransaction = () =>
  transaction.mockReset().mockImplementation((arg: unknown) =>
    typeof arg === 'function' ? (arg as (tx: unknown) => unknown)(prismaMock) : Promise.all(arg as unknown[]),
  );

export const prismaMock: Record<string, MockModel> & { $transaction: jest.Mock } = new Proxy(
  { $transaction: transaction } as Record<string, MockModel> & { $transaction: jest.Mock },
  { get: (target, prop: string) => (prop === '$transaction' ? target.$transaction : modelProxy(prop)) },
);

export const resetPrismaMock = () => {
  for (const model of models.values()) for (const fn of Object.values(model)) fn.mockReset();
  resetTransaction();
  // Every way into a workspace also makes the person's company record (EmployeeService
  // ensureEmployeeProfile); these defaults let join tests focus on the join. Override as needed.
  prismaMock.user.findUniqueOrThrow.mockImplementation(async (args: { where: { id: string } }) => ({
    id: args.where.id,
    email: 'person@mindroots.com',
    firstName: 'Test',
    lastName: 'Person',
  }));
  prismaMock.employeeProfile.create.mockResolvedValue({ id: 'employee-created' });
  // A link invite claims a seat (InvitationService); the claim succeeds unless a test says otherwise.
  prismaMock.invitation.updateMany.mockResolvedValue({ count: 1 });
  // Nobody is away and no chat shows this meeting, unless a test says otherwise.
  prismaMock.employeeProfile.findMany.mockResolvedValue([]);
  prismaMock.holiday.findMany.mockResolvedValue([]);
  prismaMock.message.findMany.mockResolvedValue([]);
  prismaMock.calendarEntryAttendee.updateMany.mockResolvedValue({ count: 0 });
};
resetTransaction();

export const USER_ID = '11111111-1111-4111-8111-111111111111';
export const ORG_ID = '22222222-2222-4222-8222-222222222222';
export const OTHER_USER_ID = '44444444-4444-4444-8444-444444444444';
export const TEAM_ID = '55555555-5555-4555-8555-555555555555';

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

/**
 * A signed-in browser: session cookie plus the CSRF double-submit pair. Use this for writes —
 * the internal key (pimonHeaders) may only read and propose (POST /approvals).
 */
export const sessionHeaders = (overrides: Record<string, string> = {}) => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { signAccessToken } = require('../src/utils/sessionToken');
  return {
    Cookie: `skedula_access_token=${signAccessToken({ sub: USER_ID, org: ORG_ID })}; XSRF-TOKEN=test-csrf`,
    'X-XSRF-TOKEN': 'test-csrf',
    ...overrides,
  };
};
