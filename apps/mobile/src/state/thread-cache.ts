import type { ThreadDetail } from '@hector/protocol';

const threadCache = new Map<string, ThreadDetail>();

export function cachedThread(id: string): ThreadDetail | undefined {
  return threadCache.get(id);
}

export function cacheThread(detail: ThreadDetail): void {
  threadCache.set(detail.thread.id, detail);
}

export function forgetThread(id: string): void {
  threadCache.delete(id);
}
