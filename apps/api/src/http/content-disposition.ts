/**
 * `attachment; filename="invoice.pdf"; filename*=UTF-8''invoice.pdf`: an
 * ASCII fallback with quotes and backslashes removed, and the exact name
 * percent-encoded (RFC 6266 / RFC 5987).
 */
export function contentDisposition(type: 'attachment' | 'inline', fileName: string): string {
  const fallback = fileName.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
  const encoded = encodeURIComponent(fileName).replace(
    /['()*]/g,
    (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `${type}; filename="${fallback}"; filename*=UTF-8''${encoded}`;
}
