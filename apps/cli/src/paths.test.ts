import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createPathPolicy, createPathResolver, expandHome, isInside, PathError, type PathResolver } from './paths';

let root: string;
let home: string;
let work: string;
let outside: string;
let resolver: PathResolver;
let sandboxResolver: PathResolver;

const homeDenied = [
  '.ssh',
  '.ssh/id_ed25519',
  '.gnupg',
  '.gnupg/private-keys-v1.d/key',
  'Library/Keychains',
  'Library/Keychains/login.keychain-db',
  '.config/hector',
  '.config/hector/runner.json',
  'Library/Application Support/Google/Chrome',
  'Library/Application Support/Google/Chrome/Default/Cookies',
  'Library/Application Support/BraveSoftware/Brave-Browser',
  'Library/Application Support/Arc/User Data',
  'Library/Application Support/Microsoft Edge/Default',
  'Library/Application Support/Firefox/Profiles/x.default/key4.db',
  '.config/google-chrome/Default',
  '.config/chromium/Default',
  '.config/BraveSoftware/Brave-Browser',
  '.mozilla/firefox',
  '.mozilla/firefox/abcd.default-release/logins.json',
  'snap/firefox/common/.mozilla/firefox',
  'snap/firefox/common/.mozilla/firefox/abcd.default/cookies.sqlite',
];

beforeAll(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'hector-paths-')));
  home = join(root, 'home');
  work = join(home, 'work');
  outside = join(root, 'outside');
  await mkdir(join(work, 'src'), { recursive: true });
  await mkdir(outside, { recursive: true });
  await writeFile(join(work, 'src', 'a.txt'), 'a');
  await writeFile(join(outside, 'secret.txt'), 's');
  await writeFile(join(work, '.env'), 'k=v');
  await mkdir(join(work, '.envs'), { recursive: true });
  await mkdir(join(work, 'proj', 'sub'), { recursive: true });
  await writeFile(join(work, 'proj', '.env.local'), 'k=v');
  await mkdir(join(home, '.ssh'), { recursive: true });
  await writeFile(join(home, '.ssh', 'id_ed25519'), 'key');
  await symlink(outside, join(work, 'escape-dir'));
  await symlink(join(outside, 'secret.txt'), join(work, 'escape-file'));
  await symlink(join(outside, 'missing.txt'), join(work, 'dangling'));
  await symlink(join(home, '.ssh'), join(work, 'to-ssh'));
  await symlink(join(work, 'src'), join(work, 'inside-link'));
  await symlink('..', join(work, 'up'));
  await symlink(join(work, 'loop-b'), join(work, 'loop-a'));
  await symlink(join(work, 'loop-a'), join(work, 'loop-b'));
  await symlink(work, join(root, 'work-alias'));
  const policy = createPathPolicy({ allowedDirs: [work], home, sandbox: false });
  resolver = createPathResolver(policy, home);
  sandboxResolver = createPathResolver(createPathPolicy({ allowedDirs: [work], home, sandbox: true }), home);
});

afterAll(async () => {
  await rm(root, { recursive: true, force: true });
});

async function outcome(run: Promise<string>): Promise<string> {
  try {
    return await run;
  } catch (err) {
    if (err instanceof PathError) return err.code;
    if (typeof err === 'object' && err !== null && 'code' in err && err.code === 'ELOOP') return 'io_error';
    throw err;
  }
}

describe('existing paths', () => {
  const cases: Record<string, () => [string, string]> = {
    'absolute file inside': () => [join(work, 'src', 'a.txt'), join(work, 'src', 'a.txt')],
    'the allowed dir itself': () => [work, work],
    'relative to the primary dir': () => ['src/a.txt', join(work, 'src', 'a.txt')],
    'dot segments that stay inside': () => ['src/../src/./a.txt', join(work, 'src', 'a.txt')],
    'empty string is the primary dir': () => ['', work],
    'tilde paths expand to home': () => ['~/work/src/a.txt', join(work, 'src', 'a.txt')],
    'symlink that stays inside': () => ['inside-link/a.txt', join(work, 'src', 'a.txt')],
    'absolute file outside': () => [join(outside, 'secret.txt'), 'path_denied'],
    'parent of the allowed dir': () => [home, 'path_denied'],
    'dot dot traversal out': () => ['../../outside/secret.txt', 'path_denied'],
    'absolute dot dot traversal': () => [`${work}/src/../../../outside/secret.txt`, 'path_denied'],
    'sibling with a shared prefix': () => [`${work}-evil/x`, 'path_denied'],
    root: () => ['/', 'path_denied'],
    'symlinked directory escaping': () => ['escape-dir/secret.txt', 'path_denied'],
    'symlinked directory itself': () => ['escape-dir', 'path_denied'],
    'symlinked file escaping': () => ['escape-file', 'path_denied'],
    'dangling symlink escaping': () => ['dangling', 'path_denied'],
    'symlink to a denied dir inside home': () => ['to-ssh/id_ed25519', 'path_denied'],
    'symlink that climbs out via dot dot': () => ['up/outside/secret.txt', 'path_denied'],
    'symlink loop': () => ['loop-a', 'io_error'],
    'missing file inside': () => ['src/nope.txt', 'not_found'],
    'missing file outside': () => [join(outside, 'nope.txt'), 'path_denied'],
    'dotenv file': () => ['.env', 'path_denied'],
    'dotenv variant file': () => ['proj/.env.local', 'path_denied'],
    'dotenv directory': () => ['.envs', 'path_denied'],
    'dotenv uppercase': () => ['.ENV', 'path_denied'],
    'ssh dir': () => [join(home, '.ssh', 'id_ed25519'), 'path_denied'],
    'allowed via an alias of the allowed dir': () => [
      join(root, 'work-alias', 'src', 'a.txt'),
      join(work, 'src', 'a.txt'),
    ],
  };
  for (const [name, build] of Object.entries(cases)) {
    test(name, async () => {
      const [input, expected] = build();
      expect(await outcome(resolver.existing(input))).toBe(expected);
    });
  }
});

describe('paths for writing', () => {
  const cases: Record<string, () => [string, string]> = {
    'new file in an existing dir': () => ['src/new.txt', join(work, 'src', 'new.txt')],
    'new file in new nested dirs': () => ['deep/er/new.txt', join(work, 'deep', 'er', 'new.txt')],
    'new file through a tilde path': () => ['~/work/new.txt', join(work, 'new.txt')],
    'overwrite an existing file': () => ['src/a.txt', join(work, 'src', 'a.txt')],
    'new file outside': () => [join(outside, 'new.txt'), 'path_denied'],
    'new nested dirs outside': () => [join(outside, 'a', 'b', 'c.txt'), 'path_denied'],
    'dot dot out of a new dir': () => ['newdir/../../outside/x.txt', 'path_denied'],
    'new file through a symlinked dir': () => ['escape-dir/new.txt', 'path_denied'],
    'new nested dirs through a symlinked dir': () => ['escape-dir/a/b.txt', 'path_denied'],
    'writing through an escaping symlink': () => ['escape-file', 'path_denied'],
    'writing through a dangling symlink': () => ['dangling', 'path_denied'],
    'new file under a denied dir': () => [join(home, '.ssh', 'authorized_keys'), 'path_denied'],
    'new dotenv file': () => ['.env.production', 'path_denied'],
    'new file in a new dotenv dir': () => ['.envrc/x', 'path_denied'],
    'new file in the home dir': () => [join(home, 'x.txt'), 'path_denied'],
  };
  for (const [name, build] of Object.entries(cases)) {
    test(name, async () => {
      const [input, expected] = build();
      expect(await outcome(resolver.forWrite(input))).toBe(expected);
    });
  }
});

describe('deny list', () => {
  for (const entry of homeDenied) {
    test(`${entry} is denied even when home is allowed`, async () => {
      const wide = createPathResolver(createPathPolicy({ allowedDirs: [home], home, sandbox: false }), home);
      expect(await outcome(wide.forWrite(join(home, entry)))).toBe('path_denied');
      expect(await outcome(wide.existing(join(home, entry)))).toBe('path_denied');
    });
  }

  test('the allowed dir can be home and ordinary files still resolve', async () => {
    const wide = createPathResolver(createPathPolicy({ allowedDirs: [home], home, sandbox: false }), home);
    expect(await wide.existing('work/src/a.txt')).toBe(join(work, 'src', 'a.txt'));
  });

  test('deny entries match case-insensitively', async () => {
    const wide = createPathResolver(createPathPolicy({ allowedDirs: [home], home, sandbox: false }), home);
    expect(await outcome(wide.forWrite(join(home, '.SSH', 'x')))).toBe('path_denied');
    expect(await outcome(wide.forWrite(join(home, 'LIBRARY', 'keychains', 'x')))).toBe('path_denied');
  });

  test('a lookalike sibling of a denied dir is allowed', async () => {
    const wide = createPathResolver(createPathPolicy({ allowedDirs: [home], home, sandbox: false }), home);
    expect(await outcome(wide.forWrite(join(home, '.ssh-notes', 'x')))).toBe(join(home, '.ssh-notes', 'x'));
    expect(await outcome(wide.forWrite(join(home, '.config', 'hector-other', 'x')))).toBe(
      join(home, '.config', 'hector-other', 'x'),
    );
  });

  test('a symlink to a denied dir is denied through its target', async () => {
    const link = join(home, 'alias-to-ssh');
    await symlink(join(home, '.ssh'), link);
    const wide = createPathResolver(createPathPolicy({ allowedDirs: [home], home, sandbox: false }), home);
    expect(await outcome(wide.existing(join(link, 'id_ed25519')))).toBe('path_denied');
  });

  test('a denied dir that is itself a symlink denies its target', async () => {
    const fakeHome = join(root, 'home2');
    const target = join(root, 'real-ssh');
    await mkdir(fakeHome, { recursive: true });
    await mkdir(target, { recursive: true });
    await writeFile(join(target, 'k'), 'k');
    await symlink(target, join(fakeHome, '.ssh'));
    const other = createPathResolver(
      createPathPolicy({ allowedDirs: [root], home: fakeHome, sandbox: false }),
      fakeHome,
    );
    expect(await outcome(other.existing(join(target, 'k')))).toBe('path_denied');
  });

  test('extra denied paths are enforced', async () => {
    const config = join(work, 'custom', 'runner.json');
    await mkdir(join(work, 'custom'), { recursive: true });
    await writeFile(config, '{}');
    const custom = createPathResolver(
      createPathPolicy({ allowedDirs: [work], home, sandbox: false, extraDenied: [config] }),
      home,
    );
    expect(await outcome(custom.existing(config))).toBe('path_denied');
    expect(await outcome(custom.existing('src/a.txt'))).toBe(join(work, 'src', 'a.txt'));
  });
});

describe('sandbox mode', () => {
  test('does not expand the home deny list', async () => {
    const sandboxHome = createPathResolver(createPathPolicy({ allowedDirs: [home], home, sandbox: true }), home);
    expect(await outcome(sandboxHome.forWrite(join(home, '.ssh', 'x')))).toBe(join(home, '.ssh', 'x'));
  });

  test('still enforces allowed dirs, symlink escapes and dotenv segments', async () => {
    expect(await outcome(sandboxResolver.existing('escape-dir/secret.txt'))).toBe('path_denied');
    expect(await outcome(sandboxResolver.existing(join(outside, 'secret.txt')))).toBe('path_denied');
    expect(await outcome(sandboxResolver.existing('.env'))).toBe('path_denied');
    expect(await outcome(sandboxResolver.existing('src/a.txt'))).toBe(join(work, 'src', 'a.txt'));
  });
});

describe('policy edge cases', () => {
  test('no allowed dirs denies everything', async () => {
    const none = createPathResolver(createPathPolicy({ allowedDirs: [], home, sandbox: false }), home);
    expect(await outcome(none.existing(work))).toBe('path_denied');
    expect(await outcome(none.forWrite(join(work, 'x')))).toBe('path_denied');
  });

  test('an allowed dir that does not exist yet admits new files under it', async () => {
    const later = join(work, 'later');
    const lazy = createPathResolver(createPathPolicy({ allowedDirs: [later], home, sandbox: false }), home);
    expect(await outcome(lazy.forWrite('x/y.txt'))).toBe(join(later, 'x', 'y.txt'));
    expect(await outcome(lazy.forWrite(join(work, 'x.txt')))).toBe('path_denied');
  });

  test('a later allowed dir is honoured for absolute paths', async () => {
    const two = createPathResolver(
      createPathPolicy({ allowedDirs: [join(work, 'src'), outside], home, sandbox: false }),
      home,
    );
    expect(await outcome(two.existing(join(outside, 'secret.txt')))).toBe(join(outside, 'secret.txt'));
    expect(await outcome(two.existing('a.txt'))).toBe(join(work, 'src', 'a.txt'));
  });

  test('an allowed dir reached through a symlink alias is compared by real path', async () => {
    const aliased = createPathResolver(
      createPathPolicy({ allowedDirs: [join(root, 'work-alias')], home, sandbox: false }),
      home,
    );
    expect(await outcome(aliased.existing('src/a.txt'))).toBe(join(work, 'src', 'a.txt'));
  });

  test('the error messages do not echo the requested path', async () => {
    const attempt = resolver.existing(join(outside, 'secret.txt'));
    await expect(attempt).rejects.toThrow(/^Path is outside the allowed directories$/);
  });
});

describe('helpers', () => {
  const insideCases: Record<string, [string, string, boolean]> = {
    same: ['/a/b', '/a/b', true],
    child: ['/a/b', '/a/b/c', true],
    sibling: ['/a/b', '/a/bc', false],
    parent: ['/a/b', '/a', false],
    'dot dot name that is not traversal': ['/a/b', '/a/b/..c', true],
    root: ['/', '/anything', true],
  };
  for (const [name, [parent, child, expected]] of Object.entries(insideCases)) {
    test(`isInside ${name}`, () => {
      expect(isInside(parent, child)).toBe(expected);
    });
  }

  test('expandHome only expands a leading tilde segment', () => {
    expect(expandHome('~', '/h')).toBe('/h');
    expect(expandHome('~/x', '/h')).toBe('/h/x');
    expect(expandHome('~x', '/h')).toBe('~x');
    expect(expandHome('a/~/x', '/h')).toBe('a/~/x');
  });
});
