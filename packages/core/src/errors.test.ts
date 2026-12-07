import { expect, test } from 'bun:test';
import { HttpError } from './errors';

test('HttpError carries status, code, message, details and headers', () => {
  const details = { issues: ['name: too short'] };
  const headers = { 'Retry-After': '30' };
  const error = new HttpError(429, 'rate_limited', 'Too many requests', { details, headers });
  expect(error).toBeInstanceOf(Error);
  expect(error).toBeInstanceOf(HttpError);
  expect(error.name).toBe('HttpError');
  expect(error.status).toBe(429);
  expect(error.code).toBe('rate_limited');
  expect(error.message).toBe('Too many requests');
  expect(error.details).toEqual(details);
  expect(error.headers).toEqual(headers);
  expect(typeof error.stack).toBe('string');
});

test('HttpError defaults headers to an empty object and details to undefined', () => {
  const error = new HttpError(404, 'not_found', 'No such thing');
  expect(error.headers).toEqual({});
  expect(error.details).toBeUndefined();
});

test('HttpError headers default is independent per instance', () => {
  const first = new HttpError(400, 'bad_request', 'a');
  const second = new HttpError(400, 'bad_request', 'b');
  first.headers['X-Test'] = '1';
  expect(second.headers).toEqual({});
});
