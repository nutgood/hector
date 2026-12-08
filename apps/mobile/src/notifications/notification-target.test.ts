import { expect, test } from 'bun:test';
import { notificationTarget } from './notification-target';

const ITEM = '0b8f2f3e-6a4b-4c1d-9e2f-3a4b5c6d7e8f';

const cases: Record<string, [unknown, ReturnType<typeof notificationTarget>]> = {
  'an inbox item id opens that item': [{ itemId: ITEM }, { kind: 'item', itemId: ITEM }],
  'no data opens the inbox': [null, { kind: 'inbox' }],
  'a non-string id opens the inbox': [{ itemId: 42 }, { kind: 'inbox' }],
  'a path-like id opens the inbox': [{ itemId: '../settings' }, { kind: 'inbox' }],
};

for (const [name, [data, expected]] of Object.entries(cases)) {
  test(name, () => {
    expect(notificationTarget(data)).toEqual(expected);
  });
}
