export function safeRedirect(target: string | undefined): string {
  if (target === undefined || !target.startsWith('/') || target.startsWith('//') || target.startsWith('/\\')) {
    return '/';
  }
  return target;
}

export function signInHref(redirect?: string): string {
  return redirect === undefined ? '/sign-in' : `/sign-in?${new URLSearchParams({ redirect }).toString()}`;
}
