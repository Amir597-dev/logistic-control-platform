import type { ApiErrorBody } from '@lcs/contracts';
import type { ErrorRequestHandler, RequestHandler } from 'express';

import { AppError, errors } from '../../lib/errors.js';
import type { Logger } from '../../lib/logger.js';
import { Prisma } from '../../lib/prisma.js';

export function notFoundHandler(): RequestHandler {
  return () => {
    throw errors.notFound();
  };
}

/**
 * Central error mapping (spec section 7.2). Known failures become stable codes
 * with safe messages. Unexpected failures are logged once with the stack and
 * request id; the browser only receives INTERNAL_ERROR and the request id.
 */
export function errorHandler(logger: Logger): ErrorRequestHandler {
  return (error: unknown, req, res, next) => {
    if (res.headersSent) {
      next(error);
      return;
    }

    const appError = toAppError(error);
    if (appError.status >= 500) {
      logger.error(
        { err: appError.cause ?? error, requestId: req.requestId, code: appError.code },
        'Request failed with an unexpected error',
      );
    }

    if (appError.headers) {
      for (const [name, value] of Object.entries(appError.headers)) res.setHeader(name, value);
    }

    const body: ApiErrorBody = {
      error: {
        code: appError.code,
        message: appError.message,
        ...(appError.fields ? { fields: { ...appError.fields } } : {}),
        requestId: req.requestId,
      },
    };
    res.status(appError.status).json(body);
  };
}

export function toAppError(error: unknown): AppError {
  if (error instanceof AppError) return error;

  const bodyParserType = bodyParserErrorType(error);
  if (bodyParserType === 'entity.parse.failed') return errors.malformedRequest();
  if (bodyParserType === 'entity.too.large') return errors.payloadTooLarge();
  if (bodyParserType === 'encoding.unsupported' || bodyParserType === 'charset.unsupported') {
    return errors.unsupportedMediaType();
  }

  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    switch (error.code) {
      case 'P2002':
        return errors.conflict('A record with the same unique value already exists');
      case 'P2025':
        return errors.notFound();
      case 'P2034':
        return errors.conflict('The request conflicted with another change. Try again');
      // Database unreachable, timed out or closed the connection.
      case 'P1001':
      case 'P1002':
      case 'P1008':
      case 'P1017':
      case 'P2024':
        return errors.serviceUnavailable(error);
      default:
        return errors.internal(error);
    }
  }
  if (error instanceof Prisma.PrismaClientInitializationError) {
    return errors.serviceUnavailable(error);
  }

  return errors.internal(error);
}

function bodyParserErrorType(error: unknown): string | undefined {
  if (typeof error === 'object' && error !== null && 'type' in error) {
    const { type } = error;
    return typeof type === 'string' ? type : undefined;
  }
  return undefined;
}
