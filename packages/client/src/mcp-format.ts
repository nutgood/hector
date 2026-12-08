import type { McpServerInput, McpServerSettings } from '@hector/protocol';

const HEADER_NAME = /^[A-Za-z0-9-]{1,100}$/;

export function parseHeaderLines(text: string): { headers: Record<string, string>; invalid: string[] } {
  const headers: Record<string, string> = {};
  const invalid: string[] = [];
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (line.length === 0) continue;
    const colon = line.indexOf(':');
    const name = colon === -1 ? '' : line.slice(0, colon).trim();
    if (!HEADER_NAME.test(name)) {
      invalid.push(line);
      continue;
    }
    headers[name] = line.slice(colon + 1).trim();
  }
  return { headers, invalid };
}

export function keptServers(servers: McpServerSettings[]): McpServerInput[] {
  return servers.map((server) => ({ name: server.name, url: server.url, allowPrivate: server.allowPrivate }));
}

export function upsertServer(servers: McpServerSettings[], next: McpServerInput): McpServerInput[] {
  const kept = keptServers(servers).filter((server) => server.name !== next.name);
  return [...kept, next];
}

export function removeServer(servers: McpServerSettings[], name: string): McpServerInput[] {
  return keptServers(servers).filter((server) => server.name !== name);
}

export function toggleTrusted(trusted: string[], name: string, on: boolean): string[] {
  const rest = trusted.filter((entry) => entry !== name);
  return on ? [...rest, name] : rest;
}
