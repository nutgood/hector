import { HttpError } from '@hector/core';
import type { Context } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import { ZodError } from 'zod';
import type { AppEnv } from './env';

interface ErrorBody {
  error: {
    code: string;
    message: string;
    requestId: string;
    details?: unknown;
  };
}

function requestIdOf(c: Context<AppEnv>): string {
  const requestId = c.var.requestId;
  return typeof requestId === 'string' ? requestId : '';
}

function errorResponse(
  c: Context<AppEnv>,
  status: number,
  body: ErrorBody,
  headers?: Record<string, string>,
): Response {
  return c.body(JSON.stringify(body), status as ContentfulStatusCode, {
    'content-type': 'application/json',
    ...headers,
  });
}

export function errorHandler(err: Error, c: Context<AppEnv>): Response {
  const requestId = requestIdOf(c);
  if (err instanceof HttpError) {
    const details = err.details === undefined ? {} : { details: err.details };
    return errorResponse(
      c,
      err.status,
      { error: { code: err.code, message: err.message, requestId, ...details } },
      err.headers,
    );
  }
  if (err instanceof ZodError) {
    return errorResponse(c, 400, {
      error: {
        code: 'validation_failed',
        message: 'Request validation failed',
        requestId,
        details: err.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })),
      },
    });
  }
  c.var.logger.error({ err }, 'unhandled error');
  return errorResponse(c, 500, { error: { code: 'internal', message: 'Internal server error', requestId } });
}

export function notFoundHandler(c: Context<AppEnv>): Response {
  return errorResponse(c, 404, { error: { code: 'not_found', message: 'Not found', requestId: requestIdOf(c) } });
}
