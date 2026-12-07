import { expect, test } from 'bun:test';
import { routeSpecs } from '../routes';
import { testApp, testDeps } from '../test-helpers';
import { defineRoutes } from './route-spec';

const CONCRETE_METHODS = new Set<string>(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']);

test('every mounted app route has a spec and every spec has a mounted route', () => {
  const app = testApp(testDeps());
  const mounted = app.routes
    .filter((route) => CONCRETE_METHODS.has(route.method))
    .map((route) => `${route.method} ${route.path}`)
    .sort();
  const registered = routeSpecs.map((spec) => `${spec.method.toUpperCase()} ${spec.path}`).sort();
  expect(registered.length).toBeGreaterThan(0);
  expect(mounted).toEqual(registered);
});

test('routeSpecs passes registry validation', () => {
  expect(() => defineRoutes(routeSpecs)).not.toThrow();
});
