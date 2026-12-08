import { join } from 'node:path';
import { VERSION } from '../version';

export const WORKSPACE_MARKER = '.hector-workspace';

export async function formatWorkspace(workspaceDir: string): Promise<string> {
  const file = join(workspaceDir, WORKSPACE_MARKER);
  await Bun.write(file, `hector-workspace ${VERSION}\n`);
  return file;
}
