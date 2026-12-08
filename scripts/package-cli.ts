import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

export const TARGETS = ['darwin-arm64', 'darwin-x64', 'linux-x64', 'linux-arm64'] as const;
export type Target = (typeof TARGETS)[number];

const root = dirname(import.meta.dir);
const stage = join(root, 'dist', 'package');
const outDir = join(root, 'dist', 'cli');

export function hostTarget(): Target {
  const target = `${process.platform}-${process.arch}`;
  const found = TARGETS.find((candidate) => candidate === target);
  if (found === undefined) throw new Error(`no release target for ${target}`);
  return found;
}

export function archivePath(target: Target): string {
  return join(outDir, `hector-${target}.tar.gz`);
}

function run(command: string[], cwd: string): void {
  const result = Bun.spawnSync(command, { cwd, stdout: 'inherit', stderr: 'inherit' });
  if (result.exitCode !== 0) throw new Error(`${command.join(' ')} failed with exit code ${result.exitCode}`);
}

interface PackageJson {
  version: string;
  dependencies: Record<string, string>;
}

function readJson(path: string): PackageJson {
  const json: PackageJson = JSON.parse(readFileSync(path, 'utf8'));
  return json;
}

function installPlaywrightMcp(dir: string): void {
  const cliDir = join(root, 'apps', 'cli');
  const version = readJson(join(cliDir, 'package.json')).dependencies['@playwright/mcp'];
  const installed = readJson(join(cliDir, 'node_modules', '@playwright', 'mcp', 'package.json'));
  if (version === undefined || installed.version !== version) {
    throw new Error('run `bun install --frozen-lockfile` so @playwright/mcp matches apps/cli/package.json');
  }
  mkdirSync(dir, { recursive: true });
  const pins = { '@playwright/mcp': version, ...installed.dependencies };
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ private: true, dependencies: pins }));
  run(['bun', 'install', '--production', '--ignore-scripts', '--linker', 'hoisted'], dir);
  rmSync(join(dir, 'package.json'));
  rmSync(join(dir, 'bun.lock'), { force: true });
}

function packageTarget(target: Target, playwrightMcp: string): void {
  const dir = join(stage, `hector-${target}`);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  run(
    [
      'bun',
      'build',
      '--compile',
      '--minify',
      `--target=bun-${target}`,
      'apps/cli/src/main.ts',
      '--outfile',
      join(dir, 'hector'),
    ],
    root,
  );
  cpSync(playwrightMcp, join(dir, 'playwright-mcp'), { recursive: true });
  mkdirSync(outDir, { recursive: true });
  run(['tar', '-czf', archivePath(target), '-C', dir, 'hector', 'playwright-mcp'], root);
  console.log(`wrote ${archivePath(target)}`);
}

export function packageCli(targets: Target[]): void {
  const playwrightMcp = join(stage, 'playwright-mcp');
  rmSync(playwrightMcp, { recursive: true, force: true });
  installPlaywrightMcp(playwrightMcp);
  for (const target of targets) packageTarget(target, playwrightMcp);
}

function parseTargets(args: string[]): Target[] {
  if (args.length === 0) return [hostTarget()];
  return args.map((arg) => {
    const found = TARGETS.find((target) => target === arg);
    if (found === undefined) throw new Error(`unknown target ${arg}; expected one of ${TARGETS.join(', ')}`);
    return found;
  });
}

if (import.meta.main) packageCli(parseTargets(Bun.argv.slice(2)));
