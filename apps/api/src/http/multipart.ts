import busboy from 'busboy';
import type { Request, RequestHandler } from 'express';

import { errors } from '../lib/errors.js';

/** One file of a multipart request, held in memory (sizes are bounded). */
export interface UploadedFile {
  /** The multipart field name, e.g. `invoiceAttachment`. */
  readonly field: string;
  /** The file name the browser sent; display metadata only, never a path. */
  readonly fileName: string;
  /** The content type the browser declared; not trusted on its own. */
  readonly declaredType: string;
  readonly content: Buffer;
}

export interface MultipartOptions {
  /** Field holding the JSON request body, parsed into `req.body`. */
  readonly jsonField?: string;
  /** Plain text fields accepted besides the JSON field. */
  readonly textFields?: readonly string[];
  /** File fields accepted; each may appear once. */
  readonly fileFields: readonly string[];
  /** Per-file size limit in bytes. */
  readonly maxFileBytes: number;
}

/** Limit for the JSON and text fields: far above any valid request body. */
const MAX_FIELD_BYTES = 64 * 1024;

/**
 * Parses a `multipart/form-data` request (spec section 7.6): the JSON body
 * from `jsonField` into `req.body` and the files into `req.uploads`. Mount it
 * after authentication and the permission check, so the body of a request
 * that is refused anyway is never read.
 *
 * Unknown fields, a second file in one field and more parts than expected
 * are refused. A file above `maxFileBytes` is reported against its field.
 * Files stay in memory: at most one per field, each within the limit.
 */
export function multipartForm(options: MultipartOptions): RequestHandler {
  const textFields = new Set([
    ...(options.textFields ?? []),
    ...(options.jsonField ? [options.jsonField] : []),
  ]);
  const fileFields = new Set(options.fileFields);
  return async (req, _res, next) => {
    if (!req.is('multipart/form-data')) throw errors.unsupportedMediaType();
    const { fields, files } = await readMultipart(req, options, textFields, fileFields);

    if (options.jsonField !== undefined) {
      const raw = fields.get(options.jsonField);
      if (raw === undefined) throw errors.validation({ [options.jsonField]: 'Required' });
      try {
        req.body = JSON.parse(raw) as unknown;
      } catch {
        throw errors.malformedRequest();
      }
    } else {
      req.body = Object.fromEntries(fields);
    }
    req.uploads = files;
    next();
  };
}

function readMultipart(
  req: Request,
  options: MultipartOptions,
  textFields: ReadonlySet<string>,
  fileFields: ReadonlySet<string>,
): Promise<{ fields: Map<string, string>; files: UploadedFile[] }> {
  return new Promise((resolve, reject) => {
    let parser: busboy.Busboy;
    try {
      parser = busboy({
        headers: req.headers,
        defParamCharset: 'utf8',
        limits: {
          fieldSize: MAX_FIELD_BYTES,
          fields: textFields.size,
          files: fileFields.size,
          // busboy reports partsLimit when the count *reaches* the limit, so one
          // more is allowed here: only a part beyond the expected ones fails.
          parts: textFields.size + fileFields.size + 1,
          // busboy also reports `limit` when a file *reaches* fileSize, which refused
          // a file of exactly the advertised size (Phase 9 defect D-001). One byte
          // more is read, so only a file above the limit is refused.
          fileSize: options.maxFileBytes + 1,
        },
      });
    } catch {
      reject(errors.malformedRequest());
      return;
    }

    const fields = new Map<string, string>();
    const files: UploadedFile[] = [];
    // Fields whose file has started: a file is added to `files` only when its
    // stream closes, so a second part of the same field may arrive before that
    // (Phase 9 defect D-002).
    const fileFieldsSeen = new Set<string>();
    const fieldErrors: Record<string, string> = {};
    let failure: Error | undefined;
    let pendingFiles = 0;
    let finished = false;

    const fail = (error: Error) => {
      failure ??= error;
    };
    const settle = () => {
      if (!finished || pendingFiles > 0) return;
      if (failure) reject(failure);
      else if (Object.keys(fieldErrors).length > 0) reject(errors.validation(fieldErrors));
      else resolve({ fields, files });
    };

    parser.on('field', (name, value, info) => {
      if (!textFields.has(name) || fields.has(name)) {
        fail(errors.validation({ [name]: 'This field is not accepted' }));
        return;
      }
      if (info.valueTruncated) {
        fail(errors.payloadTooLarge());
        return;
      }
      fields.set(name, value);
    });

    parser.on('file', (name, stream, info) => {
      const known = fileFields.has(name) && !fileFieldsSeen.has(name);
      if (fileFields.has(name)) fileFieldsSeen.add(name);
      if (!known) {
        fieldErrors[name] = fileFields.has(name)
          ? 'Upload one file per document'
          : 'This file field is not accepted';
        stream.resume();
        return;
      }
      pendingFiles += 1;
      const chunks: Buffer[] = [];
      let tooLarge = false;
      stream.on('data', (chunk: Buffer) => {
        if (!tooLarge) chunks.push(chunk);
      });
      stream.on('limit', () => {
        tooLarge = true;
        chunks.length = 0;
        fieldErrors[name] = `The file is larger than ${formatMegabytes(options.maxFileBytes)}`;
      });
      stream.on('error', (error: Error) => {
        fail(error);
      });
      stream.on('close', () => {
        if (!tooLarge) {
          files.push({
            field: name,
            fileName: info.filename ?? '',
            declaredType: info.mimeType,
            content: Buffer.concat(chunks),
          });
        }
        pendingFiles -= 1;
        settle();
      });
    });

    parser.on('partsLimit', () => {
      fail(errors.payloadTooLarge());
    });
    parser.on('filesLimit', () => {
      fail(errors.payloadTooLarge());
    });
    parser.on('fieldsLimit', () => {
      fail(errors.payloadTooLarge());
    });
    parser.on('error', () => {
      fail(errors.malformedRequest());
      finished = true;
      pendingFiles = 0;
      settle();
    });
    parser.on('close', () => {
      finished = true;
      settle();
    });

    req.on('aborted', () => {
      fail(errors.malformedRequest());
    });
    req.pipe(parser);
  });
}

export function formatMegabytes(bytes: number): string {
  const megabytes = bytes / (1024 * 1024);
  return `${Number.isInteger(megabytes) ? String(megabytes) : megabytes.toFixed(1)} MB`;
}
