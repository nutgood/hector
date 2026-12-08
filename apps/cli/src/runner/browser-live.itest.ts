import { afterAll, beforeAll, expect, test } from 'bun:test';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { BrowserFrameMeta, BrowserInputEvent } from '@hector/protocol';
import { ensureChromium, startTestSite, type TestSite } from '../test-fixtures/browser-site';
import { type BrowserHost, createBrowserHost, playwrightMcpLauncher } from './browser';
import { runLive, sendInput } from './browser-live';
import type { Outcome } from './outcome';

const TIMEOUT_MS = 120_000;
const ALICE = '3f1c2b7a-8d4e-4f6a-9b1c-2d3e4f5a6b70';
const BOB = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c60';
const JPEG_BASE64_PREFIX = '/9j/';

let root: string;
let site: TestSite;
let host: BrowserHost;

interface Frame {
  data: string;
  meta: BrowserFrameMeta;
  at: number;
}

async function call(tool: string, input: unknown = {}): Promise<string> {
  const outcome = await host.call(ALICE, tool, input, new AbortController().signal);
  if (!outcome.ok) throw new Error(`${tool} failed: ${outcome.error.code}`);
  const value = outcome.value as { content?: { text?: string }[] };
  return (value.content ?? []).map((part) => part.text ?? '').join('\n');
}

function snapshot(): Promise<string> {
  return call('browser_snapshot');
}

async function eventually(check: () => boolean | Promise<boolean>, timeoutMs = 15_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error('condition did not hold in time');
    await Bun.sleep(50);
  }
}

function watch(userId: string): { frames: Frame[]; stop: AbortController; done: Promise<Outcome> } {
  const frames: Frame[] = [];
  const stop = new AbortController();
  const done = runLive({
    host,
    userId,
    signal: stop.signal,
    sendFrame: (data, meta) => frames.push({ data, meta, at: Date.now() }),
  });
  return { frames, stop, done };
}

async function input(event: BrowserInputEvent): Promise<void> {
  expect(await sendInput(host, ALICE, event)).toEqual({ ok: true, value: null });
}

beforeAll(async () => {
  await ensureChromium();
  root = await realpath(await mkdtemp(join(tmpdir(), 'hector-browser-live-')));
  site = startTestSite();
  host = createBrowserHost({
    root,
    launch: { headless: true, systemChrome: false },
    launcher: playwrightMcpLauncher(),
    processEnv: process.env,
    log: () => undefined,
    trustedOrigins: [site.origin],
  });
  const opened = await host.call(ALICE, 'browser_navigate', { url: site.url('/live') }, new AbortController().signal);
  expect(opened.ok).toBe(true);
}, TIMEOUT_MS);

afterAll(async () => {
  await host.stop();
  site.stop();
  await rm(root, { recursive: true, force: true });
}, TIMEOUT_MS);

test(
  'live view streams throttled jpeg frames with page metadata, and cancel ends the stream',
  async () => {
    const live = watch(ALICE);
    await eventually(() => live.frames.length >= 1, 10_000);
    const [first] = live.frames;
    expect(first?.data.startsWith(JPEG_BASE64_PREFIX)).toBe(true);
    expect(first?.meta.w).toBeGreaterThan(100);
    expect(first?.meta.h).toBeGreaterThan(100);
    expect(first?.meta.url).toBe(site.url('/live'));

    for (let i = 0; i < 6; i += 1) {
      await input({ type: 'scroll', dx: 0, dy: 40, x: 10, y: 300 });
      await Bun.sleep(100);
    }
    await eventually(() => live.frames.length >= 3, 10_000);
    const gaps = live.frames.slice(1).map((frame, index) => frame.at - (live.frames[index]?.at ?? 0));
    expect(Math.min(...gaps)).toBeGreaterThanOrEqual(450);

    live.stop.abort();
    expect(await live.done).toEqual({ ok: true, value: null });
    const seen = live.frames.length;
    await input({ type: 'scroll', dx: 0, dy: -200, x: 10, y: 300 });
    await Bun.sleep(1200);
    expect(live.frames.length).toBe(seen);
  },
  TIMEOUT_MS,
);

test(
  'input clicks, types, presses keys and scrolls in the page',
  async () => {
    await input({ type: 'click', x: 100, y: 40 });
    await input({ type: 'click', x: 100, y: 120 });
    await input({ type: 'text', text: 'Adam' });
    await input({ type: 'key', key: 'Backspace' });
    await input({ type: 'scroll', dx: 0, dy: 500, x: 10, y: 300 });
    await eventually(async () => {
      const text = await snapshot();
      return text.includes('live click landed') && text.includes('typed Ada') && /scrolled [1-9]/.test(text);
    });
  },
  TIMEOUT_MS,
);

test(
  'input goes to the watched tab after the agent opens another one',
  async () => {
    await call('browser_navigate', { url: site.url('/live') });
    const live = watch(ALICE);
    await eventually(() => live.frames.length >= 1, 10_000);
    await call('browser_tabs', { action: 'new', url: site.url('/') });

    await input({ type: 'click', x: 100, y: 40 });
    await call('browser_tabs', { action: 'select', index: 0 });
    await eventually(async () => (await snapshot()).includes('live click landed'));
    await call('browser_tabs', { action: 'close', index: 1 });

    live.stop.abort();
    expect(await live.done).toEqual({ ok: true, value: null });
  },
  TIMEOUT_MS,
);

test(
  'a user without a running browser gets browser_not_running for live and input',
  async () => {
    const live = watch(BOB);
    expect(await live.done).toMatchObject({ ok: false, error: { code: 'browser_not_running' } });
    expect(await sendInput(host, BOB, { type: 'text', text: 'x' })).toMatchObject({
      ok: false,
      error: { code: 'browser_not_running' },
    });
    expect(host.instances().map((instance) => instance.userId)).toEqual([ALICE]);
  },
  TIMEOUT_MS,
);
