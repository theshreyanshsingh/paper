/** Strict allowlist: images + HTML + PDF + Word + spreadsheets. No video or generic archives. */

const ALLOWED_MIME = new Set([
  'image/jpeg',
  'image/png',
  'image/gif',
  'image/webp',
  'image/heic',
  'image/heif',
  'text/html',
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/msword',
  'text/csv',
  'text/tab-separated-values',
  'application/csv',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-excel',
]);

const ALLOWED_EXT = new Set([
  '.jpg',
  '.jpeg',
  '.png',
  '.gif',
  '.webp',
  '.heic',
  '.heif',
  '.html',
  '.htm',
  '.pdf',
  '.doc',
  '.docx',
  '.csv',
  '.tsv',
  '.xlsx',
  '.xls',
]);

export function extensionFromFilename(fileName: string): string {
  const idx = fileName.lastIndexOf('.');
  return idx >= 0 ? fileName.slice(idx).toLowerCase() : '';
}

export function mimeBase(contentType: string): string {
  return contentType.split(';')[0].trim().toLowerCase();
}

export function isAllowedAgentAttachment(contentType: string, fileName: string): boolean {
  const mb = mimeBase(contentType);
  const ext = extensionFromFilename(fileName.trim());
  if (mb === 'text/plain' && (ext === '.csv' || ext === '.tsv')) return true;
  if (ALLOWED_MIME.has(mb)) return true;
  if ((mb === 'application/octet-stream' || mb === '') && fileName.trim()) {
    return ALLOWED_EXT.has(extensionFromFilename(fileName.trim()));
  }
  return false;
}

export function isLikelyVisionImageMime(mime: string): boolean {
  const m = mimeBase(mime);
  return m.startsWith('image/') && m !== 'image/svg+xml';
}

export const AGENT_ATTACHMENT_MAX_BYTES = 5 * 1024 * 1024;
