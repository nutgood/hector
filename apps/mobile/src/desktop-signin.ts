import { NativeCode, NativeSignInRedirect } from '@hector/protocol';

export const DESKTOP_REDIRECT: NativeSignInRedirect = 'hector-desktop://auth';

export const DESKTOP_VERIFIER_KEY = 'hector.desktopVerifier';

export function isNativeRedirect(value: string | undefined): value is NativeSignInRedirect {
  return NativeSignInRedirect.safeParse(value).success;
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
