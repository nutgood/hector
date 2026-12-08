import { expect, test } from 'bun:test';
import { isRedirect } from '@tanstack/react-router';
import { Route } from './routes/_app.threads.index';

test('the desktop shell New chat path /threads redirects to the new chat page', () => {
  const beforeLoad = Route.options.beforeLoad;
  if (beforeLoad === undefined) {
    throw new Error('missing beforeLoad');
  }
  let thrown: unknown = null;
  try {
    beforeLoad({} as never);
  } catch (error) {
    thrown = error;
  }
  expect(isRedirect(thrown)).toBe(true);
  if (!isRedirect(thrown)) {
    throw new Error('expected a redirect');
  }
  expect(thrown.options.to).toBe('/');
  expect(thrown.options.replace).toBe(true);
});
