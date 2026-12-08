export interface OAuthSecret {
  id: string;
  fields: Record<string, unknown>;
}

export async function accessTokenFor(secret: OAuthSecret): Promise<string | null> {
  const token = secret.fields.access_token;
  return typeof token === 'string' && token !== '' ? token : null;
}
