import { expect, test } from 'bun:test';
import { CreateInviteRequest, CreateInviteResponse, InviteList, UserList, UserResponse } from './admin';
import { invite, inviteToken, user } from './fixtures';

type Schema = { safeParse: (data: unknown) => { success: boolean } };

function rejects(label: string, schema: Schema, cases: [string, unknown][]): void {
  for (const [caseName, input] of cases) {
    test(`${label} rejects ${caseName}`, () => {
      expect(schema.safeParse(input).success).toBe(false);
    });
  }
}

const longName = 'a'.repeat(81);

test('UserList round-trips', () => {
  expect(UserList.parse({ items: [user] })).toEqual({ items: [user] });
});

rejects('UserList', UserList, [['user with unknown role', { items: [{ ...user, role: 'owner' }] }]]);

test('UserResponse round-trips', () => {
  expect(UserResponse.parse({ user })).toEqual({ user });
});

test('InviteList round-trips', () => {
  expect(InviteList.parse({ items: [invite] })).toEqual({ items: [invite] });
});

rejects('InviteList', InviteList, [['missing items', {}]]);

const createInviteValid: [string, unknown, unknown][] = [
  [
    'minimal input with the default ttl',
    { name: 'Aunt Bea', role: 'member' },
    { name: 'Aunt Bea', role: 'member', ttlHours: 24 },
  ],
  [
    'full input with trimming',
    { name: '  Uncle Bob  ', email: 'bob@example.test', role: 'admin', ttlHours: 3 },
    { name: 'Uncle Bob', email: 'bob@example.test', role: 'admin', ttlHours: 3 },
  ],
];
for (const [name, input, output] of createInviteValid) {
  test(`CreateInviteRequest accepts ${name}`, () => {
    const parsed: unknown = CreateInviteRequest.parse(input);
    expect(parsed).toEqual(output);
  });
}

rejects('CreateInviteRequest', CreateInviteRequest, [
  ['missing name', { role: 'member' }],
  ['missing role', { name: 'Aunt Bea' }],
  ['name empty after trim', { name: '   ', role: 'member' }],
  ['81-char name', { name: longName, role: 'member' }],
  ['ttlHours 0', { name: 'Aunt Bea', role: 'member', ttlHours: 0 }],
  ['ttlHours 25', { name: 'Aunt Bea', role: 'member', ttlHours: 25 }],
  ['fractional ttlHours', { name: 'Aunt Bea', role: 'member', ttlHours: 1.5 }],
  ['unknown role', { name: 'Aunt Bea', role: 'owner' }],
  ['malformed email', { name: 'Aunt Bea', email: 'not-an-email', role: 'member' }],
  ['unknown key', { name: 'Aunt Bea', role: 'member', ttlMinutes: 60 }],
]);

test('CreateInviteResponse round-trips', () => {
  const value = { invite, token: inviteToken, url: `https://example.test/invite#${inviteToken}` };
  expect(CreateInviteResponse.parse(value)).toEqual(value);
});

rejects('CreateInviteResponse', CreateInviteResponse, [
  ['wrong token prefix', { invite, token: `hct_r_${'x'.repeat(43)}`, url: 'https://example.test/invite' }],
  ['non-url url', { invite, token: inviteToken, url: 'example.test/invite' }],
]);
