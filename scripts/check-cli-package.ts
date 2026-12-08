import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { archivePath, hostTarget, packageCli } from './package-cli';

const target = hostTarget();
if (!existsSync(archivePath(target))) packageCli([target]);

const unpacked = realpathSync(mkdtempSync(join(tmpdir(), 'hector-package-check-')));
const home = join(unpacked, 'home');
mkdirSync(home);
const bin = join(unpacked, 'bin');
mkdirSync(bin);

try {
  const unpack = Bun.spawnSync(['tar', '-xzf', archivePath(target), '-C', bin]);
  if (unpack.exitCode !== 0) throw new Error('could not unpack the archive');
  const doctor = Bun.spawnSync([join(bin, 'hector'), 'runner', 'browser', 'doctor'], {
    cwd: unpacked,
    env: { PATH: process.env.PATH ?? '', HOME: home },
    stdout: 'pipe',
    stderr: 'inherit',
  });
  const output = doctor.stdout.toString();
  console.log(output.trimEnd());
  if (doctor.exitCode !== 0) throw new Error(`hector runner browser doctor exited with ${doctor.exitCode}`);
  if (!output.includes(join(bin, 'playwright-mcp')))
    throw new Error('the packaged binary did not use its bundled playwright-mcp');
  if (!output.includes('browser_navigate'))
    throw new Error('the packaged browser MCP server did not list browser_navigate');
  console.log(`packaged ${target} binary starts the browser MCP server and lists its tools`);
} finally {
  rmSync(unpacked, { recursive: true, force: true });
}
