import { expect, test } from 'bun:test';
import { z } from 'zod';
import * as protocol from './index';

const exports: [string, unknown][] = Object.entries(protocol);
const schemas = exports.filter((entry): entry is [string, z.ZodType] => entry[1] instanceof z.ZodType);

test('the package exports every contract as a zod schema', () => {
  expect(schemas.length).toBeGreaterThanOrEqual(50);
  const nonSchemas = Object.entries(protocol)
    .filter(([, value]) => !(value instanceof z.ZodType) && typeof value !== 'function')
    .map(([name]) => name);
  expect(nonSchemas).toEqual([]);
});

for (const [name, schema] of schemas) {
  test(`z.toJSONSchema converts ${name} (io input)`, () => {
    expect(() => z.toJSONSchema(schema, { io: 'input' })).not.toThrow();
  });
}
