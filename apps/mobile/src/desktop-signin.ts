import { NativeCode, NativeSignInRedirect, type NativeWebSessionRequest } from '@hector/protocol';
import { ApiError } from './api';

export const DESKTOP_REDIRECT: NativeSignInRedirect = 'hector-desktop://auth';

export const DESKTOP_VERIFIER_KEY = 'hector.desktopVerifier';

export function isNativeRedirect(value: string | undefined): value is NativeSignInRedirect {
  return NativeSignInRedirect.safeParse(value).success;
}

const TARGET_NAMES: Record<NativeSignInRedirect, string> = {
  'hector://auth': 'the Hector app',
  'hector-desktop://auth': 'Hector for Mac',
};

export function nativeTargetName(redirect: NativeSignInRedirect): string {
  return TARGET_NAMES[redirect];
}

export function appCallbackUrl(redirect: NativeSignInRedirect, code: string): string {
  return `${redirect}?code=${encodeURIComponent(code)}`;
}

export function desktopSignInUrl(origin: string, challenge: string): string {
  const params = new URLSearchParams({ challenge, redirect: DESKTOP_REDIRECT });
  return `${origin}/native-signin?${params.toString()}`;
}

export function codeFromHash(hash: string): string | null {
  const codes = new URLSearchParams(hash.replace(/^#/, '')).getAll('code');
  if (codes.length !== 1) {
    return null;
  }
  const parsed = NativeCode.safeParse(codes[0]);
  return parsed.success ? parsed.data : null;
}

export interface VerifierStore {
  getItem(key: string): string | null;
  removeItem(key: string): void;
}

export type DesktopFinish = { kind: 'signed-in' } | { kind: 'no-verifier' } | { kind: 'failed'; cause: unknown };

export async function finishDesktopSignIn(
  code: string,
  store: VerifierStore,
  exchange: (body: NativeWebSessionRequest) => Promise<unknown>,
): Promise<DesktopFinish> {
  const verifier = store.getItem(DESKTOP_VERIFIER_KEY);
  if (verifier === null) {
    return { kind: 'no-verifier' };
  }
  try {
    await exchange({ code, verifier });
    store.removeItem(DESKTOP_VERIFIER_KEY);
    return { kind: 'signed-in' };
  } catch (cause) {
    if (cause instanceof ApiError && cause.code === 'invalid_grant') {
      store.removeItem(DESKTOP_VERIFIER_KEY);
    }
    return { kind: 'failed', cause };
  }
}
