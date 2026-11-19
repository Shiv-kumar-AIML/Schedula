import crypto from 'crypto';
import fs from 'fs';
import fsp from 'fs/promises';
import path from 'path';

// Private file storage. Local disk today (UPLOAD_DIR, default api/uploads); an S3-compatible
// backend later only has to implement these three calls. Files are NEVER served from a
// public URL — only streamed by routes that re-check access first.

const uploadRoot = () => path.resolve(process.env.UPLOAD_DIR || path.join(__dirname, '..', '..', 'uploads'));

// Keys are generated here (org/uuid), never taken from a client, so they can't escape the root.
const resolveKey = (key: string) => {
  const full = path.resolve(uploadRoot(), key);
  if (!full.startsWith(uploadRoot() + path.sep)) throw new Error('Invalid storage key');
  return full;
};

export const newStorageKey = (organizationId: string) => `${organizationId}/${crypto.randomUUID()}`;

export const putFile = async (key: string, data: Buffer) => {
  const full = resolveKey(key);
  await fsp.mkdir(path.dirname(full), { recursive: true });
  await fsp.writeFile(full, data, { flag: 'wx' });
};

export const openFile = (key: string) => fs.createReadStream(resolveKey(key));

export const deleteFile = async (key: string) => {
  await fsp.rm(resolveKey(key), { force: true });
};
