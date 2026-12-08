import { expect, test } from 'bun:test';
import { ApiError } from '@hector/client/api';
import { authErrorMessage } from './auth-errors';

function named(name: string): Error {
  const error = new Error('browser text');
  error.name = name;
  return error;
}

const cases: Record<string, [unknown, string]> = {
  'an api error shows its message': [
    new ApiError(400, 'invite_invalid', 'This invite is no longer valid.'),
    'This invite is no longer valid.',
  ],
  'a dismissed passkey prompt': [
    named('NotAllowedError'),
    'The passkey prompt was closed before it finished. Try again when you are ready.',
  ],
  'an existing passkey': [named('InvalidStateError'), 'This device already has a passkey for this account.'],
  'anything else': [new TypeError('fetch failed'), 'Something went wrong. Check your connection and try again.'],
};

for (const [name, [cause, expected]] of Object.entries(cases)) {
  test(name, () => {
    expect(authErrorMessage(cause)).toBe(expected);
  });
}
