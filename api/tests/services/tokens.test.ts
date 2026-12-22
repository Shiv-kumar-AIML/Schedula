import { prismaMock, resetPrismaMock } from '../prismaMock';

jest.mock('../../src/lib/prisma', () => ({ prisma: require('../prismaMock').prismaMock }));

import { accessTokenFor } from '../../src/services/calendar/tokens';
import { encryptSecret } from '../../src/utils/secretEncryption';

const fetchMock = jest.fn();
beforeAll(() => {
  global.fetch = fetchMock as unknown as typeof fetch;
});
beforeEach(() => {
  resetPrismaMock();
  fetchMock.mockReset();
});

const account = (overrides: Record<string, unknown> = {}) => ({
  id: 'acc-1',
  provider: 'MICROSOFT',
  status: 'active',
  accessTokenEnc: encryptSecret('old-access'),
  refreshTokenEnc: encryptSecret('R1'),
  expiresAt: new Date(Date.now() - 1000),
  ...overrides,
});

describe('accessTokenFor', () => {
  it('uses the token another instance already refreshed instead of sending a stale refresh token', async () => {
    // The caller loaded the row while it was expired; by the time we hold the lock it is fresh.
    prismaMock.connectedAccount.findUnique.mockResolvedValue(
      account({ accessTokenEnc: encryptSecret('new-access'), refreshTokenEnc: encryptSecret('R2'), expiresAt: new Date(Date.now() + 3_600_000) }),
    );
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await expect(accessTokenFor(account() as any)).resolves.toBe('new-access');
    expect(fetchMock).not.toHaveBeenCalled();
    expect(prismaMock.connectedAccount.update).not.toHaveBeenCalled(); // never marked revoked
  });

  it('refreshes with the re-read refresh token when still expired', async () => {
    prismaMock.connectedAccount.findUnique.mockResolvedValue(account({ refreshTokenEnc: encryptSecret('R2') }));
    prismaMock.connectedAccount.update.mockResolvedValue({});
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ access_token: 'fresh', expires_in: 3600 }), { status: 200 }));
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await expect(accessTokenFor(account() as any)).resolves.toBe('fresh');
    expect(String(fetchMock.mock.calls[0][1].body)).toContain('refresh_token=R2');
  });
});
