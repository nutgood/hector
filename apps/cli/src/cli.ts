import { homedir } from 'node:os';
import { parseArgs } from 'node:util';
import { doctorBrowser, installBrowser, setBrowserEnabled } from './browser';
import { defaultConfigPath, readConfig, SANDBOX_WORKSPACE } from './config';
import { addMcpServer, describeMcpServer, listMcpServers, parseEnvAssignments, removeMcpServer } from './mcp';
import { addModel, listModels, removeModel } from './models';
import { pair } from './pair';
import { formatWorkspace } from './runner/format';
import { runRunner } from './runner/loop';
import {
  type Exec,
  type ExecOptions,
  formatStatus,
  installService,
  planService,
  programFor,
  serviceStatus,
  uninstallService,
} from './service';
import { VERSION } from './version';

export interface CliEnv {
  print(text: string): void;
  printError(text: string): void;
  home: string;
  platform: string;
  arch: string;
  uid: number;
  execPath: string;
  mainPath: string;
  pathEnv: string | undefined;
  exec: Exec;
  signal: AbortSignal;
}

export const USAGE = `usage:
  hector pair <server> [--name <name>] [--capabilities shell,fs] [--config <path>]
  hector runner run [--sandbox] [--config <path>]
  hector runner format-workspace
  hector runner install [--dry-run] [--config <path>]
  hector runner uninstall [--dry-run] [--config <path>]
  hector runner status [--config <path>]
  hector runner models add <id> <baseUrl> [--api-key <key>] [--config <path>]
  hector runner models list [--config <path>]
  hector runner models remove <id> [--config <path>]
  hector runner mcp add <name> [--env NAME=value]... [--cwd <dir>] [--config <path>] -- <command> [args...]
  hector runner mcp list [--config <path>]
  hector runner mcp remove <name> [--config <path>]
  hector runner browser install
  hector runner browser enable [--config <path>]
  hector runner browser disable [--config <path>]
  hector runner browser doctor
  hector version`;

export async function defaultExec(args: string[], options?: ExecOptions): Promise<{ code: number; stdout: string }> {
  const proc = Bun.spawn(args, {
    stdin: 'ignore',
    stdout: 'pipe',
    stderr: 'inherit',
    env: { ...process.env, ...options?.env },
  });
  const [stdout, code] = await Promise.all([new Response(proc.stdout).text(), proc.exited]);
  return { code, stdout };
}

export function defaultEnv(signal: AbortSignal): CliEnv {
  return {
    print: (text) => console.log(text),
    printError: (text) => console.error(text),
    home: homedir(),
    platform: process.platform,
    arch: process.arch,
    uid: process.getuid?.() ?? 0,
    execPath: process.execPath,
    mainPath: Bun.main,
    pathEnv: process.env.PATH,
    exec: defaultExec,
    signal,
  };
}

function timestamped(print: (text: string) => void): (line: string) => void {
  return (line) => print(`${new Date().toISOString()} ${line}`);
}

const options = {
  config: { type: 'string' },
  name: { type: 'string' },
  capabilities: { type: 'string' },
  'api-key': { type: 'string' },
  env: { type: 'string', multiple: true },
  cwd: { type: 'string' },
  sandbox: { type: 'boolean', default: false },
  'dry-run': { type: 'boolean', default: false },
  help: { type: 'boolean', short: 'h', default: false },
  version: { type: 'boolean', short: 'v', default: false },
} as const;

function parse(argv: string[]) {
  return parseArgs({ args: argv, options, allowPositionals: true });
}

class UsageError extends Error {}

export async function run(argv: string[], env: CliEnv): Promise<number> {
  let parsed: ReturnType<typeof parse>;
  try {
    parsed = parse(argv);
  } catch (err) {
    env.printError(err instanceof Error ? err.message : String(err));
    env.printError(USAGE);
    return 2;
  }
  const { values, positionals } = parsed;
  const [command, subcommand] = positionals;
  const configPath = values.config ?? defaultConfigPath(env.home);

  if (values.help) {
    env.print(USAGE);
    return 0;
  }
  if (command === 'version' || (command === undefined && values.version)) {
    env.print(`hector ${VERSION}`);
    return 0;
  }

  try {
    if (command === 'pair') {
      const server = positionals[1];
      if (server === undefined) throw new UsageError('pair needs a server, e.g. `hector pair hector.example.com`');
      await pair({
        server,
        configPath,
        name: values.name,
        capabilities: values.capabilities
          ?.split(',')
          .map((item) => item.trim())
          .filter((item) => item !== ''),
        platform: `${env.platform}-${env.arch}`,
        home: env.home,
        print: env.print,
      });
      return 0;
    }
    if (command === 'runner' && subcommand !== undefined) {
      if (subcommand === 'models') return await modelsCommand(positionals.slice(2), values['api-key'], configPath, env);
      if (subcommand === 'browser') return await browserCommand(positionals.slice(2), configPath, env);
      if (subcommand === 'mcp') {
        return await mcpCommand(positionals.slice(2), { env: values.env ?? [], cwd: values.cwd }, configPath, env);
      }
      return await runnerCommand(subcommand, values, configPath, env);
    }
  } catch (err) {
    if (err instanceof UsageError) {
      env.printError(err.message);
      env.printError(USAGE);
      return 2;
    }
    env.printError(`hector: ${err instanceof Error ? err.message : String(err)}`);
    return 1;
  }
  env.printError(USAGE);
  return 2;
}

async function runnerCommand(
  subcommand: string,
  values: { sandbox: boolean; 'dry-run': boolean; config?: string | undefined },
  configPath: string,
  env: CliEnv,
): Promise<number> {
  if (subcommand === 'run') {
    const config = await readConfig(configPath, { sandbox: values.sandbox, home: env.home });
    await runRunner({
      config,
      configPath,
      sandbox: values.sandbox,
      version: VERSION,
      platform: `${env.platform}-${env.arch}`,
      signal: env.signal,
      home: env.home,
      log: timestamped(env.print),
    });
    return 0;
  }
  if (subcommand === 'format-workspace') {
    const file = await formatWorkspace(SANDBOX_WORKSPACE);
    env.print(`wrote ${file}`);
    return 0;
  }
  const plan = () =>
    planService({
      platform: env.platform,
      home: env.home,
      uid: env.uid,
      program: programFor(env.execPath, env.mainPath),
      configPath: values.config,
      pathEnv: env.pathEnv,
    });
  if (subcommand === 'install') {
    await installService(plan(), { print: env.print, exec: env.exec, dryRun: values['dry-run'] });
    return 0;
  }
  if (subcommand === 'uninstall') {
    await uninstallService(plan(), { print: env.print, exec: env.exec, dryRun: values['dry-run'] });
    return 0;
  }
  if (subcommand === 'status') {
    const report = await serviceStatus(plan(), env.exec, configPath, env.home);
    for (const line of formatStatus(report)) env.print(line);
    return 0;
  }
  throw new UsageError(`unknown runner command: ${subcommand}`);
}

async function modelsCommand(
  args: string[],
  apiKey: string | undefined,
  configPath: string,
  env: CliEnv,
): Promise<number> {
  const [action, id, baseUrl] = args;
  if (action === 'add') {
    if (id === undefined || baseUrl === undefined) throw new UsageError('models add needs <id> and <baseUrl>');
    await addModel(configPath, { id, baseUrl, apiKey });
    env.print(`added model ${id}; restart the runner to apply`);
    return 0;
  }
  if (action === 'remove') {
    if (id === undefined) throw new UsageError('models remove needs <id>');
    if (!(await removeModel(configPath, id))) throw new Error(`no model with id ${id}`);
    env.print(`removed model ${id}; restart the runner to apply`);
    return 0;
  }
  if (action === 'list') {
    const models = await listModels(configPath);
    if (models.length === 0) env.print('no models configured');
    for (const model of models) env.print(`${model.id}  ${model.baseUrl}`);
    return 0;
  }
  throw new UsageError(`unknown models command: ${action ?? ''}`);
}

async function browserCommand(args: string[], configPath: string, env: CliEnv): Promise<number> {
  const [action] = args;
  if (action === 'install') {
    await installBrowser({ exec: env.exec, print: env.print });
    return 0;
  }
  if (action === 'doctor') {
    await doctorBrowser({ print: env.print });
    return 0;
  }
  if (action === 'enable' || action === 'disable') {
    const enabled = action === 'enable';
    const state = enabled ? 'enabled' : 'disabled';
    if (await setBrowserEnabled(configPath, enabled)) {
      env.print(`browser.enabled set to ${enabled} in ${configPath}; restart the runner to apply`);
    } else {
      env.print(`browser is already ${state} in ${configPath}`);
    }
    return 0;
  }
  throw new UsageError(`unknown browser command: ${action ?? ''}`);
}

async function mcpCommand(
  args: string[],
  flags: { env: string[]; cwd: string | undefined },
  configPath: string,
  env: CliEnv,
): Promise<number> {
  const [action, name, command, ...commandArgs] = args;
  if (action === 'add') {
    if (name === undefined || command === undefined) {
      throw new UsageError('mcp add needs <name> and a command after `--`');
    }
    await addMcpServer(configPath, {
      name,
      command,
      args: commandArgs,
      env: parseEnvAssignments(flags.env),
      cwd: flags.cwd,
    });
    env.print(`added MCP server ${name}; restart the runner to apply`);
    return 0;
  }
  if (action === 'remove') {
    if (name === undefined) throw new UsageError('mcp remove needs <name>');
    if (!(await removeMcpServer(configPath, name))) throw new Error(`no MCP server named ${name}`);
    env.print(`removed MCP server ${name}; restart the runner to apply`);
    return 0;
  }
  if (action === 'list') {
    const servers = await listMcpServers(configPath);
    if (servers.length === 0) env.print('no MCP servers configured');
    for (const entry of servers) env.print(describeMcpServer(entry.name, entry.server));
    return 0;
  }
  throw new UsageError(`unknown mcp command: ${action ?? ''}`);
}
