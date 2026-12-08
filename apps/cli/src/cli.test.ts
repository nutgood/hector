import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type CliEnv, run } from './cli';
import { VERSION } from './version';

let home: string;

beforeAll(async () => {
  home = await mkdtemp(join(tmpdir(), 'hector-cli-test-'));
});

afterAll(async () => {
  await rm(home, { recursive: true, force: true });
});

function harness(overrides: Partial<CliEnv> = {}) {
  const out: string[] = [];
  const err: string[] = [];
  const executed: string[][] = [];
  const execEnvs: (Record<string, string> | undefined)[] = [];
  const env: CliEnv = {
    print: (text) => out.push(text),
    printError: (text) => err.push(text),
    home,
    platform: 'darwin',
    arch: 'arm64',
    uid: 501,
    execPath: '/usr/local/bin/hector',
    mainPath: '/$bunfs/root/hector',
    pathEnv: '/usr/local/bin:/usr/bin',
    exec: async (args, options) => {
      executed.push(args);
      execEnvs.push(options?.env);
      return { code: 0, stdout: '' };
    },
    signal: new AbortController().signal,
    ...overrides,
  };
  return { env, out, err, executed, execEnvs };
}

const RUNNER_ID = '7c0d4e6a-35a1-4b8e-9b6f-0f5a2c1d9e01';

const exists = (path: string) =>
  stat(path).then(
    () => true,
    () => false,
  );

describe('install --dry-run', () => {
  test('darwin prints a launchd agent and launchctl commands and installs nothing', async () => {
    const h = harness();
    expect(await run(['runner', 'install', '--dry-run'], h.env)).toBe(0);
    const plist = join(home, 'Library', 'LaunchAgents', 'org.hector.runner.plist');
    expect(h.out.join('\n')).toBe(`# would write ${plist}
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>org.hector.runner</string>
  <key>ProgramArguments</key>
  <array>
    <string>/usr/local/bin/hector</string>
    <string>runner</string>
    <string>run</string>
  </array>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key>
    <string>/usr/local/bin:/usr/bin</string>
  </dict>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <true/>
  <key>StandardOutPath</key>
  <string>${join(home, 'Library', 'Logs', 'hector-runner.log')}</string>
  <key>StandardErrorPath</key>
  <string>${join(home, 'Library', 'Logs', 'hector-runner.log')}</string>
</dict>
</plist>

# would run
$ launchctl bootout gui/501/org.hector.runner
$ launchctl bootstrap gui/501 ${plist}
Logs: ${join(home, 'Library', 'Logs', 'hector-runner.log')}`);
    expect(h.executed).toEqual([]);
    expect(await exists(plist)).toBe(false);
  });

  test('linux prints a systemd user unit and systemctl commands and installs nothing', async () => {
    const h = harness({ platform: 'linux', arch: 'x64', uid: 1000, pathEnv: '/usr/bin:/bin' });
    expect(await run(['runner', 'install', '--dry-run'], h.env)).toBe(0);
    const unit = join(home, '.config', 'systemd', 'user', 'hector-runner.service');
    expect(h.out.join('\n')).toBe(`# would write ${unit}
[Unit]
Description=Hector runner
After=network-online.target
Wants=network-online.target

[Service]
ExecStart=/usr/local/bin/hector runner run
Environment=PATH=/usr/bin:/bin
Restart=always
RestartSec=5

[Install]
WantedBy=default.target

# would run
$ systemctl --user daemon-reload
$ systemctl --user enable --now hector-runner.service
To keep the runner up after you log out: loginctl enable-linger $USER
Logs: journalctl --user -u hector-runner.service`);
    expect(h.executed).toEqual([]);
    expect(await exists(unit)).toBe(false);
  });

  test('--config is passed through to the service command line', async () => {
    const h = harness({ platform: 'linux' });
    await run(['runner', 'install', '--dry-run', '--config', '/tmp/my runner.json'], h.env);
    expect(h.out.join('\n')).toContain('ExecStart=/usr/local/bin/hector runner run --config "/tmp/my runner.json"');
    const mac = harness();
    await run(['runner', 'install', '--dry-run', '--config', '/tmp/a&b.json'], mac.env);
    expect(mac.out.join('\n')).toContain('<string>--config</string>\n    <string>/tmp/a&amp;b.json</string>');
  });

  test('a source checkout run uses the interpreter and script as the program', async () => {
    const h = harness({ execPath: '/opt/bun', mainPath: '/src/apps/cli/src/main.ts' });
    await run(['runner', 'install', '--dry-run'], h.env);
    expect(h.out.join('\n')).toContain(
      '<string>/opt/bun</string>\n    <string>/src/apps/cli/src/main.ts</string>\n    <string>runner</string>',
    );
  });

  const uninstallCases: Record<string, [Partial<CliEnv>, string[]]> = {
    darwin: [{}, ['# would run', '$ launchctl bootout gui/501/org.hector.runner']],
    linux: [
      { platform: 'linux' },
      ['# would run', '$ systemctl --user disable --now hector-runner.service', '$ systemctl --user daemon-reload'],
    ],
  };
  for (const [name, [overrides, commands]] of Object.entries(uninstallCases)) {
    test(`uninstall --dry-run on ${name} prints the commands and runs nothing`, async () => {
      const h = harness(overrides);
      expect(await run(['runner', 'uninstall', '--dry-run'], h.env)).toBe(0);
      for (const command of commands) expect(h.out).toContain(command);
      expect(h.executed).toEqual([]);
    });
  }

  test('an unsupported platform fails', async () => {
    const h = harness({ platform: 'win32' });
    expect(await run(['runner', 'install', '--dry-run'], h.env)).toBe(1);
    expect(h.err.join('\n')).toContain('unsupported platform: win32');
  });
});

describe('status', () => {
  test('reports not installed and a missing config', async () => {
    const empty = await mkdtemp(join(tmpdir(), 'hector-cli-status-'));
    const h = harness({ home: empty });
    expect(await run(['runner', 'status'], h.env)).toBe(0);
    expect(h.out[0]).toBe('installed: no');
    expect(h.out[1]).toBe('running: no');
    expect(h.out[2]).toContain('cannot read');
    expect(h.executed).toEqual([]);
    await rm(empty, { recursive: true, force: true });
  });

  test('shows server, runner id and allowed dirs when installed and running', async () => {
    const live = await mkdtemp(join(tmpdir(), 'hector-cli-status-'));
    const unit = join(live, '.config', 'systemd', 'user', 'hector-runner.service');
    const configPath = join(live, 'runner.json');
    await Bun.write(unit, '[Unit]\n');
    await writeFile(
      configPath,
      JSON.stringify({
        server: 'https://hector.example.com',
        runnerId: '7c0fae18-9dd1-41c5-b40b-0fe8c12cd7dd',
        token: 'hcr_x',
        allowedDirs: ['/a', '/b'],
        capabilities: ['shell', 'fs'],
      }),
    );
    const h = harness({
      home: live,
      platform: 'linux',
      exec: async () => ({ code: 0, stdout: 'active\n' }),
    });
    expect(await run(['runner', 'status', '--config', configPath], h.env)).toBe(0);
    expect(h.out).toEqual([
      `installed: yes (${unit})`,
      'running: yes',
      'server: https://hector.example.com',
      'runner id: 7c0fae18-9dd1-41c5-b40b-0fe8c12cd7dd',
      'allowed dirs: /a, /b',
      'capabilities: shell, fs',
    ]);
    expect(h.out.join('\n')).not.toContain('hcr_x');
    await rm(live, { recursive: true, force: true });
  });
});

describe('top level', () => {
  test('version prints the package version', async () => {
    const h = harness();
    expect(await run(['version'], h.env)).toBe(0);
    expect(h.out).toEqual([`hector ${VERSION}`]);
  });

  const usageCases: Record<string, string[]> = {
    'no arguments': [],
    'unknown command': ['frobnicate'],
    'runner without a subcommand': ['runner'],
    'unknown runner subcommand': ['runner', 'explode'],
    'pair without a server': ['pair'],
    'unknown flag': ['--nope'],
  };
  for (const [name, argv] of Object.entries(usageCases)) {
    test(`${name} exits 2 with usage`, async () => {
      const h = harness();
      expect(await run(argv, h.env)).toBe(2);
      expect(h.err.join('\n')).toContain('hector pair <server>');
    });
  }

  test('runner run without a config explains how to pair', async () => {
    const h = harness({ home: await mkdtemp(join(tmpdir(), 'hector-cli-noconfig-')) });
    expect(await run(['runner', 'run'], h.env)).toBe(1);
    expect(h.err.join('\n')).toContain('hector pair <server>');
    await rm(h.env.home, { recursive: true, force: true });
  });
});

describe('runner browser', () => {
  test("install runs the Playwright MCP package's install-browser chromium as plain bun", async () => {
    const h = harness();
    expect(await run(['runner', 'browser', 'install'], h.env)).toBe(0);
    expect(h.executed).toHaveLength(1);
    expect(h.executed[0]?.slice(-3)).toEqual([expect.stringMatching(/cli\.js$/), 'install-browser', 'chromium']);
    expect(h.execEnvs).toEqual([{ BUN_BE_BUN: '1' }]);
    expect(h.out.at(-1)).toContain('hector runner browser enable');
  });

  test('enable and disable edit the runner config and say to restart', async () => {
    const configPath = join(home, 'browser-toggle.json');
    await writeFile(
      configPath,
      JSON.stringify({ server: 'https://h.example', runnerId: RUNNER_ID, token: 't', capabilities: ['shell'] }),
    );
    const h = harness();
    expect(await run(['runner', 'browser', 'enable', '--config', configPath], h.env)).toBe(0);
    expect(h.out.at(-1)).toContain('restart the runner');
    expect(JSON.parse(await readFile(configPath, 'utf8')).browser).toEqual({ enabled: true });
    expect(await run(['runner', 'browser', 'enable', '--config', configPath], h.env)).toBe(0);
    expect(h.out.at(-1)).toContain('already enabled');
    expect(await run(['runner', 'browser', 'disable', '--config', configPath], h.env)).toBe(0);
    expect(JSON.parse(await readFile(configPath, 'utf8')).browser).toEqual({ enabled: false });
  });

  test('enable without a config explains how to pair', async () => {
    const h = harness({ home: await mkdtemp(join(tmpdir(), 'hector-cli-noconfig-')) });
    expect(await run(['runner', 'browser', 'enable'], h.env)).toBe(1);
    expect(h.err.join('\n')).toContain('hector pair <server>');
    await rm(h.env.home, { recursive: true, force: true });
  });

  test('a failed install exits 1', async () => {
    const h = harness({ exec: async () => ({ code: 3, stdout: '' }) });
    expect(await run(['runner', 'browser', 'install'], h.env)).toBe(1);
    expect(h.err.join('\n')).toContain('exit code 3');
  });

  test('an unknown browser command is a usage error', async () => {
    const h = harness();
    expect(await run(['runner', 'browser', 'launch'], h.env)).toBe(2);
    expect(h.executed).toEqual([]);
  });
});
