import { type BrowserLauncher, playwrightMcpLauncher } from './runner/browser';
import type { Exec } from './service';

export function browserInstallCommand(launcher: BrowserLauncher): string[] {
  return [launcher.command, ...launcher.args, 'install-browser', 'chromium'];
}

export async function installBrowser(opts: {
  exec: Exec;
  print(text: string): void;
  launcher?: BrowserLauncher;
}): Promise<void> {
  const command = browserInstallCommand(opts.launcher ?? playwrightMcpLauncher());
  opts.print("installing Playwright's Chromium; this can take a few minutes");
  const result = await opts.exec(command);
  if (result.stdout.trim() !== '') opts.print(result.stdout.trimEnd());
  if (result.code !== 0) throw new Error(`browser install failed with exit code ${result.code}`);
  opts.print('browser installed; set "browser": { "enabled": true } in the runner config and restart the runner');
}
