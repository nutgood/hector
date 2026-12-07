import { expect, test } from 'bun:test';
import { FakeClock, systemClock } from './clock';

const start = '2026-01-01T00:00:00.000Z';

test('FakeClock starts at the default time', () => {
  expect(new FakeClock().now().toISOString()).toBe(start);
});

test('FakeClock starts at a custom Date or string', () => {
  expect(new FakeClock('2025-06-01T12:00:00.000Z').now().toISOString()).toBe('2025-06-01T12:00:00.000Z');
  expect(new FakeClock(new Date('2024-02-29T23:59:59.000Z')).now().toISOString()).toBe('2024-02-29T23:59:59.000Z');
});

test('FakeClock set accepts a Date and a string', () => {
  const clock = new FakeClock();
  clock.set(new Date('2027-03-04T05:06:07.008Z'));
  expect(clock.now().toISOString()).toBe('2027-03-04T05:06:07.008Z');
  clock.set('2028-01-02T03:04:05.006Z');
  expect(clock.now().toISOString()).toBe('2028-01-02T03:04:05.006Z');
});

test('FakeClock advance moves forward', () => {
  const clock = new FakeClock();
  clock.advance(1500);
  expect(clock.now().toISOString()).toBe('2026-01-01T00:00:01.500Z');
  clock.advance(0);
  expect(clock.now().toISOString()).toBe('2026-01-01T00:00:01.500Z');
});

test('FakeClock advance rejects negative, NaN and infinite durations', () => {
  const clock = new FakeClock();
  expect(() => clock.advance(-1)).toThrow(RangeError);
  expect(() => clock.advance(Number.NaN)).toThrow(RangeError);
  expect(() => clock.advance(Number.POSITIVE_INFINITY)).toThrow(RangeError);
  expect(clock.now().toISOString()).toBe(start);
});

test('FakeClock set rejects an invalid time', () => {
  const clock = new FakeClock();
  expect(() => clock.set('not-a-date')).toThrow(RangeError);
  expect(clock.now().toISOString()).toBe(start);
});

test('FakeClock now returns a copy that cannot mutate state', () => {
  const clock = new FakeClock();
  const first = clock.now();
  const second = clock.now();
  expect(first).not.toBe(second);
  first.setUTCFullYear(1999);
  expect(clock.now().toISOString()).toBe(start);
});

test('systemClock reports the current time', () => {
  const now = systemClock.now();
  expect(now).toBeInstanceOf(Date);
  expect(Math.abs(now.getTime() - Date.now())).toBeLessThan(1000);
});
