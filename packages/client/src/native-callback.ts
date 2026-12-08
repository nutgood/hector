export function authCodeFrom(url: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'hector:' || parsed.host !== 'auth') {
    return null;
  }
  if (parsed.pathname !== '' && parsed.pathname !== '/') {
    return null;
  }
  const codes = parsed.searchParams.getAll('code');
  const code = codes.length === 1 ? codes[0] : undefined;
  return code !== undefined && code.length > 0 ? code : null;
}
