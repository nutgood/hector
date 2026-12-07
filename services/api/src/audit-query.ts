import { HttpError } from '@hector/core';
import { auditEvents, desc, sql, type Tx } from '@hector/db';
import type { AuditEvent } from '@hector/protocol';

export interface AuditCursor {
  at: Date;
  id: string;
}

export interface AuditPageResult {
  items: AuditEvent[];
  nextCursor: string | null;
}

const base64urlPattern = /^[A-Za-z0-9_-]+$/;
const uuidPattern = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;

function invalidCursor(): never {
  throw new HttpError(400, 'validation_failed', 'Invalid cursor');
}

export function encodeCursor(at: Date, id: string): string {
  return Buffer.from(`${at.toISOString()}|${id}`, 'utf8').toString('base64url');
}

export function decodeCursor(raw: string): AuditCursor {
  if (!base64urlPattern.test(raw)) {
    invalidCursor();
  }
  const text = Buffer.from(raw, 'base64url').toString('utf8');
  const parts = text.split('|');
  if (parts.length !== 2) {
    invalidCursor();
  }
  const atRaw = parts[0];
  const idRaw = parts[1];
  if (atRaw === undefined || idRaw === undefined) {
    invalidCursor();
  }
  const at = new Date(atRaw);
  if (Number.isNaN(at.getTime()) || at.toISOString() !== atRaw) {
    invalidCursor();
  }
  if (!uuidPattern.test(idRaw)) {
    invalidCursor();
  }
  return { at, id: idRaw };
}

function toAuditEvent(row: typeof auditEvents.$inferSelect): AuditEvent {
  return {
    id: row.id,
    at: row.at.toISOString(),
    action: row.action,
    actorUserId: row.actorUserId,
    subjectUserId: row.subjectUserId,
    deviceId: row.deviceId,
    ip: row.ip,
    userAgent: row.userAgent,
    notify: row.notify,
    data: row.data,
  };
}

export async function listAuditEvents(
  tx: Tx,
  input: { cursor: string | undefined; limit: number },
): Promise<AuditPageResult> {
  const cursor = input.cursor === undefined ? null : decodeCursor(input.cursor);
  const where =
    cursor === null
      ? undefined
      : sql`(${auditEvents.at}, ${auditEvents.id}) < (${cursor.at.toISOString()}::timestamptz, ${cursor.id}::uuid)`;
  const rows = await tx
    .select()
    .from(auditEvents)
    .where(where)
    .orderBy(desc(auditEvents.at), desc(auditEvents.id))
    .limit(input.limit + 1);
  const hasMore = rows.length > input.limit;
  const pageRows = hasMore ? rows.slice(0, input.limit) : rows;
  const last = pageRows[pageRows.length - 1];
  return {
    items: pageRows.map(toAuditEvent),
    nextCursor: hasMore && last !== undefined ? encodeCursor(last.at, last.id) : null,
  };
}
