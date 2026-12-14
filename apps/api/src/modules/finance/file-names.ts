const MAX_FILE_NAME_LENGTH = 255;

const DEFAULT_NAMES: Readonly<Record<string, string>> = {
  'application/pdf': 'document.pdf',
  'image/jpeg': 'receipt.jpg',
  'image/png': 'receipt.png',
};

/**
 * A safe display name: the last path segment, without control characters,
 * trimmed and at most 255 characters (keeping the extension), or a default
 * for the type when nothing is left. Never used as a storage path.
 */
export function displayFileName(raw: string, contentType: string): string {
  const lastSegment = raw.split(/[/\\]/).pop() ?? '';
  const cleaned = lastSegment
    // eslint-disable-next-line no-control-regex -- removing control characters is the point
    .replace(/[\u0000-\u001f\u007f-\u009f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (cleaned === '' || cleaned === '.' || cleaned === '..') {
    return DEFAULT_NAMES[contentType] ?? 'document';
  }
  if (cleaned.length <= MAX_FILE_NAME_LENGTH) return cleaned;
  const dot = cleaned.lastIndexOf('.');
  const extension = dot > 0 && cleaned.length - dot <= 10 ? cleaned.slice(dot) : '';
  return cleaned.slice(0, MAX_FILE_NAME_LENGTH - extension.length).trimEnd() + extension;
}
