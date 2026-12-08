import { expect, test } from 'bun:test';
import { basicCredentials, placeholderRefs, substitutePlaceholders } from './placeholders';

const refCases: Record<string, { texts: string[]; keys: string[] }> = {
  'bare name': { texts: ['Bearer {{secret:mail}}'], keys: ['mail'] },
  'name with field': {
    texts: ['{{secret:caldav.username}}:{{secret:caldav.password}}'],
    keys: ['caldav.username', 'caldav.password'],
  },
  'oauth access token': { texts: ['Bearer {{secret:google.access_token}}'], keys: ['google.access_token'] },
  'deduplicated across texts': { texts: ['{{secret:mail}}', 'x {{secret:mail}} y'], keys: ['mail'] },
  'no placeholders': { texts: ['plain', '{{ secret:mail }}', '{secret:mail}'], keys: [] },
  'uppercase name is not a placeholder': { texts: ['{{secret:Mail}}'], keys: [] },
  'field must start with a letter': { texts: ['{{secret:mail.1x}}'], keys: [] },
  'two dots are not a placeholder': { texts: ['{{secret:mail.a.b}}'], keys: [] },
  'slug characters': { texts: ['{{secret:my_app-2}}'], keys: ['my_app-2'] },
  'basic credentials': { texts: ['Basic {{basic:fastmail}}'], keys: ['basic:fastmail'] },
  'basic and field of the same secret stay apart': {
    texts: ['{{basic:fastmail}} {{secret:fastmail.username}}'],
    keys: ['basic:fastmail', 'fastmail.username'],
  },
  'basic takes no field': { texts: ['{{basic:fastmail.password}}'], keys: [] },
  'unknown prefix': { texts: ['{{bearer:fastmail}}'], keys: [] },
};

for (const [name, tc] of Object.entries(refCases)) {
  test(`placeholderRefs: ${name}`, () => {
    expect(placeholderRefs(tc.texts).map((ref) => ref.key)).toEqual(tc.keys);
  });
}

test('placeholderRefs splits name and field', () => {
  expect(placeholderRefs(['{{secret:caldav.password}}'])).toEqual([
    { key: 'caldav.password', name: 'caldav', field: 'password', basic: false },
  ]);
});

test('placeholderRefs marks basic credentials', () => {
  expect(placeholderRefs(['{{basic:caldav}}'])).toEqual([
    { key: 'basic:caldav', name: 'caldav', field: undefined, basic: true },
  ]);
});

const values = new Map([
  ['mail', 'p@ss$1&2'],
  ['caldav.username', 'alice'],
  ['basic:caldav', 'YWxpY2U6cHc='],
]);

const substituteCases: Record<string, { input: string; output: string }> = {
  'replaces every occurrence': { input: '{{secret:mail}}/{{secret:mail}}', output: 'p@ss$1&2/p@ss$1&2' },
  'replaces fields': { input: 'user={{secret:caldav.username}}', output: 'user=alice' },
  'keeps unknown placeholders': { input: '{{secret:other}}', output: '{{secret:other}}' },
  'no replacement patterns in values': { input: '[{{secret:mail}}]', output: '[p@ss$1&2]' },
  'text without placeholders': { input: 'hello', output: 'hello' },
  'replaces basic credentials': { input: 'Basic {{basic:caldav}}', output: 'Basic YWxpY2U6cHc=' },
  'keeps unknown basic credentials': { input: 'Basic {{basic:other}}', output: 'Basic {{basic:other}}' },
};

for (const [name, tc] of Object.entries(substituteCases)) {
  test(`substitutePlaceholders: ${name}`, () => {
    expect(substitutePlaceholders(tc.input, values)).toBe(tc.output);
  });
}

const basicCases: Record<string, { username: string; password: string; encoded: string }> = {
  ascii: { username: 'alice', password: 'pw', encoded: 'YWxpY2U6cHc=' },
  'email username and colon in password': {
    username: 'a@fastmail.com',
    password: 'x:y',
    encoded: Buffer.from('a@fastmail.com:x:y').toString('base64'),
  },
  'utf-8': { username: 'zoë', password: 'pässwörd', encoded: 'em/Dqzpww6Rzc3fDtnJk' },
};

for (const [name, tc] of Object.entries(basicCases)) {
  test(`basicCredentials: ${name}`, () => {
    expect(basicCredentials(tc.username, tc.password)).toBe(tc.encoded);
  });
}
