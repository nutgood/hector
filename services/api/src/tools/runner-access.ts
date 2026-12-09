import type { ToolResult } from '@hector/agent-core';
import { and, eq, isNull, runners, withUser } from '@hector/db';
import { type ApprovalRunner, RunnerMcpServer, type RunnerResult } from '@hector/protocol';
import { z } from 'zod';
import type { Deps } from '../deps';
import type { UserContext } from '../http/env';
import { BrokerError, type BrokerRequest, type RpcOptions } from '../runners/broker-client';
import { type ToolContext, toolError } from './registry';

export const RUNNER_ACCESS_DENIED = 'runner_access_denied';

export interface UsableRunner extends ApprovalRunner {
  ownerId: string;
  threadId: string | null;
  integrationId: string | null;
  capabilities: string[];
  allowedDirs: string[];
  mcpTools: RunnerMcpServer[];
}

const RunnerKind = z.enum(['personal', 'sandbox']);
const ReportedMcpTools = z.array(RunnerMcpServer).catch([]);

export async function findUsableRunner(deps: Deps, auth: UserContext, runnerId: string): Promise<UsableRunner | null> {
  const rows = await withUser(deps.db.app, auth, (tx) =>
    tx
      .select({
        id: runners.id,
        ownerId: runners.ownerId,
        threadId: runners.threadId,
        integrationId: runners.integrationId,
        name: runners.name,
        kind: runners.kind,
        capabilities: runners.capabilities,
        allowedDirs: runners.allowedDirs,
        mcpTools: runners.mcpTools,
      })
      .from(runners)
      .where(and(eq(runners.id, runnerId), isNull(runners.revokedAt)))
      .limit(1),
  );
  const row = rows[0];
  if (row === undefined || row.ownerId === null) return null;
  return {
    ...row,
    ownerId: row.ownerId,
    kind: RunnerKind.parse(row.kind),
    mcpTools: ReportedMcpTools.parse(row.mcpTools),
  };
}

function isUnavailable(error: unknown): boolean {
  return error instanceof BrokerError && error.code === 'runner_unavailable';
}

async function startSandbox(ctx: ToolContext, runner: UsableRunner): Promise<boolean> {
  const sandbox = ctx.deps.sandbox;
  if (runner.kind !== 'sandbox' || sandbox === undefined) return false;
  try {
    await sandbox.ensureRunning(runner.id, ctx.signal);
    return true;
  } catch (error) {
    ctx.deps.logger.warn({ err: error, runnerId: runner.id }, 'sandbox did not start');
    return false;
  }
}

export async function callRunner(
  ctx: ToolContext,
  runner: UsableRunner,
  request: BrokerRequest,
  opts: RpcOptions = {},
): Promise<RunnerResult | ToolResult> {
  if ((await findUsableRunner(ctx.deps, ctx.auth, runner.id)) === null) return toolError(RUNNER_ACCESS_DENIED);
  const rpc = () => ctx.deps.broker.rpc(runner.id, request, { ...opts, signal: ctx.signal });
  try {
    try {
      return await rpc();
    } catch (error) {
      if (!isUnavailable(error) || !(await startSandbox(ctx, runner))) throw error;
      return await rpc();
    }
  } catch (error) {
    if (error instanceof BrokerError) return toolError(error.code);
    throw error;
  }
}

export function isToolResult(value: RunnerResult | ToolResult): value is ToolResult {
  return 'isError' in value;
}
