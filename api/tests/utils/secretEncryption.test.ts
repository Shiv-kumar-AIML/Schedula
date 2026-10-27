import { decryptSecret, encryptSecret } from '../../src/utils/secretEncryption';

describe('secretEncryption', () => {
  it('round-trips and never stores the plain text', () => {
    const enc = encryptSecret('ya29.secret-access-token');
    expect(enc).not.toContain('secret');
    expect(decryptSecret(enc)).toBe('ya29.secret-access-token');
  });

  it('uses a fresh IV each time', () => {
    expect(encryptSecret('same')).not.toBe(encryptSecret('same'));
  });

  it('rejects tampered ciphertext', () => {
    const enc = Buffer.from(encryptSecret('token'), 'base64');
    enc[enc.length - 1] ^= 1;
    expect(() => decryptSecret(enc.toString('base64'))).toThrow();
  });
});
