import { posix } from 'node:path';
import type { ToolResult } from '@hector/agent-core';
import { BrowserCapability, type RunnerResult } from '@hector/protocol';
import { z } from 'zod';
import type { Deps } from '../deps';
import type { UserContext } from '../http/env';
import type { McpToolContext } from '../mcp/convert';
import { runnerMcpTools } from '../mcp/runner-tools';
import type { BrokerRequest } from '../runners/broker-client';
import { browserTools } from './browser';
import { type ToolContext, type ToolDefinition, toolError } from './registry';
import { callRunner, findUsableRunner, isToolResult, type UsableRunner } from './runner-access';

export const RUNNER_OUTPUT_CAP_BYTES = 256 * 1024;
const TRUNCATED_MARKER = '\n[output truncated]';

export interface RunnerBinding {
  runnerId: string | null;
  cwd: string | null;
}

const ExecValue = z.looseObject({ exitCode: z.number().int().nullable().optional() });
const FsPath = z.string().min(1).max(4096);

const shellInput = z.object({
  command: z.string().min(1).max(65_536),
  cwd: FsPath.optional(),
  timeoutSec: z.number().int().min(1).max(1800).optional(),
});
const pathInput = z.object({ path: FsPath });
const writeInput = pathInput.extend({ content: z.string().max(1024 * 1024), mode: z.enum(['replace', 'append']) });

export function resolvePath(base: string | null, path: string | undefined): string | null {
  if (path === undefined) return base;
  if (path.startsWith('/')) return posix.normalize(path);
  return base === null ? null : posix.resolve(base, path);
}

function createCapture() {
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();
  const streams = {
    stdout: { text: '', bytes: 0, truncated: false },
    stderr: { text: '', bytes: 0, truncated: false },
  };
  return {
    add(stream: 'stdout' | 'stderr', data: string): string {
      const state = streams[stream];
      if (state.truncated) return '';
      const bytes = encoder.encode(data);
      const remaining = RUNNER_OUTPUT_CAP_BYTES - state.bytes;
      if (bytes.length <= remaining) {
        state.text += data;
        state.bytes += bytes.length;
        return data;
      }
      const kept = decoder.decode(bytes.slice(0, remaining));
      state.text += kept + TRUNCATED_MARKER;
      state.bytes = RUNNER_OUTPUT_CAP_BYTES;
      state.truncated = true;
      return kept;
    },
    stdout: () => streams.stdout.text,
    stderr: () => streams.stderr.text,
    truncated: () => streams.stdout.truncated || streams.stderr.truncated,
  };
}

function runnerOutput(result: RunnerResult): ToolResult {
  if (!result.ok) return { output: { error: result.error.code, message: result.error.message }, isError: true };
  return { output: result.value, isError: false };
}

function shellTool(runner: UsableRunner, base: string | null): ToolDefinition {
  return {
    spec: {
      name: 'shell_run',
      description: `Run a shell command on the runner "${runner.name}". Returns exit code, stdout and stderr.`,
      inputSchema: shellInput,
    },
    tier: runner.kind === 'personal' ? 4 : 2,
    taints: false,
    runner: { id: runner.id, name: runner.name, kind: runner.kind },
    async execute(ctx, input) {
      const { command, cwd, timeoutSec } = shellInput.parse(input);
      const workdir = resolvePath(base, cwd);
      if (workdir === null) return toolError('No working directory: pass an absolute cwd');
      const capture = createCapture();
      const result = await callRunner(
        ctx,
        runner,
        { type: 'exec', command, cwd: workdir, timeoutMs: (timeoutSec ?? 120) * 1000 },
        {
          onChunk: (chunk) => {
            if (chunk.stream !== 'stdout' && chunk.stream !== 'stderr') return;
            const data = capture.add(chunk.stream, chunk.data);
            if (data !== '') ctx.emit({ type: 'tool-output', id: ctx.callId, stream: chunk.stream, data });
          },
        },
      );
      if (isToolResult(result)) return result;
      const streams = { stdout: capture.stdout(), stderr: capture.stderr(), truncated: capture.truncated() };
      if (!result.ok) {
        return { output: { error: result.error.code, message: result.error.message, ...streams }, isError: true };
      }
      const value = ExecValue.safeParse(result.value);
      return { output: { exitCode: value.success ? (value.data.exitCode ?? null) : null, ...streams }, isError: false };
    },
  };
}

async function runFs(
  ctx: ToolContext,
  runner: UsableRunner,
  base: string | null,
  rawPath: string,
  build: (path: string) => BrokerRequest,
): Promise<ToolResult> {
  const path = resolvePath(base, rawPath);
  if (path === null) return toolError('Relative path without a thread directory: pass an absolute path');
  const result = await callRunner(ctx, runner, build(path));
  return isToolResult(result) ? result : runnerOutput(result);
}

function fsTools(runner: UsableRunner, base: string | null): ToolDefinition[] {
  const owner = { id: runner.id, name: runner.name, kind: runner.kind };
  const on = `on the runner "${runner.name}". Relative paths resolve against the thread directory.`;
  return [
    {
      spec: { name: 'fs_read', description: `Read a text file ${on}`, inputSchema: pathInput },
      tier: 1,
      taints: runner.kind === 'personal',
      runner: owner,
      execute: (ctx, input) =>
        runFs(ctx, runner, base, pathInput.parse(input).path, (path) => ({ type: 'fs.read', path })),
    },
    {
      spec: { name: 'fs_write', description: `Replace or append to a file ${on}`, inputSchema: writeInput },
      tier: 2,
      taints: false,
      runner: owner,
      execute: (ctx, input) => {
        const { path, content, mode } = writeInput.parse(input);
        return runFs(ctx, runner, base, path, (resolved) => ({ type: 'fs.write', path: resolved, content, mode }));
      },
    },
    {
      spec: { name: 'fs_list', description: `List a directory ${on}`, inputSchema: pathInput },
      tier: 1,
      taints: false,
      runner: owner,
      execute: (ctx, input) =>
        runFs(ctx, runner, base, pathInput.parse(input).path, (path) => ({ type: 'fs.list', path })),
    },
  ];
}

// A shell on a personal runner could read every household member's browser profile, so only its owner gets one there.
function mayUseShell(runner: UsableRunner, auth: UserContext): boolean {
  if (runner.kind !== 'personal' || !runner.capabilities.includes(BrowserCapability.value)) return true;
  return runner.ownerId === auth.userId;
}

export async function loadRunnerTools(
  deps: Deps,
  auth: UserContext,
  binding: RunnerBinding,
  mcp: McpToolContext,
): Promise<ToolDefinition[]> {
  if (binding.runnerId === null) return [];
  const runner = await findUsableRunner(deps, auth, binding.runnerId);
  if (runner === null || runner.integrationId !== null) return [];
  const base = binding.cwd ?? runner.allowedDirs[0] ?? null;
  const tools: ToolDefinition[] = [];
  if (runner.capabilities.includes('shell') && mayUseShell(runner, auth)) tools.push(shellTool(runner, base));
  if (runner.capabilities.includes('fs')) tools.push(...fsTools(runner, base));
  if (runner.capabilities.includes('mcp')) tools.push(...runnerMcpTools(runner, runner.mcpTools, mcp));
  tools.push(...browserTools(runner));
  return tools;
}
