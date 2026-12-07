import { parseArgs } from 'node:util';
import type { Clock, Config, Logger } from '@hector/core';
import type { Db } from '@hector/db';
import { CreateInviteRequest } from '@hector/protocol';
import { createCliInvite } from '../admin/store';
import { createAuditWriter } from '../audit';

export interface AdminCommandDeps {
  config: Config;
  db: Db;
  clock: Clock;
  logger: Logger;
  out: (line: string) => void;
  err: (line: string) => void;
}

const usage =
  'usage: hector-server admin invite --name <name> [--email <email>] [--role admin|member] [--ttl-hours 1..24]';

const options = {
  name: { type: 'string' },
  email: { type: 'string' },
  role: { type: 'string' },
  'ttl-hours': { type: 'string' },
} as const;

export async function runAdminCommand(argv: string[], deps: AdminCommandDeps): Promise<number> {
  const [subcommand, ...rest] = argv;
  if (subcommand !== 'invite') {
    deps.err(usage);
    return 2;
  }

  let values: Record<string, string | undefined>;
  try {
    const parsed = parseArgs({ args: rest, options, strict: true });
    values = parsed.values;
  } catch {
    deps.err(usage);
    return 2;
  }

  const input: Record<string, unknown> = { role: values.role ?? 'member' };
  if (values.name !== undefined) {
    input.name = values.name;
  }
  if (values.email !== undefined) {
    input.email = values.email;
  }
  const ttlRaw = values['ttl-hours'];
  if (ttlRaw !== undefined) {
    input.ttlHours = Number(ttlRaw);
  }

  const parsedRequest = CreateInviteRequest.safeParse(input);
  if (!parsedRequest.success) {
    deps.err(parsedRequest.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; '));
    return 2;
  }

  const request = parsedRequest.data;
  const { inviteId, token } = await createCliInvite(deps.db, {
    name: request.name,
    email: request.email ?? null,
    role: request.role,
    ttlHours: request.ttlHours,
    now: deps.clock.now(),
  });
  const audit = createAuditWriter(deps.db, deps.clock, deps.logger);
  await audit.write({
    action: 'invite.created',
    actorUserId: null,
    data: { inviteId, role: request.role, via: 'cli' },
  });
  deps.out(`${deps.config.publicUrl}/invite#${token}`);
  return 0;
}
