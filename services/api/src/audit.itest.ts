import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { createLogger, FakeClock, type Logger } from '@hector/core';
import { auditEvents, createDb, sql, users, withUser } from '@hector/db';
import { createTestDatabase, type TestDatabase } from '@hector/db/testing';
import { createAuditWriter } from './audit';

let database: TestDatabase;

beforeAll(async () => {
  database = await createTestDatabase();
});

afterAll(async () => {
  await database.close();
});

const clock = new FakeClock('2026-06-01T00:00:00.000Z');

type LogCapture = { logger: Logger; lines: string[] };

function captureLogger(): LogCapture {
  const lines: string[] = [];
  const logger = createLogger({ logLevel: 'info', logFormat: 'json' }, { write: (line) => lines.push(line) });
  return { logger, lines };
}

type AuditRow = {
  id: string;
  at: string;
  action: string;
  actor_user_id: string | null;
  subject_user_id: string | null;
  device_id: string | null;
  ip: string | null;
  user_agent: string | null;
  notify: boolean;
  data: Record<string, unknown>;
};

async function allAuditRows(): Promise<AuditRow[]> {
  return await database.auth.execute<AuditRow>(sql`select * from audit_events`);
}

async function rowByIp(ip: string): Promise<AuditRow> {
  const rows = (await allAuditRows()).filter((row) => row.ip === ip);
  expect(rows.length).toBe(1);
  const row = rows.at(0);
  if (row === undefined) {
    throw new Error(`no audit row for ip ${ip}`);
  }
  return row;
}

async function createUser(role: 'admin' | 'member'): Promise<string> {
  const inserted = await database.auth
    .insert(users)
    .values({ displayName: `user-${crypto.randomUUID()}`, role })
    .returning({ id: users.id });
  const row = inserted.at(0);
  if (row === undefined) {
    throw new Error('user insert returned no row');
  }
  return row.id;
}

function silentWriter() {
  return createAuditWriter(database.auth, clock, captureLogger().logger);
}

describe('audit writer', () => {
  test('writes a row with every field mapped', async () => {
    const actor = await createUser('member');
    const subject = await createUser('member');
    const deviceId = crypto.randomUUID();
    await silentWriter().write({
      action: 'auth.session_created',
      actorUserId: actor,
      subjectUserId: subject,
      deviceId,
      ip: '203.0.113.1',
      userAgent: 'Test-Agent/1.0',
      notify: true,
      data: { reason: 'login', nested: { ok: true } },
    });
    const row = await rowByIp('203.0.113.1');
    expect(row.action).toBe('auth.session_created');
    expect(row.actor_user_id).toBe(actor);
    expect(row.subject_user_id).toBe(subject);
    expect(row.device_id).toBe(deviceId);
    expect(row.user_agent).toBe('Test-Agent/1.0');
    expect(row.notify).toBe(true);
    expect(row.data).toEqual({ reason: 'login', nested: { ok: true } });
    expect(new Date(row.at).getTime()).toBe(clock.now().getTime());
  });

  test('applies defaults: notify false and data empty object', async () => {
    await silentWriter().write({ action: 'auth.logout' });
    const rows = (await allAuditRows()).filter((row) => row.action === 'auth.logout');
    expect(rows.length).toBe(1);
    const row = rows.at(0);
    if (row === undefined) {
      throw new Error('no logout audit row');
    }
    expect(row.notify).toBe(false);
    expect(row.data).toEqual({});
    expect(row.actor_user_id).toBeNull();
    expect(row.subject_user_id).toBeNull();
    expect(row.device_id).toBeNull();
    expect(row.ip).toBeNull();
    expect(row.user_agent).toBeNull();
  });

  test('truncates userAgent to 512 characters', async () => {
    await silentWriter().write({ action: 'auth.login_failed', ip: '203.0.113.2', userAgent: 'u'.repeat(600) });
    const row = await rowByIp('203.0.113.2');
    expect(row.user_agent).toBe('u'.repeat(512));
  });

  test('strips sensitive keys recursively and warns without values', async () => {
    const { logger, lines } = captureLogger();
    const writer = createAuditWriter(database.auth, clock, logger);
    await writer.write({
      action: 'auth.passkey_added',
      ip: '203.0.113.3',
      data: {
        keep: 'first',
        token: 'hct_a_supersecretvalue',
        code: '0000-0000-0000-0000',
        cookie: 'sid',
        nested: { challenge: 'chal-value-97', publicKey: 'pk', kept: { secret: 'shh-value-98' } },
        items: [{ password: 'hunter2', ok: true }, 'plain'],
      },
    });
    const row = await rowByIp('203.0.113.3');
    expect(row.data).toEqual({ keep: 'first', nested: { kept: {} }, items: [{ ok: true }, 'plain'] });
    const warnLines = lines.filter((line) => line.includes('audit data keys removed'));
    expect(warnLines.length).toBe(1);
    const warnLine = warnLines.at(0);
    if (warnLine === undefined) {
      throw new Error('no warn line');
    }
    const payload = JSON.parse(warnLine) as { msg: string; action: string; removedKeys: string[] };
    expect(payload.msg).toBe('audit data keys removed');
    expect(payload.action).toBe('auth.passkey_added');
    expect([...payload.removedKeys].sort()).toEqual(
      ['challenge', 'code', 'cookie', 'password', 'publicKey', 'secret', 'token'].sort(),
    );
    const joined = lines.join('\n');
    expect(joined).not.toContain('hct_a_supersecretvalue');
    expect(joined).not.toContain('hunter2');
    expect(joined).not.toContain('shh-value-98');
    expect(joined).not.toContain('chal-value-97');
  });

  test('swallows an FK-violating insert and logs the error', async () => {
    const { logger, lines } = captureLogger();
    const writer = createAuditWriter(database.auth, clock, logger);
    await writer.write({ action: 'auth.login_failed', ip: '203.0.113.4', actorUserId: crypto.randomUUID() });
    const errorLines = lines.filter((line) => line.includes('audit write failed'));
    expect(errorLines.length).toBe(1);
    const errorLine = errorLines.at(0);
    if (errorLine === undefined) {
      throw new Error('no error line');
    }
    expect((JSON.parse(errorLine) as { msg: string }).msg).toBe('audit write failed');
    expect((await allAuditRows()).some((row) => row.ip === '203.0.113.4')).toBe(false);
  });

  test('swallows failures on a closed pool', async () => {
    const closed = createDb(database.authUrl, 1);
    await closed.close();
    const { logger, lines } = captureLogger();
    const writer = createAuditWriter(closed.db, clock, logger);
    await writer.write({ action: 'auth.logout', ip: '203.0.113.5' });
    expect(lines.some((line) => line.includes('audit write failed'))).toBe(true);
  });

  test('the app pool sees rows only for the actor, subject or an admin', async () => {
    const actor = await createUser('member');
    const subject = await createUser('member');
    const unrelated = await createUser('member');
    const admin = await createUser('admin');
    const writer = silentWriter();
    await writer.write({ action: 'user.enabled', actorUserId: actor, ip: '203.0.113.10' });
    await writer.write({ action: 'user.disabled', subjectUserId: subject, ip: '203.0.113.11' });
    await writer.write({ action: 'admin.signout_all', actorUserId: unrelated, ip: '203.0.113.12' });

    const seenBy = (userId: string, role: 'admin' | 'member') =>
      withUser(database.app, { userId, role }, (tx) => tx.select().from(auditEvents));

    const actorRows = await seenBy(actor, 'member');
    expect(actorRows.map((row) => row.action).includes('user.enabled')).toBe(true);
    expect(actorRows.every((row) => row.actorUserId === actor || row.subjectUserId === actor)).toBe(true);

    const subjectRows = await seenBy(subject, 'member');
    expect(subjectRows.map((row) => row.action)).toEqual(['user.disabled']);

    const unrelatedRows = await seenBy(unrelated, 'member');
    expect(unrelatedRows.length).toBe(1);
    expect(unrelatedRows.at(0)?.action).toBe('admin.signout_all');

    const adminRows = await seenBy(admin, 'admin');
    const adminActions = new Set(adminRows.map((row) => row.action));
    expect(adminActions.has('user.enabled')).toBe(true);
    expect(adminActions.has('user.disabled')).toBe(true);
    expect(adminActions.has('admin.signout_all')).toBe(true);
    expect(adminRows.length).toBe((await allAuditRows()).length);
  });
});
