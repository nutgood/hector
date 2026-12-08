import {
  ApprovalReason,
  BrowserCapability,
  BrowserMcpServer,
  type BrowserMcpTool,
  isBrowserMcpTool,
  type RunnerMcpServer,
} from '@hector/protocol';
import { z } from 'zod';
import { mcpToolResult, mcpToolSpec } from '../mcp/convert';
import { requestApproval } from './approvals';
import type { Tier } from './policy';
import { type ToolDefinition, toolError } from './registry';
import { callRunner, isToolResult, type UsableRunner } from './runner-access';

export const TAKEOVER_TOOL = 'browser_request_takeover';
export const TAKEOVER_FINISHED = 'user finished; continue';
export const TAKEOVER_CANCELLED = 'user cancelled';

export const BROWSER_TOOL_TIERS: Record<BrowserMcpTool, Tier> = {
  browser_navigate: 1,
  browser_snapshot: 1,
  browser_take_screenshot: 1,
  browser_tabs: 1,
  browser_navigate_back: 1,
  browser_click: 2,
  browser_type: 2,
  browser_select_option: 2,
  browser_press_key: 2,
};

export const BROWSER_GUIDANCE =
  'The browser_* tools drive a dedicated browser on the runner. Call browser_snapshot to read the page. Whenever a page needs a login, 2FA or a CAPTCHA, call browser_request_takeover with a short reason and wait for the user instead of guessing credentials.';

const takeoverInput = z.object({ reason: ApprovalReason });

function reportedBrowserTools(servers: RunnerMcpServer[]) {
  return servers.find((entry) => entry.server === BrowserMcpServer.value)?.tools ?? [];
}

function takeoverTool(runner: UsableRunner): ToolDefinition {
  return {
    spec: {
      name: TAKEOVER_TOOL,
      description:
        'Ask the user to take over the browser (login, 2FA, CAPTCHA). Waits until the user is done or cancels.',
      inputSchema: takeoverInput,
    },
    tier: 1,
    taints: false,
    runner: { id: runner.id, name: runner.name, kind: runner.kind },
    async execute(ctx, input) {
      const { reason } = takeoverInput.parse(input);
      const outcome = await requestApproval(
        ctx.deps,
        ctx.auth,
        {
          threadId: ctx.threadId,
          messageId: ctx.messageId,
          kind: 'takeover',
          reason,
          tool: TAKEOVER_TOOL,
          input: { reason },
          tier: 1,
          tainted: ctx.tainted,
          runner: { id: runner.id, name: runner.name, kind: runner.kind },
        },
        ctx,
      );
      if (outcome === 'cancelled') return toolError('cancelled');
      if (outcome === 'approved') return { output: TAKEOVER_FINISHED, isError: false };
      return { output: TAKEOVER_CANCELLED, isError: true };
    },
  };
}

export function browserTools(runner: UsableRunner): ToolDefinition[] {
  if (!runner.capabilities.includes(BrowserCapability.value)) return [];
  const reported = reportedBrowserTools(runner.mcpTools);
  if (reported.length === 0) return [];
  const owner = { id: runner.id, name: runner.name, kind: runner.kind };
  const tools = reported.flatMap((tool): ToolDefinition[] => {
    const name = tool.name;
    if (!isBrowserMcpTool(name)) return [];
    return [
      {
        spec: mcpToolSpec(name, BrowserMcpServer.value, tool),
        tier: BROWSER_TOOL_TIERS[name],
        taints: true,
        runner: owner,
        async execute(ctx, input) {
          const result = await callRunner(ctx, runner, {
            type: 'mcp.call',
            server: BrowserMcpServer.value,
            tool: name,
            input,
            userId: ctx.auth.userId,
          });
          if (isToolResult(result)) return result;
          if (!result.ok) return { output: { error: result.error.code, message: result.error.message }, isError: true };
          return mcpToolResult(result.value, { keepImages: true });
        },
      },
    ];
  });
  return [...tools, takeoverTool(runner)];
}

export function withBrowserGuidance(system: string, definitions: ToolDefinition[]): string {
  return definitions.some((definition) => definition.spec.name === TAKEOVER_TOOL)
    ? `${system}\n\n${BROWSER_GUIDANCE}`
    : system;
}
