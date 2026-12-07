import { HttpError } from '@hector/core';
import type { Context } from 'hono';
import type { z } from 'zod';
import type { AppEnv } from './env';

function mediaTypeOf(contentType: string | undefined): string {
  return contentType?.split(';')[0]?.trim().toLowerCase() ?? '';
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw new HttpError(400, 'bad_request', 'Malformed JSON');
  }
}

export async function readJson<T extends z.ZodType>(c: Context<AppEnv>, schema: T): Promise<z.infer<T>> {
  if (mediaTypeOf(c.req.header('Content-Type')) !== 'application/json') {
    throw new HttpError(400, 'bad_request', 'Expected application/json');
  }
  const text = await c.req.text();
  return schema.parse(text === '' ? {} : parseJson(text));
}

export function readQuery<T extends z.ZodType>(c: Context<AppEnv>, schema: T): z.infer<T> {
  return schema.parse(c.req.query());
}
