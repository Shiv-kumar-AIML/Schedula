import crypto from 'crypto';

// AES-256-GCM for secrets we must store and later use again (Google/Microsoft tokens).
// Format: base64(iv[12] | authTag[16] | ciphertext). The key is TOKEN_ENCRYPTION_KEY,
// 32 random bytes as base64 (`openssl rand -base64 32`).

const keyFromEnv = (): Buffer => {
  const raw = process.env.TOKEN_ENCRYPTION_KEY;
  if (!raw) throw new Error('FATAL: TOKEN_ENCRYPTION_KEY environment variable is required');
  const key = Buffer.from(raw, 'base64');
  if (key.length !== 32) throw new Error('FATAL: TOKEN_ENCRYPTION_KEY must be 32 bytes, base64-encoded');
  return key;
};

export const encryptSecret = (plain: string): string => {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', keyFromEnv(), iv);
  const encrypted = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString('base64');
};

export const decryptSecret = (payload: string): string => {
  const data = Buffer.from(payload, 'base64');
  const decipher = crypto.createDecipheriv('aes-256-gcm', keyFromEnv(), data.subarray(0, 12));
  decipher.setAuthTag(data.subarray(12, 28));
  return Buffer.concat([decipher.update(data.subarray(28)), decipher.final()]).toString('utf8');
};
