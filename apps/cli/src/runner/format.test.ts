import { expect, test } from 'bun:test';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { VERSION } from '../version';
import { formatWorkspace, WORKSPACE_MARKER } from './format';

test('formatWorkspace writes the marker file and reports its path', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'hector-format-'));
  try {
    const file = await formatWorkspace(dir);
    expect(file).toBe(join(dir, WORKSPACE_MARKER));
    expect(await readFile(file, 'utf8')).toBe(`hector-workspace ${VERSION}\n`);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
