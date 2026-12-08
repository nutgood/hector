import { mkdir, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { type ResolvedConfig, readConfig } from './config';

export const LAUNCHD_LABEL = 'org.hector.runner';
export const SYSTEMD_UNIT = 'hector-runner.service';
const DEFAULT_PATH = '/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin';

export interface Command {
  args: string[];
  ignoreFailure?: boolean;
}

export interface ServicePlan {
  platform: 'darwin' | 'linux';
  unitPath: string;
  unitContent: string;
  installCommands: Command[];
  uninstallCommands: Command[];
  postUninstallCommands: Command[];
  installNotes: string[];
  statusCommand: string[];
}

export interface PlanOptions {
  platform: string;
  home: string;
  uid: number;
  program: string[];
  configPath?: string;
  pathEnv?: string;
}

export interface ExecOptions {
  env?: Record<string, string> | undefined;
}

export type Exec = (args: string[], options?: ExecOptions) => Promise<{ code: number; stdout: string }>;

export interface ServiceIo {
  print(text: string): void;
  exec: Exec;
  dryRun: boolean;
}

function xml(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

function systemdQuote(arg: string): string {
  return /^[A-Za-z0-9_@%+=:,./-]+$/.test(arg) ? arg : `"${arg.replaceAll('\\', '\\\\').replaceAll('"', '\\"')}"`;
}

function runnerArgs(opts: PlanOptions): string[] {
  const args = [...opts.program, 'runner', 'run'];
  if (opts.configPath !== undefined) args.push('--config', opts.configPath);
  return args;
}

function launchdPlist(opts: PlanOptions): string {
  const log = join(opts.home, 'Library', 'Logs', 'hector-runner.log');
  const args = runnerArgs(opts)
    .map((arg) => `    <string>${xml(arg)}</string>`)
    .join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${LAUNCHD_LABEL}</string>
  <key>ProgramArguments</key>
  <array>
${args}
  </array>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key>
    <string>${xml(opts.pathEnv ?? DEFAULT_PATH)}</string>
  </dict>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <true/>
  <key>StandardOutPath</key>
  <string>${xml(log)}</string>
  <key>StandardErrorPath</key>
  <string>${xml(log)}</string>
</dict>
</plist>
`;
}

function systemdUnit(opts: PlanOptions): string {
  return `[Unit]
Description=Hector runner
After=network-online.target
Wants=network-online.target

[Service]
ExecStart=${runnerArgs(opts).map(systemdQuote).join(' ')}
Environment=PATH=${systemdQuote(opts.pathEnv ?? DEFAULT_PATH)}
Restart=always
RestartSec=5

[Install]
WantedBy=default.target
`;
}

export function planService(opts: PlanOptions): ServicePlan {
  if (opts.platform === 'darwin') {
    const unitPath = join(opts.home, 'Library', 'LaunchAgents', `${LAUNCHD_LABEL}.plist`);
    const domain = `gui/${opts.uid}`;
    return {
      platform: 'darwin',
      unitPath,
      unitContent: launchdPlist(opts),
      installCommands: [
        { args: ['launchctl', 'bootout', `${domain}/${LAUNCHD_LABEL}`], ignoreFailure: true },
        { args: ['launchctl', 'bootstrap', domain, unitPath] },
      ],
      uninstallCommands: [{ args: ['launchctl', 'bootout', `${domain}/${LAUNCHD_LABEL}`], ignoreFailure: true }],
      postUninstallCommands: [],
      installNotes: [`Logs: ${join(opts.home, 'Library', 'Logs', 'hector-runner.log')}`],
      statusCommand: ['launchctl', 'print', `${domain}/${LAUNCHD_LABEL}`],
    };
  }
  if (opts.platform === 'linux') {
    return {
      platform: 'linux',
      unitPath: join(opts.home, '.config', 'systemd', 'user', SYSTEMD_UNIT),
      unitContent: systemdUnit(opts),
      installCommands: [
        { args: ['systemctl', '--user', 'daemon-reload'] },
        { args: ['systemctl', '--user', 'enable', '--now', SYSTEMD_UNIT] },
      ],
      uninstallCommands: [{ args: ['systemctl', '--user', 'disable', '--now', SYSTEMD_UNIT], ignoreFailure: true }],
      postUninstallCommands: [{ args: ['systemctl', '--user', 'daemon-reload'], ignoreFailure: true }],
      installNotes: [
        'To keep the runner up after you log out: loginctl enable-linger $USER',
        `Logs: journalctl --user -u ${SYSTEMD_UNIT}`,
      ],
      statusCommand: ['systemctl', '--user', 'is-active', SYSTEMD_UNIT],
    };
  }
  throw new Error(`unsupported platform: ${opts.platform}`);
}

export function programFor(execPath: string, mainPath: string): string[] {
  const compiled = mainPath.includes('$bunfs') || mainPath.includes('~BUN');
  return compiled ? [execPath] : [execPath, mainPath];
}

async function runAll(commands: Command[], io: ServiceIo): Promise<void> {
  for (const command of commands) {
    if (io.dryRun) {
      io.print(`$ ${command.args.join(' ')}`);
      continue;
    }
    const result = await io.exec(command.args);
    if (result.code !== 0 && command.ignoreFailure !== true) {
      throw new Error(`${command.args.join(' ')} failed with exit code ${result.code}`);
    }
  }
}

export async function installService(plan: ServicePlan, io: ServiceIo): Promise<void> {
  if (io.dryRun) {
    io.print(`# would write ${plan.unitPath}`);
    io.print(plan.unitContent);
    io.print('# would run');
  } else {
    await mkdir(dirname(plan.unitPath), { recursive: true });
    await writeFile(plan.unitPath, plan.unitContent);
  }
  await runAll(plan.installCommands, io);
  if (!io.dryRun) io.print(`Installed ${plan.unitPath}`);
  for (const note of plan.installNotes) io.print(note);
}

export async function uninstallService(plan: ServicePlan, io: ServiceIo): Promise<void> {
  if (io.dryRun) io.print('# would run');
  await runAll(plan.uninstallCommands, io);
  if (io.dryRun) {
    io.print(`# would remove ${plan.unitPath}`);
    await runAll(plan.postUninstallCommands, io);
    return;
  }
  await rm(plan.unitPath, { force: true });
  await runAll(plan.postUninstallCommands, io);
  io.print(`Removed ${plan.unitPath}`);
}

async function fileExists(path: string): Promise<boolean> {
  return stat(path).then(
    () => true,
    () => false,
  );
}

export interface StatusReport {
  installed: boolean;
  running: boolean;
  unitPath: string;
  config: ResolvedConfig | undefined;
  configError: string | undefined;
}

export async function serviceStatus(
  plan: ServicePlan,
  exec: Exec,
  configPath: string,
  home: string,
): Promise<StatusReport> {
  const installed = await fileExists(plan.unitPath);
  let running = false;
  if (installed) {
    const result = await exec(plan.statusCommand).catch(() => ({ code: 1, stdout: '' }));
    running =
      plan.platform === 'darwin'
        ? result.code === 0 && /state = running/.test(result.stdout)
        : result.stdout.trim() === 'active';
  }
  try {
    return {
      installed,
      running,
      unitPath: plan.unitPath,
      config: await readConfig(configPath, { sandbox: false, home }),
      configError: undefined,
    };
  } catch (err) {
    return {
      installed,
      running,
      unitPath: plan.unitPath,
      config: undefined,
      configError: err instanceof Error ? err.message : String(err),
    };
  }
}

export function formatStatus(report: StatusReport): string[] {
  const lines = [
    `installed: ${report.installed ? 'yes' : 'no'}${report.installed ? ` (${report.unitPath})` : ''}`,
    `running: ${report.running ? 'yes' : 'no'}`,
  ];
  if (report.config === undefined) {
    lines.push(`config: ${report.configError ?? 'not found'}`);
    return lines;
  }
  lines.push(
    `server: ${report.config.server}`,
    `runner id: ${report.config.runnerId}`,
    `allowed dirs: ${report.config.allowedDirs.join(', ')}`,
    `capabilities: ${report.config.capabilities.join(', ')}`,
  );
  return lines;
}
