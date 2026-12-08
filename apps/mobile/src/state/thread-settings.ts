import type { Approval, Thread } from '@hector/protocol';
import { createStore, useStore } from './store';

export interface RunnerBinding {
  runnerId: string | null;
  cwd: string | null;
}

export interface DraftSettings {
  model: string | null;
  binding: RunnerBinding;
}

export const NO_BINDING: RunnerBinding = { runnerId: null, cwd: null };

const EMPTY_DRAFT: DraftSettings = { model: null, binding: NO_BINDING };

const draftStore = createStore<DraftSettings>(EMPTY_DRAFT);
const threadsStore = createStore<Record<string, Thread>>({});

export function useDraftSettings(): DraftSettings {
  return useStore(draftStore);
}

export function updateDraft(change: Partial<DraftSettings>): void {
  draftStore.set({ ...draftStore.get(), ...change });
}

export function resetDraft(): void {
  draftStore.set(EMPTY_DRAFT);
}

export function publishThread(thread: Thread): void {
  threadsStore.set({ ...threadsStore.get(), [thread.id]: thread });
}

export function useThreadOverride(id: string | null): Thread | null {
  const threads = useStore(threadsStore);
  return id === null ? null : (threads[id] ?? null);
}

export function threadBinding(thread: Thread | null): RunnerBinding {
  return { runnerId: thread?.runnerId ?? null, cwd: thread?.cwd ?? null };
}

export function cwdProblem(cwd: string): string | null {
  const value = cwd.trim();
  if (value.length === 0 || value.startsWith('/')) {
    return null;
  }
  return 'Use an absolute path, starting with /.';
}

const decisionsStore = createStore<Record<string, Approval>>({});

export function publishDecision(approval: Approval): void {
  decisionsStore.set({ ...decisionsStore.get(), [approval.id]: approval });
}

export function useDecisions(): Record<string, Approval> {
  return useStore(decisionsStore);
}

export function useThreadOverrides(): Record<string, Thread> {
  return useStore(threadsStore);
}
