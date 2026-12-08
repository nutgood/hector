import type { MemoryScope } from '@hector/protocol';

export function memoryRouteParams(scope: MemoryScope, path: string): { scope: MemoryScope; _splat: string } {
  return { scope, _splat: path.replace(/\.md$/, '') };
}
