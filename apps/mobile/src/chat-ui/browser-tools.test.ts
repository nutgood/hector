import { expect, test } from 'bun:test';
import type { MessagePart } from '@hector/protocol';
import {
  hostOfUrl,
  lastBrowserUrl,
  pageTitle,
  shortUrl,
  summarizeBrowserTool,
  takeoverTitle,
  thumbnailUri,
  usedBrowser,
} from './browser-tools';
import { summarizeTool } from './tool-parts';

type ResultPart = Extract<MessagePart, { type: 'tool-result' }>;

function result(name: string, output: unknown, extra: Partial<ResultPart> = {}): ResultPart {
  return { type: 'tool-result', id: 'c1', name, output, isError: false, ...extra };
}

const short: Record<string, [string, string]> = {
  'a bare host': ['https://example.com', 'example.com'],
  'a host with www and a trailing slash': ['https://www.example.com/', 'example.com'],
  'a path without its query or hash': ['https://bank.example/login?next=%2F#top', 'bank.example/login'],
  'credentials in the url': ['https://user:pw@site.test/a', 'site.test/a'],
  'a long path': [
    'https://docs.example.org/guides/browsers/automation/screenshots/index',
    'docs.example.org/guides/browsers/automation/scr…',
  ],
  'a url without a scheme': ['example.com/a/', 'example.com/a'],
};
for (const [name, [url, expected]] of Object.entries(short)) {
  test(`shortUrl for ${name}`, () => {
    expect(shortUrl(url)).toBe(expected);
  });
}

const hosts: Record<string, [string, string | null]> = {
  'https url': ['https://Bank.Example/login', 'bank.example'],
  'www prefix': ['http://www.example.com', 'example.com'],
  'with port': ['http://localhost:4100/x', 'localhost:4100'],
  'bare host': ['example.org', 'example.org'],
  empty: ['', null],
};
for (const [name, [url, expected]] of Object.entries(hosts)) {
  test(`hostOfUrl for ${name}`, () => {
    expect(hostOfUrl(url)).toBe(expected);
  });
}

test('pageTitle reads the Playwright page title from a tool result', () => {
  expect(pageTitle({ text: '### Page state\n- Page URL: https://a.test/\n- Page Title: Sign in · Bank\n' })).toBe(
    'Sign in · Bank',
  );
  expect(pageTitle({ text: 'no title here' })).toBeNull();
  expect(pageTitle(null)).toBeNull();
});

const summaries: Record<
  string,
  [string, unknown, ResultPart | null, { subject: string | null; outcome: string | null }]
> = {
  'navigate shows the short url and the page title': [
    'browser_navigate',
    { url: 'https://www.example.com/' },
    result('browser_navigate', { text: '- Page Title: Example Domain' }),
    { subject: 'example.com', outcome: 'Example Domain' },
  ],
  'navigate while running': [
    'browser_navigate',
    { url: 'https://bank.example/login' },
    null,
    { subject: 'bank.example/login', outcome: null },
  ],
  'click quotes the element': [
    'browser_click',
    { element: 'Sign in button', ref: 'e12' },
    null,
    { subject: '“Sign in button”', outcome: null },
  ],
  'type hides the typed text behind a count': [
    'browser_type',
    { element: 'Email', ref: 'e3', text: 'ada@example.com' },
    null,
    { subject: '“Email”', outcome: 'typed 15 chars' },
  ],
  'select lists the chosen values': [
    'browser_select_option',
    { element: 'Country', values: ['Canada'] },
    null,
    { subject: '“Country”', outcome: '← Canada' },
  ],
  'press shows the key': ['browser_press_key', { key: 'Enter' }, null, { subject: 'Enter', outcome: null }],
  'snapshot shows the page title': [
    'browser_snapshot',
    {},
    result('browser_snapshot', { text: '- Page Title: Inbox (3)' }),
    { subject: null, outcome: 'Inbox (3)' },
  ],
  'a failed snapshot shows no title': [
    'browser_snapshot',
    {},
    result('browser_snapshot', { text: '- Page Title: Inbox' }, { isError: true }),
    { subject: null, outcome: null },
  ],
  'a screenshot too large to keep says so': [
    'browser_take_screenshot',
    { fullPage: true },
    result('browser_take_screenshot', { text: '' }, { thumbnailOmitted: true }),
    { subject: 'full page', outcome: 'too large to preview' },
  ],
  'the takeover tool shows the reason': [
    'browser_request_takeover',
    { reason: 'login' },
    null,
    { subject: 'login', outcome: null },
  ],
};
for (const [name, [tool, input, part, expected]] of Object.entries(summaries)) {
  test(`browser summary: ${name}`, () => {
    expect(summarizeBrowserTool(tool, input, part)).toEqual(expected);
    expect(summarizeTool(tool, input, part)).toEqual(expected);
  });
}

const parts: MessagePart[] = [
  { type: 'tool-call', id: 'a', name: 'browser_navigate', input: { url: 'https://first.test' } },
  { type: 'text', text: 'ok' },
  { type: 'tool-call', id: 'b', name: 'browser_navigate', input: { url: 'https://bank.example/login' } },
  { type: 'tool-call', id: 'c', name: 'browser_click', input: { element: 'x' } },
];

test('lastBrowserUrl is the latest navigate url, and usedBrowser spots any browser call', () => {
  expect(lastBrowserUrl(parts)).toBe('https://bank.example/login');
  expect(lastBrowserUrl([])).toBeNull();
  expect(usedBrowser(parts)).toBe(true);
  expect(usedBrowser([{ type: 'tool-call', id: 'z', name: 'shell_run', input: {} }])).toBe(false);
});

test('takeoverTitle joins the reason and host and drops a leading "needs you"', () => {
  expect(takeoverTitle('login', 'bank.example')).toBe('login on bank.example');
  expect(takeoverTitle('needs you: 2FA', null)).toBe('2FA');
  expect(takeoverTitle(null, 'bank.example')).toBe('the browser on bank.example');
});

test('thumbnailUri builds a data uri only when a thumbnail was kept', () => {
  expect(
    thumbnailUri(result('browser_take_screenshot', {}, { thumbnail: { mediaType: 'image/png', data: 'iVBO' } })),
  ).toBe('data:image/png;base64,iVBO');
  expect(thumbnailUri(result('browser_take_screenshot', {}, { thumbnailOmitted: true }))).toBeNull();
  expect(thumbnailUri(null)).toBeNull();
});
