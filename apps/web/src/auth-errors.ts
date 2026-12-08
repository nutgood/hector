import { ApiError } from '@hector/client/api';

export function authErrorMessage(cause: unknown): string {
  if (cause instanceof ApiError) {
    return cause.message;
  }
  if (cause instanceof Error && cause.name === 'NotAllowedError') {
    return 'The passkey prompt was closed before it finished. Try again when you are ready.';
  }
  if (cause instanceof Error && cause.name === 'InvalidStateError') {
    return 'This device already has a passkey for this account.';
  }
  return 'Something went wrong. Check your connection and try again.';
}
