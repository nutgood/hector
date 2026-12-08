export interface EgressRequest {
  method?: string;
  headers?: Record<string, string>;
  body?: string;
}

function required(name: string): string {
  const value = process.env[name];
  if (value === undefined || value === '') throw new Error(`${name} is not set`);
  return value;
}

// Placeholders such as {{secret:name}} in headers or body are filled in by the egress proxy, never here.
export async function egressFetch(url: string, init: EgressRequest = {}): Promise<Response> {
  return fetch(`${required('HECTOR_EGRESS_URL')}/fetch`, {
    method: 'POST',
    headers: { authorization: `Bearer ${required('HECTOR_EGRESS_TOKEN')}`, 'content-type': 'application/json' },
    body: JSON.stringify({ url, method: init.method ?? 'GET', headers: init.headers ?? {}, body: init.body }),
  });
}
