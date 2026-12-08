import type { Clock, Logger } from '@hector/core';
import { auditEvents, type Db } from '@hector/db';

export type AuditAction =
  | 'auth.session_created'
  | 'auth.login_failed'
  | 'auth.passkey_added'
  | 'auth.passkey_removed'
  | 'auth.passkey_renamed'
  | 'auth.recovery_used'
  | 'auth.recovery_failed'
  | 'auth.recovery_regenerated'
  | 'auth.refresh_reused'
  | 'auth.logout'
  | 'auth.native_code_created'
  | 'session.revoked'
  | 'invite.created'
  | 'invite.redeemed'
  | 'invite.revoked'
  | 'user.disabled'
  | 'user.enabled'
  | 'admin.signout_all'
  | 'provider.created'
  | 'provider.updated'
  | 'provider.deleted'
  | 'provider.models_refreshed'
  | 'provider.config_synced'
  | 'runner.paired'
  | 'runner.revoked'
  | 'secret.store'
  | 'secret.rotate'
  | 'secret.update'
  | 'secret.revoke'
  | 'secret.use'
  | 'integration.install'
  | 'integration.uninstall'
  | 'integration.publish'
  | 'pursuits.pause'
  | 'pursuits.resume';

export interface AuditEventInput {
  action: AuditAction;
  actorUserId?: string | null;
  subjectUserId?: string | null;
  deviceId?: string | null;
  ip?: string | null;
  userAgent?: string | null;
  notify?: boolean;
  data?: Record<string, unknown>;
}

export interface AuditWriter {
  write(event: AuditEventInput): Promise<void>;
}

const sensitiveKeyPattern = /token|code|challenge|publickey|secret|password|cookie/i;
const userAgentLimit = 512;

export function createAuditWriter(db: Db, clock: Clock, logger: Logger): AuditWriter {
  return {
    async write(event) {
      try {
        const removedKeys: string[] = [];
        const data = sanitizeObject(event.data ?? {}, removedKeys);
        if (removedKeys.length > 0) {
          logger.warn({ action: event.action, removedKeys }, 'audit data keys removed');
        }
        await db.insert(auditEvents).values({
          at: clock.now(),
          action: event.action,
          actorUserId: event.actorUserId ?? null,
          subjectUserId: event.subjectUserId ?? null,
          deviceId: event.deviceId ?? null,
          ip: event.ip ?? null,
          userAgent: event.userAgent?.slice(0, userAgentLimit) ?? null,
          notify: event.notify ?? false,
          data,
        });
      } catch (err) {
        logger.error({ err, action: event.action }, 'audit write failed');
      }
    },
  };
}

function sanitizeObject(value: Record<string, unknown>, removedKeys: string[]): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (sensitiveKeyPattern.test(key)) {
      removedKeys.push(key);
      continue;
    }
    result[key] = sanitizeValue(entry, removedKeys);
  }
  return result;
}

function sanitizeValue(value: unknown, removedKeys: string[]): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeValue(item, removedKeys));
  }
  if (typeof value === 'object' && value !== null) {
    return sanitizeObject(value as Record<string, unknown>, removedKeys);
  }
  return value;
}
