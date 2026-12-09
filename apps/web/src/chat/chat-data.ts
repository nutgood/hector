import { listApprovals } from '@hector/client/approvals-api';
import { listThreads } from '@hector/client/chat-api';
import { listRunners } from '@hector/client/runners-api';
import { fetchModels } from '@hector/client/settings-api';
import type { Model, Runner, Thread, ThreadDetail } from '@hector/protocol';
import { useEffect } from 'react';
import { create } from 'zustand';
import { api } from '~/api';

const POLL_MS = 30_000;

type ThreadSearchState = { query: string; setQuery: (query: string) => void };

export const useThreadSearch = create<ThreadSearchState>((set) => ({
  query: '',
  setQuery: (query) => set({ query }),
}));

type ChatDataState = {
  threads: Thread[];
  threadsLoaded: boolean;
  models: Model[];
  runners: Runner[];
  sandboxEnabled: boolean;
  pendingThreadIds: ReadonlySet<string>;
  streamingThreadId: string | null;
  reloadThreads: () => Promise<void>;
  reloadModels: () => Promise<void>;
  reloadRunners: () => Promise<void>;
  reloadPending: () => Promise<void>;
  setStreamingThread: (id: string | null) => void;
  upsertThread: (thread: Thread) => void;
  removeThread: (id: string) => void;
};

export const useChatData = create<ChatDataState>((set) => ({
  threads: [],
  threadsLoaded: false,
  models: [],
  runners: [],
  sandboxEnabled: false,
  pendingThreadIds: new Set(),
  streamingThreadId: null,
  reloadThreads: async () => {
    try {
      set({ threads: await listThreads(api) });
    } finally {
      set({ threadsLoaded: true });
    }
  },
  reloadModels: async () => set({ models: (await fetchModels(api)).models }),
  reloadRunners: async () => {
    const roster = await listRunners(api);
    set({ runners: roster.items, sandboxEnabled: roster.sandboxEnabled });
  },
  reloadPending: async () =>
    set({ pendingThreadIds: new Set((await listApprovals(api, 'pending')).map((approval) => approval.threadId)) }),
  setStreamingThread: (id) => set({ streamingThreadId: id }),
  upsertThread: (thread) =>
    set((state) => ({
      threads: state.threads.some((item) => item.id === thread.id)
        ? state.threads.map((item) => (item.id === thread.id ? thread : item))
        : [thread, ...state.threads],
    })),
  removeThread: (id) => set((state) => ({ threads: state.threads.filter((item) => item.id !== id) })),
}));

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

function ignore(): void {}

export function useChatDataLoader(): void {
  useEffect(() => {
    const { reloadThreads, reloadModels, reloadRunners, reloadPending } = useChatData.getState();
    reloadModels().catch(ignore);
    const poll = () => {
      reloadThreads().catch(ignore);
      reloadRunners().catch(ignore);
      reloadPending().catch(ignore);
    };
    poll();
    const timer = setInterval(poll, POLL_MS);
    return () => clearInterval(timer);
  }, []);
}
