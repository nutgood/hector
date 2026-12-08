import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadConfigFile, writeConfigJson } from './config';
import { type BrowserLauncher, createBrowserHost, playwrightMcpLauncher } from './runner/browser';
import type { Exec } from './service';

export function browserInstallCommand(launcher: BrowserLauncher): string[] {
  return [launcher.command, ...launcher.args, 'install-browser', 'chromium'];
}

export async function installBrowser(opts: {
  exec: Exec;
  print(text: string): void;
  launcher?: BrowserLauncher;
}): Promise<void> {
  const launcher = opts.launcher ?? playwrightMcpLauncher();
  opts.print("installing Playwright's Chromium; this can take a few minutes");
  const result = await opts.exec(browserInstallCommand(launcher), { env: launcher.env });
  if (result.stdout.trim() !== '') opts.print(result.stdout.trimEnd());
  if (result.code !== 0) throw new Error(`browser install failed with exit code ${result.code}`);
  opts.print('browser installed; run `hector runner browser enable` and restart the runner');
}

export async function doctorBrowser(opts: {
  print(text: string): void;
  launcher?: BrowserLauncher;
  processEnv?: NodeJS.ProcessEnv;
}): Promise<void> {
  const launcher = opts.launcher ?? playwrightMcpLauncher();
  opts.print(`playwright mcp: ${launcher.args[0]}`);
  const root = await mkdtemp(join(tmpdir(), 'hector-browser-doctor-'));
  const host = createBrowserHost({
    root,
    launch: { headless: true, systemChrome: false },
    launcher,
    processEnv: opts.processEnv ?? process.env,
    log: () => undefined,
  });
  try {
    const tools = await host.probe();
    if (tools.length === 0) throw new Error('the browser MCP server started but listed no tools');
    opts.print(`browser tools: ${tools.length} (${tools.map((tool) => tool.name).join(', ')})`);
  } finally {
    await host.stop();
    await rm(root, { recursive: true, force: true });
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export async function setBrowserEnabled(configPath: string, enabled: boolean): Promise<boolean> {
  await loadConfigFile(configPath);
  const raw: unknown = JSON.parse(await readFile(configPath, 'utf8'));
  if (!isRecord(raw)) throw new Error(`${configPath} is invalid`);
  const browser = isRecord(raw.browser) ? raw.browser : {};
  const before = browser.enabled === true;
  if (before === enabled) return false;
  await writeConfigJson(configPath, { ...raw, browser: { ...browser, enabled } });
  return true;
}
