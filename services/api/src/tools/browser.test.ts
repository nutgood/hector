import { describe, expect, test } from 'bun:test';
import { BrowserMcpTool, type RunnerMcpServer } from '@hector/protocol';
import { createToolNamer } from '../mcp/names';
import { runnerMcpTools } from '../mcp/runner-tools';
import { BROWSER_GUIDANCE, browserTools, TAKEOVER_TOOL, withBrowserGuidance } from './browser';
import { type Decision, decide, type Tier } from './policy';
import type { UsableRunner } from './runner-access';

const schema = { type: 'object', properties: {}, additionalProperties: false };
const reported = (names: string[]) => names.map((name) => ({ name, description: `${name} tool`, inputSchema: schema }));

function runner(overrides: Partial<UsableRunner> = {}): UsableRunner {
  return {
    id: '7c0d4e6a-35a1-4b8e-9b6f-0f5a2c1d9e01',
    name: 'mac-mini',
    kind: 'personal',
    ownerId: '3f1c2b7a-8d4e-4f6a-9b1c-2d3e4f5a6b70',
    threadId: null,
    integrationId: null,
    capabilities: ['shell', 'browser'],
    allowedDirs: ['/w'],
    mcpTools: [
      {
        server: 'browser',
        tools: reported([...BrowserMcpTool.options, 'browser_evaluate', 'browser_run_code_unsafe']),
      },
    ],
    ...overrides,
  };
}

describe('browser tool mapping', () => {
  const cases: Record<string, [Tier, string]> = {
    browser_navigate: [1, 'read'],
    browser_snapshot: [1, 'read'],
    browser_take_screenshot: [1, 'read'],
    browser_tabs: [1, 'read'],
    browser_navigate_back: [1, 'read'],
    browser_click: [2, 'interaction'],
    browser_type: [2, 'interaction'],
    browser_select_option: [2, 'interaction'],
    browser_press_key: [2, 'interaction'],
  };
  const tools = browserTools(runner());

  for (const [name, [tier, kind]] of Object.entries(cases)) {
    test(`${name} is a tier ${tier} ${kind} that taints the turn`, () => {
      const tool = tools.find((item) => item.spec.name === name);
      expect(tool?.tier).toBe(tier);
      expect(tool?.taints).toBe(true);
      expect(tool?.runner).toEqual({ id: runner().id, name: 'mac-mini', kind: 'personal' });
    });
  }

  test('exposes exactly the allowlist plus the takeover tool, without the mcp__ prefix', () => {
    expect(tools.map((tool) => tool.spec.name).sort()).toEqual([...BrowserMcpTool.options, TAKEOVER_TOOL].sort());
  });

  test('the takeover tool is tier 1 and does not taint', () => {
    const takeover = tools.find((tool) => tool.spec.name === TAKEOVER_TOOL);
    expect(takeover?.tier).toBe(1);
    expect(takeover?.taints).toBe(false);
    expect(takeover?.spec.inputSchema.safeParse({ reason: 'login on bank.example' }).success).toBe(true);
    expect(takeover?.spec.inputSchema.safeParse({ reason: '' }).success).toBe(false);
    expect(takeover?.spec.inputSchema.safeParse({ reason: 'x'.repeat(201) }).success).toBe(false);
  });

  const absent: Record<string, Partial<UsableRunner>> = {
    'the runner lacks the browser capability': { capabilities: ['shell', 'mcp'] },
    'the runner reported no browser tools': { mcpTools: [] },
    'the browser server reported an empty list': { mcpTools: [{ server: 'browser', tools: [] }] },
  };
  for (const [name, overrides] of Object.entries(absent)) {
    test(`no browser tools when ${name}`, () => {
      expect(browserTools(runner(overrides))).toEqual([]);
    });
  }

  test('the browser server never shows up as mcp__browser__ tools', () => {
    const servers: RunnerMcpServer[] = [
      { server: 'browser', tools: reported(['browser_navigate']) },
      { server: 'fixture', tools: reported(['echo']) },
    ];
    const names = runnerMcpTools(runner(), servers, { namer: createToolNamer(), trusted: new Set() }).map(
      (tool) => tool.spec.name,
    );
    expect(names).toEqual(['mcp__fixture__echo']);
  });
});

describe('browser tool policy', () => {
  type Row = [personal: Decision, personalBypass: Decision, sandbox: Decision];
  const cases: Record<string, [Tier, boolean, Row]> = {
    'a read in a clean turn': [1, false, ['allow', 'allow', 'allow']],
    'a read in a tainted turn': [1, true, ['allow', 'allow', 'allow']],
    'an interaction in a clean turn': [2, false, ['ask', 'allow', 'allow']],
    'an interaction in a tainted turn': [2, true, ['ask', 'allow', 'allow']],
  };
  for (const [name, [tier, tainted, [personal, personalBypass, sandbox]]] of Object.entries(cases)) {
    test(name, () => {
      const base = { tier, tainted, adminOverride: null };
      expect(decide({ ...base, runnerKind: 'personal', bypass: false })).toBe(personal);
      expect(decide({ ...base, runnerKind: 'personal', bypass: true })).toBe(personalBypass);
      expect(decide({ ...base, runnerKind: 'sandbox', bypass: false })).toBe(sandbox);
    });
  }

  test('admin overrides still apply to browser tools', () => {
    expect(decide({ tier: 1, tainted: false, adminOverride: 'deny', runnerKind: 'personal', bypass: true })).toBe(
      'deny',
    );
    expect(decide({ tier: 2, tainted: true, adminOverride: 'allow', runnerKind: 'personal', bypass: false })).toBe(
      'allow',
    );
  });
});

describe('browser guidance', () => {
  test('is appended only when the takeover tool is offered', () => {
    expect(withBrowserGuidance('base', browserTools(runner()))).toBe(`base\n\n${BROWSER_GUIDANCE}`);
    expect(withBrowserGuidance('base', [])).toBe('base');
    expect(BROWSER_GUIDANCE).toContain('browser_request_takeover');
    expect(BROWSER_GUIDANCE).toMatch(/login, 2FA or a CAPTCHA/);
  });
});
