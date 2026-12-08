import { afterAll, beforeAll, expect, test } from 'bun:test';
import { existsSync } from 'node:fs';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ensureChromium, startTestSite, type TestSite } from '../test-fixtures/browser-site';
import { type BrowserHost, createBrowserHost, playwrightMcpLauncher } from './browser';
import type { Outcome } from './outcome';

const TIMEOUT_MS = 120_000;
const ALICE = '3f1c2b7a-8d4e-4f6a-9b1c-2d3e4f5a6b70';
const BOB = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c60';

let root: string;
let site: TestSite;
const hosts: BrowserHost[] = [];

function startHost(idleMs?: number): { host: BrowserHost; dir: string } {
  const dir = join(root, `host-${hosts.length}`);
  const host = createBrowserHost({
    root: dir,
    launch: { headless: true, systemChrome: false },
    launcher: playwrightMcpLauncher(),
    processEnv: process.env,
    log: () => undefined,
    trustedOrigins: [site.origin],
    ...(idleMs === undefined ? {} : { idleMs }),
  });
  hosts.push(host);
  return { host, dir };
}

function textOf(outcome: Outcome): string {
  if (!outcome.ok) throw new Error(`browser call failed: ${outcome.error.code} ${outcome.error.message}`);
  const value = outcome.value as { content?: { type: string; text?: string }[]; isError?: boolean };
  if (value.isError === true) throw new Error(`browser tool error: ${JSON.stringify(value.content)}`);
  return (value.content ?? []).map((part) => part.text ?? '').join('\n');
}

async function call(host: BrowserHost, userId: string, tool: string, input: unknown = {}): Promise<string> {
  return textOf(await host.call(userId, tool, input, new AbortController().signal));
}

async function refusal(host: BrowserHost, tool: string, input: unknown): Promise<string | undefined> {
  const outcome = await host.call(ALICE, tool, input, new AbortController().signal);
  return outcome.ok ? undefined : outcome.error.code;
}

async function cdpAnswers(port: number): Promise<boolean> {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/json/version`);
    return res.ok;
  } catch {
    return false;
  }
}

async function eventually(check: () => boolean | Promise<boolean>, timeoutMs = 15_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error('condition did not hold in time');
    await Bun.sleep(50);
  }
}

beforeAll(async () => {
  await ensureChromium();
  root = await realpath(await mkdtemp(join(tmpdir(), 'hector-browser-')));
  site = startTestSite();
}, TIMEOUT_MS);

afterAll(async () => {
  await Promise.all(hosts.map((host) => host.stop()));
  site.stop();
  await rm(root, { recursive: true, force: true });
}, TIMEOUT_MS);

test(
  'the probe lists only the allowlisted browser tools',
  async () => {
    const tools = await startHost().host.probe();
    expect(tools.map((tool) => tool.name).sort()).toEqual([
      'browser_click',
      'browser_navigate',
      'browser_navigate_back',
      'browser_press_key',
      'browser_select_option',
      'browser_snapshot',
      'browser_tabs',
      'browser_take_screenshot',
      'browser_type',
    ]);
  },
  TIMEOUT_MS,
);

test(
  'a user instance launches headless, snapshots, clicks and types on a local page',
  async () => {
    const { host, dir } = startHost();
    await call(host, ALICE, 'browser_navigate', { url: site.url() });
    expect(await call(host, ALICE, 'browser_snapshot')).toContain('Test page');

    await call(host, ALICE, 'browser_click', { element: 'Press button', target: '#press' });
    expect(await call(host, ALICE, 'browser_snapshot')).toContain('button was clicked');

    await call(host, ALICE, 'browser_type', { element: 'Name field', target: '#name', text: 'Ada' });
    expect(await call(host, ALICE, 'browser_snapshot')).toContain('typed Ada');

    const [instance] = host.instances();
    expect(instance).toMatchObject({ userId: ALICE, profileDir: join(dir, ALICE) });
    expect(await cdpAnswers(instance?.cdpPort ?? 0)).toBe(true);

    await host.stop();
    expect(host.instances()).toEqual([]);
    await eventually(async () => !(await cdpAnswers(instance?.cdpPort ?? 0)));
  },
  TIMEOUT_MS,
);

test(
  'profiles are isolated per user: a cookie set as one user is not visible to another',
  async () => {
    const { host, dir } = startHost();
    await call(host, ALICE, 'browser_navigate', { url: site.url('/set?who=alice') });
    await call(host, BOB, 'browser_navigate', { url: site.url('/whoami') });
    expect(await call(host, BOB, 'browser_snapshot')).toContain('cookie is none');
    await call(host, ALICE, 'browser_navigate', { url: site.url('/whoami') });
    expect(await call(host, ALICE, 'browser_snapshot')).toContain('cookie is alice');

    const instances = host.instances().sort((a, b) => a.userId.localeCompare(b.userId));
    expect(instances.map((instance) => instance.profileDir)).toEqual([join(dir, ALICE), join(dir, BOB)]);
    expect(instances[0]?.cdpPort).not.toBe(instances[1]?.cdpPort);
  },
  TIMEOUT_MS,
);

test(
  'an idle instance shuts down and the next call relaunches it with the same profile',
  async () => {
    const { host } = startHost(300);
    await call(host, ALICE, 'browser_navigate', { url: site.url('/set?who=persisted') });
    const first = host.instances()[0]?.cdpPort ?? 0;
    await eventually(() => host.instances().length === 0);
    await eventually(async () => !(await cdpAnswers(first)));

    await call(host, ALICE, 'browser_navigate', { url: site.url('/whoami') });
    expect(await call(host, ALICE, 'browser_snapshot')).toContain('cookie is persisted');
  },
  TIMEOUT_MS,
);

test(
  'calls with an invalid user or a tool outside the allowlist are refused before launching',
  async () => {
    const { host } = startHost();
    const signal = new AbortController().signal;
    expect(await host.call('../escape', 'browser_snapshot', {}, signal)).toMatchObject({
      ok: false,
      error: { code: 'invalid_request' },
    });
    expect(await host.call(ALICE, 'browser_evaluate', { function: '() => 1' }, signal)).toMatchObject({
      ok: false,
      error: { code: 'mcp_unknown_tool' },
    });
    expect(host.instances()).toEqual([]);
  },
  TIMEOUT_MS,
);

test(
  'explicit file names stay inside the user output dir and never reach another profile',
  async () => {
    const { host, dir } = startHost();
    await call(host, BOB, 'browser_navigate', { url: site.url('/') });
    await call(host, ALICE, 'browser_navigate', { url: site.url('/') });
    for (const filename of [`../../${BOB}/escaped.md`, `${BOB}/nested.md`]) {
      await host.call(ALICE, 'browser_snapshot', { filename }, new AbortController().signal);
    }
    expect(existsSync(join(dir, BOB, 'escaped.md'))).toBe(false);
    expect(existsSync(join(dir, BOB, 'nested.md'))).toBe(false);

    await call(host, ALICE, 'browser_snapshot', { filename: 'mine.md' });
    expect(existsSync(join(dir, 'output', ALICE, 'mine.md'))).toBe(true);
  },
  TIMEOUT_MS,
);

test(
  'navigation refuses script urls and addresses on the runner, including another user cdp port',
  async () => {
    const { host } = startHost();
    await call(host, BOB, 'browser_navigate', { url: site.url('/') });
    await call(host, ALICE, 'browser_navigate', { url: site.url('/set?who=alice') });
    await call(host, ALICE, 'browser_navigate', { url: site.url('/') });
    const bobPort = host.instances().find((instance) => instance.userId === BOB)?.cdpPort ?? 0;

    const script = "javascript:document.body.innerHTML='JSRAN '+document.cookie";
    expect(await refusal(host, 'browser_navigate', { url: script })).toBe('browser_url_blocked');
    expect(await refusal(host, 'browser_tabs', { action: 'new', url: script })).toBe('browser_url_blocked');
    expect(await call(host, ALICE, 'browser_snapshot')).not.toContain('JSRAN');

    for (const url of [
      `http://127.0.0.1:${bobPort}/json/list`,
      `127.0.0.1:${bobPort}/json/version`,
      `http://localhost:${bobPort}/json/list`,
      `http://[::ffff:127.0.0.1]:${bobPort}/json/list`,
      'file:///etc/passwd',
      'data:text/html,<p>hi</p>',
    ]) {
      expect(await refusal(host, 'browser_navigate', { url })).toBe('browser_url_blocked');
    }
    expect(await call(host, ALICE, 'browser_snapshot')).toContain('Test page');

    await call(host, ALICE, 'browser_navigate', { url: site.url('/whoami') });
    expect(await call(host, ALICE, 'browser_snapshot')).toContain('cookie is alice');
    expect(await refusal(host, 'browser_navigate', { url: 'https://hector-test.invalid/' })).toBeUndefined();
  },
  TIMEOUT_MS,
);
