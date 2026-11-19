import { isValidInternalServiceKey } from '../../src/utils/internalServiceKey';

describe('isValidInternalServiceKey', () => {
  it('accepts the configured key', () => {
    expect(isValidInternalServiceKey(process.env.INTERNAL_SERVICE_KEY)).toBe(true);
  });

  it.each([undefined, '', 'wrong', 123, ['test-internal-service-key-0123456789abcdef']])('rejects %p', (value) => {
    expect(isValidInternalServiceKey(value)).toBe(false);
  });

  it('rejects everything when no key is configured', () => {
    const saved = process.env.INTERNAL_SERVICE_KEY;
    delete process.env.INTERNAL_SERVICE_KEY;
    try {
      expect(isValidInternalServiceKey('anything')).toBe(false);
    } finally {
      process.env.INTERNAL_SERVICE_KEY = saved;
    }
  });
});
