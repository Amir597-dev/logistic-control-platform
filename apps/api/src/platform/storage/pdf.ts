/**
 * PDF signature check (spec section 7.6). The declared content type and the
 * file extension are not trusted. The content must start with the PDF header
 * `%PDF-`; a UTF-8 byte-order mark and leading whitespace are tolerated
 * because some generators emit them and PDF readers accept them.
 */
const PDF_MAGIC = Buffer.from('%PDF-', 'ascii');
const UTF8_BOM = Buffer.from([0xef, 0xbb, 0xbf]);
const MAX_LEADING_WHITESPACE = 1024;
const WHITESPACE = new Set([0x20, 0x09, 0x0a, 0x0d]);

export function hasPdfSignature(bytes: Buffer): boolean {
  let offset = bytes.subarray(0, UTF8_BOM.length).equals(UTF8_BOM) ? UTF8_BOM.length : 0;
  const limit = Math.min(bytes.length, offset + MAX_LEADING_WHITESPACE);
  while (offset < limit && WHITESPACE.has(bytes[offset] ?? -1)) offset += 1;
  return bytes.subarray(offset, offset + PDF_MAGIC.length).equals(PDF_MAGIC);
}
