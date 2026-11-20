// Detects a file's type from its bytes. The browser's label (and the extension) can claim
// anything, so the stored MIME type — which decides how the file is later served — comes only
// from here. Anything not on this list is refused.

export interface DetectedType {
  mime: string;
  // "image" files are shown inline in chat; everything else is a download.
  kind: 'image' | 'pdf' | 'document' | 'spreadsheet' | 'presentation' | 'archive' | 'text';
}

const startsWith = (buf: Buffer, bytes: number[], offset = 0) => bytes.every((b, i) => buf[offset + i] === b);

const OFFICE_BY_EXT: Record<string, DetectedType> = {
  docx: { mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', kind: 'document' },
  xlsx: { mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', kind: 'spreadsheet' },
  pptx: { mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', kind: 'presentation' },
};

const LEGACY_OFFICE_BY_EXT: Record<string, DetectedType> = {
  doc: { mime: 'application/msword', kind: 'document' },
  xls: { mime: 'application/vnd.ms-excel', kind: 'spreadsheet' },
  ppt: { mime: 'application/vnd.ms-powerpoint', kind: 'presentation' },
};

const TEXT_BY_EXT: Record<string, string> = {
  txt: 'text/plain',
  md: 'text/markdown',
  csv: 'text/csv',
  json: 'application/json',
  log: 'text/plain',
};

const looksLikeText = (buf: Buffer) => {
  const sample = buf.subarray(0, 8192);
  if (sample.includes(0)) return false;
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(sample.length === buf.length ? sample : sample.subarray(0, sample.length - 4));
    return true;
  } catch {
    return false;
  }
};

export const extensionOf = (fileName: string) => (fileName.includes('.') ? fileName.split('.').pop()!.toLowerCase() : '');

export const detectFileType = (buf: Buffer, fileName: string): DetectedType | null => {
  const ext = extensionOf(fileName);
  if (startsWith(buf, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return { mime: 'image/png', kind: 'image' };
  if (startsWith(buf, [0xff, 0xd8, 0xff])) return { mime: 'image/jpeg', kind: 'image' };
  if (startsWith(buf, [0x47, 0x49, 0x46, 0x38])) return { mime: 'image/gif', kind: 'image' };
  if (startsWith(buf, [0x52, 0x49, 0x46, 0x46]) && startsWith(buf, [0x57, 0x45, 0x42, 0x50], 8)) return { mime: 'image/webp', kind: 'image' };
  if (startsWith(buf, [0x25, 0x50, 0x44, 0x46, 0x2d])) return { mime: 'application/pdf', kind: 'pdf' };
  // ZIP container: Office Open XML files are zips; tell them apart by extension.
  if (startsWith(buf, [0x50, 0x4b, 0x03, 0x04])) return OFFICE_BY_EXT[ext] ?? { mime: 'application/zip', kind: 'archive' };
  // OLE2 container: legacy .doc/.xls/.ppt.
  if (startsWith(buf, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])) return LEGACY_OFFICE_BY_EXT[ext] ?? null;
  if (TEXT_BY_EXT[ext] && looksLikeText(buf)) return { mime: TEXT_BY_EXT[ext]!, kind: 'text' };
  return null;
};
