import { HttpError } from '@hector/core';
import { attachments, eq, withUser } from '@hector/db';
import { AttachmentResponse, IdParam } from '@hector/protocol';
import { Hono } from 'hono';
import { requireSession } from '../auth/require-session';
import type { Deps } from '../deps';
import type { AppEnv } from '../http/env';
import { defineRoutes } from '../openapi/route-spec';

export const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;
export const ATTACHMENT_UPLOAD_PATH = '/api/v1/attachments';
export const ATTACHMENT_UPLOAD_BODY_LIMIT_BYTES = MAX_ATTACHMENT_BYTES + 1024 * 1024;

export const attachmentsRouteSpecs = defineRoutes([
  {
    method: 'post',
    path: ATTACHMENT_UPLOAD_PATH,
    operationId: 'attachmentsUpload',
    summary: 'Upload one attachment as multipart form data',
    tag: 'chat',
    auth: 'session',
    responses: { 201: { description: 'The stored attachment', schema: AttachmentResponse } },
    errors: [400, 401, 413],
  },
  {
    method: 'get',
    path: '/api/v1/attachments/:id',
    operationId: 'attachmentsDownload',
    summary: 'Download the raw bytes of an attachment',
    tag: 'chat',
    auth: 'session',
    request: { params: IdParam },
    responses: { 200: { description: 'The stored bytes with the stored media type' } },
    errors: [401, 404],
  },
]);

function baseMediaType(raw: string): string {
  return raw.split(';')[0]?.trim().toLowerCase() ?? '';
}

function isAllowedMediaType(mediaType: string): boolean {
  return mediaType.startsWith('image/') || mediaType.startsWith('text/') || mediaType === 'application/pdf';
}

function disposition(name: string): string {
  return `attachment; filename*=UTF-8''${encodeURIComponent(name)}`;
}

export function attachmentsRoutes(deps: Deps): Hono<AppEnv> {
  const routes = new Hono<AppEnv>();

  routes.use('/api/v1/attachments', requireSession(deps));
  routes.use('/api/v1/attachments/*', requireSession(deps));

  routes.post(ATTACHMENT_UPLOAD_PATH, async (c) => {
    const auth = c.var.auth;
    if (auth === undefined) {
      throw new HttpError(401, 'unauthorized', 'Authentication required');
    }
    const fields = await c.req.parseBody();
    const file = fields.file;
    if (!(file instanceof File)) {
      throw new HttpError(400, 'bad_request', 'Expected one multipart file field named file');
    }
    const mediaType = baseMediaType(file.type);
    if (!isAllowedMediaType(mediaType)) {
      throw new HttpError(400, 'bad_request', 'Only image, text and PDF attachments are allowed');
    }
    if (file.size > MAX_ATTACHMENT_BYTES) {
      throw new HttpError(413, 'payload_too_large', 'Attachment exceeds 10 MiB');
    }
    const data = new Uint8Array(await file.arrayBuffer());
    const rows = await withUser(deps.db.app, { userId: auth.userId, role: auth.role }, (tx) =>
      tx
        .insert(attachments)
        .values({
          userId: auth.userId,
          name: file.name === '' ? 'attachment' : file.name,
          mediaType,
          size: file.size,
          data,
        })
        .returning({
          id: attachments.id,
          name: attachments.name,
          mediaType: attachments.mediaType,
          size: attachments.size,
        }),
    );
    const row = rows[0];
    if (row === undefined) {
      throw new HttpError(500, 'internal', 'Attachment insert returned no row');
    }
    return c.json(AttachmentResponse.parse({ attachment: row }), 201);
  });

  routes.get('/api/v1/attachments/:id', async (c) => {
    const auth = c.var.auth;
    if (auth === undefined) {
      throw new HttpError(401, 'unauthorized', 'Authentication required');
    }
    const { id } = IdParam.parse(c.req.param());
    const rows = await withUser(deps.db.app, { userId: auth.userId, role: auth.role }, (tx) =>
      tx
        .select({ name: attachments.name, mediaType: attachments.mediaType, data: attachments.data })
        .from(attachments)
        .where(eq(attachments.id, id))
        .limit(1),
    );
    const row = rows[0];
    if (row === undefined) {
      throw new HttpError(404, 'not_found', 'Attachment not found');
    }
    return c.body(new Uint8Array(row.data), 200, {
      'Content-Type': row.mediaType,
      'Content-Disposition': disposition(row.name),
      'X-Content-Type-Options': 'nosniff',
    });
  });

  return routes;
}
