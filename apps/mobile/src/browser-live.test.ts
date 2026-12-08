import { expect, test } from 'bun:test';
import {
  closeText,
  fpsLabel,
  isTransientClose,
  keyEvent,
  letterbox,
  liveSocketUrl,
  liveStatus,
  measuredFps,
  parseLiveMessage,
  recordFrame,
  scrollEvent,
  textEvent,
  toPagePoint,
} from './browser-live';

const frame = { w: 1280, h: 800 };

const urls: Record<string, [string, string]> = {
  'https origin': ['https://hector.example', 'wss://hector.example/api/v1/runners/r1/browser/live'],
  'http origin with a trailing slash': [
    'http://localhost:18710/',
    'ws://localhost:18710/api/v1/runners/r1/browser/live',
  ],
  'mixed-case scheme': ['HTTPS://h.example', 'wss://h.example/api/v1/runners/r1/browser/live'],
};
for (const [name, [base, expected]] of Object.entries(urls)) {
  test(`liveSocketUrl for ${name}`, () => {
    expect(liveSocketUrl(base, 'r1')).toBe(expected);
  });
}

test('letterbox fits a wide frame into a tall view with bars above and below', () => {
  expect(letterbox({ width: 400, height: 800 }, frame)).toEqual({
    x: 0,
    y: 275,
    width: 400,
    height: 250,
    scale: 0.3125,
  });
});

test('letterbox fits a frame into a wider view with bars left and right', () => {
  expect(letterbox({ width: 2000, height: 800 }, frame)).toEqual({ x: 360, y: 0, width: 1280, height: 800, scale: 1 });
});

test('letterbox is empty before the view or frame has a size', () => {
  expect(letterbox({ width: 0, height: 0 }, frame).scale).toBe(0);
  expect(toPagePoint({ x: 1, y: 1 }, { width: 0, height: 0 }, frame)).toBeNull();
});

const points: Record<string, [{ x: number; y: number }, { width: number; height: number }, unknown]> = {
  'the top-left corner of the image': [
    { x: 0, y: 275 },
    { width: 400, height: 800 },
    { x: 0, y: 0 },
  ],
  'the centre of a letterboxed phone view': [
    { x: 200, y: 400 },
    { width: 400, height: 800 },
    { x: 640, y: 400 },
  ],
  'the bottom-right edge, clamped inside the page': [
    { x: 400, y: 525 },
    { width: 400, height: 800 },
    { x: 1279, y: 799 },
  ],
  'a tap on the bar above the image': [{ x: 200, y: 100 }, { width: 400, height: 800 }, null],
  'a click on the side bar of a wide view': [{ x: 100, y: 400 }, { width: 2000, height: 800 }, null],
  'a click inside a pillarboxed desktop view': [
    { x: 1000, y: 400 },
    { width: 2000, height: 800 },
    { x: 640, y: 400 },
  ],
  'a scaled-down desktop view': [
    { x: 330, y: 205 },
    { width: 960, height: 600 },
    { x: 440, y: 273 },
  ],
};
for (const [name, [point, view, expected]] of Object.entries(points)) {
  test(`toPagePoint maps ${name}`, () => {
    expect(toPagePoint(point, view, frame)).toEqual(expected as ReturnType<typeof toPagePoint>);
  });
}

test('parseLiveMessage accepts frames and input errors and rejects anything else', () => {
  expect(
    parseLiveMessage(JSON.stringify({ type: 'frame', data: '/9j/', w: 1280, h: 800, url: 'https://a.test/' })),
  ).toEqual({ type: 'frame', data: '/9j/', w: 1280, h: 800, url: 'https://a.test/' });
  expect(parseLiveMessage(JSON.stringify({ type: 'input-error', code: 'busy' }))).toEqual({
    type: 'input-error',
    code: 'busy',
  });
  expect(parseLiveMessage('{nope')).toBeNull();
  expect(parseLiveMessage(JSON.stringify({ type: 'frame', data: '/9j/', w: 0, h: 800 }))).toBeNull();
  expect(parseLiveMessage(JSON.stringify({ type: 'hello' }))).toBeNull();
  expect(parseLiveMessage(new ArrayBuffer(4))).toBeNull();
});

const closes: Record<string, [number, string, boolean, string]> = {
  'a normal end': [1000, 'ended', false, 'ended'],
  'an idle browser': [4502, 'browser_not_running', false, 'browser not running'],
  'an expired session': [4401, 'session_expired', false, 'session expired'],
  'a bad message': [4400, 'bad_message', false, 'bad message · 4400'],
  'a runner going offline': [4502, 'runner_offline', true, 'runner offline · 4502'],
  'a dropped connection': [1006, '', true, 'disconnected · 1006'],
  'a server restart': [1012, '', true, 'disconnected · 1012'],
};
for (const [name, [code, reason, transient, text]] of Object.entries(closes)) {
  test(`close handling for ${name}`, () => {
    expect(isTransientClose(code, reason)).toBe(transient);
    expect(closeText(code, reason, false)).toBe(text);
  });
}

test('watching an idle browser reads as idle rather than an error', () => {
  expect(closeText(4502, 'browser_not_running', true)).toBe('browser idle');
});

const keys: Record<string, [string, boolean, unknown]> = {
  'Enter is a named key': ['Enter', false, { type: 'key', key: 'Enter' }],
  'Esc is aliased to Escape': ['Esc', false, { type: 'key', key: 'Escape' }],
  'arrow keys are named keys': ['ArrowLeft', false, { type: 'key', key: 'ArrowLeft' }],
  'a printable character is text': ['a', false, { type: 'text', text: 'a' }],
  'a space is text': [' ', false, { type: 'text', text: ' ' }],
  'an accented letter is text': ['é', false, { type: 'text', text: 'é' }],
  'a shortcut is ignored': ['c', true, null],
  'modifier keys are ignored': ['Shift', false, null],
  'function keys are ignored': ['F12', false, null],
  'control characters are ignored': ['\u0007', false, null],
};
for (const [name, [key, modified, expected]] of Object.entries(keys)) {
  test(`keyEvent: ${name}`, () => {
    expect(keyEvent(key, modified)).toEqual(expected as ReturnType<typeof keyEvent>);
  });
}

test('textEvent skips empty text and caps long text', () => {
  expect(textEvent('')).toBeNull();
  expect(textEvent('hi')).toEqual({ type: 'text', text: 'hi' });
  expect(textEvent('x'.repeat(1500))).toEqual({ type: 'text', text: 'x'.repeat(1000) });
});

test('scrollEvent rounds, clamps and drops empty scrolls', () => {
  expect(scrollEvent(0.2, -0.3, null)).toBeNull();
  expect(scrollEvent(0, 120.6, { x: 10, y: 20 })).toEqual({ type: 'scroll', dx: 0, dy: 121, x: 10, y: 20 });
  expect(scrollEvent(-50_000, 50_000, null)).toEqual({ type: 'scroll', dx: -10_000, dy: 10_000 });
});

test('measured fps follows the frame rate and decays when frames stop', () => {
  let times: number[] = [];
  for (const at of [0, 500, 1000, 1500, 2000]) {
    times = recordFrame(times, at);
  }
  expect(measuredFps(times, 2000)).toBe(2);
  expect(measuredFps(times, 4000)).toBe(1);
  expect(measuredFps(times, 10_000)).toBeNull();
  expect(measuredFps([1000], 1000)).toBeNull();
  expect(recordFrame(times, 6000)).toEqual([2000, 6000]);
});

test('status line reads like the design', () => {
  expect(liveStatus({ runnerName: 'mac-mini', frame, fps: 2 })).toBe('live · mac-mini · 1280×800 · 2 fps');
  expect(liveStatus({ runnerName: 'mac-mini', frame, fps: null })).toBe('live · mac-mini · 1280×800 · still');
  expect(liveStatus({ runnerName: 'mac-mini', frame: null, fps: null })).toBe('live · mac-mini');
  expect([fpsLabel(null), fpsLabel(0.5), fpsLabel(1.6)]).toEqual(['– fps', '0.5 fps', '2 fps']);
});
