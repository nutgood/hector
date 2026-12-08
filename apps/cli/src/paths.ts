import { lstat, realpath } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';

export type PathErrorCode = 'path_denied' | 'not_found';

export class PathError extends Error {
  readonly code: PathErrorCode;

  constructor(code: PathErrorCode, message: string) {
    super(message);
    this.name = 'PathError';
    this.code = code;
  }
}

export interface PathPolicy {
  allowedDirs: string[];
  deniedPaths: string[];
}

const HOME_DENIED = [
  '.ssh',
  '.gnupg',
  'Library/Keychains',
  '.config/hector',
  'Library/Application Support/Google/Chrome',
  'Library/Application Support/BraveSoftware',
  'Library/Application Support/Arc',
  'Library/Application Support/Microsoft Edge',
  'Library/Application Support/Firefox',
  '.config/google-chrome',
  '.config/chromium',
  '.config/BraveSoftware',
  '.mozilla/firefox',
  'snap/firefox/common/.mozilla/firefox',
];

const OUTSIDE = 'Path is outside the allowed directories';
const DENIED = 'Path is not accessible';

export function createPathPolicy(opts: {
  allowedDirs: string[];
  home: string;
  sandbox: boolean;
  extraDenied?: string[];
}): PathPolicy {
  const homeDenied = opts.sandbox ? [] : HOME_DENIED.map((entry) => join(opts.home, entry));
  return {
    allowedDirs: opts.allowedDirs.map((dir) => resolve(expandHome(dir, opts.home))),
    deniedPaths: [...homeDenied, ...(opts.extraDenied ?? []).map((entry) => resolve(entry))],
  };
}

export function expandHome(path: string, home: string): string {
  if (path === '~') return home;
  if (path.startsWith('~/')) return join(home, path.slice(2));
  return path;
}

export function isInside(parent: string, child: string): boolean {
  const rel = relative(parent, child);
  if (rel === '') return true;
  return rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
}

function sameOrInside(parent: string, child: string): boolean {
  return isInside(parent.toLowerCase(), child.toLowerCase());
}

function isMissing(err: unknown): boolean {
  return typeof err === 'object' && err !== null && 'code' in err && (err.code === 'ENOENT' || err.code === 'ENOTDIR');
}

async function exists(path: string): Promise<boolean> {
  try {
    await lstat(path);
    return true;
  } catch (err) {
    if (isMissing(err)) return false;
    throw err;
  }
}

async function resolveNearest(absolute: string): Promise<{ real: string; exists: boolean }> {
  const missing: string[] = [];
  let candidate = absolute;
  for (;;) {
    try {
      return { real: join(await realpath(candidate), ...missing), exists: missing.length === 0 };
    } catch (err) {
      if (!isMissing(err)) throw err;
      if (await exists(candidate)) throw new PathError('path_denied', DENIED);
      const parent = dirname(candidate);
      if (parent === candidate) throw new PathError('not_found', 'Path does not exist');
      missing.unshift(basename(candidate));
      candidate = parent;
    }
  }
}

async function realAllowedDirs(policy: PathPolicy): Promise<string[]> {
  const dirs: string[] = [];
  for (const dir of policy.allowedDirs) {
    try {
      dirs.push((await resolveNearest(dir)).real);
    } catch (err) {
      if (!(err instanceof PathError)) throw err;
    }
  }
  return dirs;
}

async function denyRoots(policy: PathPolicy): Promise<string[]> {
  const roots = new Set(policy.deniedPaths);
  for (const entry of policy.deniedPaths) {
    try {
      roots.add((await resolveNearest(entry)).real);
    } catch (err) {
      if (!(err instanceof PathError)) throw err;
    }
  }
  return [...roots];
}

function hasEnvSegment(root: string, path: string): boolean {
  return relative(root, path)
    .split(sep)
    .some((segment) => segment.toLowerCase().startsWith('.env'));
}

function assertPermitted(path: string, allowed: string[], denied: string[]): void {
  const root = allowed.find((dir) => isInside(dir, path));
  if (root === undefined) throw new PathError('path_denied', OUTSIDE);
  if (hasEnvSegment(root, path) || denied.some((entry) => sameOrInside(entry, path))) {
    throw new PathError('path_denied', DENIED);
  }
}

function absoluteFor(policy: PathPolicy, home: string, input: string): string {
  const primary = policy.allowedDirs[0];
  if (primary === undefined) throw new PathError('path_denied', OUTSIDE);
  return resolve(primary, expandHome(input, home));
}

export interface PathResolver {
  existing(input: string): Promise<string>;
  forWrite(input: string): Promise<string>;
}

export function createPathResolver(policy: PathPolicy, home: string): PathResolver {
  async function check(input: string, mustExist: boolean): Promise<string> {
    const absolute = absoluteFor(policy, home, input);
    const [allowed, denied] = await Promise.all([realAllowedDirs(policy), denyRoots(policy)]);
    const target = await resolveNearest(absolute);
    assertPermitted(target.real, allowed, denied);
    if (mustExist && !target.exists) throw new PathError('not_found', 'Path does not exist');
    return target.real;
  }
  return {
    existing: (input) => check(input, true),
    forWrite: (input) => check(input, false),
  };
}
