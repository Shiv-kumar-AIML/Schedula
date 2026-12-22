import { isReplayable } from '../../src/middleware/idempotency';

describe('idempotency replay', () => {
  it('replays decided answers only, never a transient failure', () => {
    for (const status of [200, 201, 400, 404, 409, 410]) expect(isReplayable(status)).toBe(true);
    for (const status of [401, 408, 429, 500, 502, 503]) expect(isReplayable(status)).toBe(false);
  });
});
