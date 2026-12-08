import { BrowserMcpServer } from '@hector/protocol';
import { loadConfigFile, MCP_SERVER_NAME, type McpServerConfig, writeConfig } from './config';

export function parseEnvAssignments(assignments: string[]): Record<string, string> {
  const env: Record<string, string> = {};
  for (const assignment of assignments) {
    const separator = assignment.indexOf('=');
    if (separator <= 0) throw new Error(`${assignment} is not NAME=value`);
    env[assignment.slice(0, separator)] = assignment.slice(separator + 1);
  }
  return env;
}

export async function addMcpServer(
  configPath: string,
  input: { name: string; command: string; args: string[]; env: Record<string, string>; cwd?: string | undefined },
): Promise<void> {
  if (!MCP_SERVER_NAME.test(input.name)) {
    throw new Error('the server name must be letters, digits, "_" or "-", at most 32 characters');
  }
  if (input.name === BrowserMcpServer.value) throw new Error(`the server name ${BrowserMcpServer.value} is reserved`);
  const server: McpServerConfig = {
    command: input.command,
    ...(input.args.length > 0 ? { args: input.args } : {}),
    ...(Object.keys(input.env).length > 0 ? { env: input.env } : {}),
    ...(input.cwd === undefined ? {} : { cwd: input.cwd }),
  };
  const config = await loadConfigFile(configPath);
  await writeConfig(configPath, { ...config, mcp: { ...config.mcp, [input.name]: server } });
}

export async function removeMcpServer(configPath: string, name: string): Promise<boolean> {
  const config = await loadConfigFile(configPath);
  if (config.mcp[name] === undefined) return false;
  const { [name]: _removed, ...mcp } = config.mcp;
  await writeConfig(configPath, { ...config, mcp });
  return true;
}

export async function listMcpServers(configPath: string): Promise<{ name: string; server: McpServerConfig }[]> {
  const config = await loadConfigFile(configPath);
  return Object.entries(config.mcp).map(([name, server]) => ({ name, server }));
}

export function describeMcpServer(name: string, server: McpServerConfig): string {
  const command = [server.command, ...(server.args ?? [])].join(' ');
  const env = Object.keys(server.env ?? {});
  const extras = [
    ...(server.cwd === undefined ? [] : [`cwd=${server.cwd}`]),
    ...(env.length === 0 ? [] : [`env=${env.join(',')}`]),
  ];
  return [name, command, ...extras].join('  ');
}
