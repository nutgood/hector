import { listApprovals } from '@hector/client/approvals-api';
import { listThreads } from '@hector/client/chat-api';
import { fetchUnreadCount } from '@hector/client/inbox-api';
import { listPursuits } from '@hector/client/pursuits-api';
import { listRunners } from '@hector/client/runners-api';
import { fetchModels } from '@hector/client/settings-api';
import type { Approval, Model, Runner, Thread, ThreadDetail, User } from '@hector/protocol';
import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { api } from '../app-context';

const POLL_MS = 20_000;

export interface AppData {
  me: User | null;
  threads: Thread[];
  threadsLoaded: boolean;
  models: Model[];
  runners: Runner[];
  pendingApprovals: Approval[];
  unreadCount: number;
  runningPursuits: number;
  reloadThreads: () => Promise<void>;
  reloadModels: () => Promise<void>;
  reloadRunners: () => Promise<void>;
  reloadApprovals: () => Promise<void>;
  reloadUnread: () => Promise<void>;
  reloadPursuits: () => Promise<void>;
}

const AppDataContext = createContext<AppData | null>(null);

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

export function AppDataProvider({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<User | null>(null);
  const [threads, setThreads] = useState<Thread[]>([]);
  const [threadsLoaded, setThreadsLoaded] = useState(false);
  const [models, setModels] = useState<Model[]>([]);
  const [runners, setRunners] = useState<Runner[]>([]);
  const [pendingApprovals, setPendingApprovals] = useState<Approval[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [runningPursuits, setRunningPursuits] = useState(0);

  const reloadThreads = useCallback(async (): Promise<void> => {
    try {
      setThreads(await listThreads(api));
    } finally {
      setThreadsLoaded(true);
    }
  }, []);

  const reloadModels = useCallback(async (): Promise<void> => {
    setModels(await fetchModels(api));
  }, []);

  const reloadRunners = useCallback(async (): Promise<void> => {
    setRunners(await listRunners(api));
  }, []);

  const reloadApprovals = useCallback(async (): Promise<void> => {
    setPendingApprovals(await listApprovals(api, 'pending'));
  }, []);

  const reloadUnread = useCallback(async (): Promise<void> => {
    setUnreadCount(await fetchUnreadCount(api));
  }, []);

  const reloadPursuits = useCallback(async (): Promise<void> => {
    setRunningPursuits((await listPursuits(api, 'running')).length);
  }, []);

  useEffect(() => {
    reloadRunners().catch(() => undefined);
    reloadApprovals().catch(() => undefined);
    reloadUnread().catch(() => undefined);
    reloadPursuits().catch(() => undefined);
    const timer = setInterval(() => {
      reloadApprovals().catch(() => undefined);
      reloadUnread().catch(() => undefined);
      reloadPursuits().catch(() => undefined);
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [reloadRunners, reloadApprovals, reloadUnread, reloadPursuits]);

  useEffect(() => {
    api.me().then(
      (data) => setMe(data.user),
      () => undefined,
    );
    reloadThreads().catch(() => undefined);
    reloadModels().catch(() => undefined);
  }, [reloadThreads, reloadModels]);

  const value = useMemo(
    () => ({
      me,
      threads,
      threadsLoaded,
      models,
      runners,
      pendingApprovals,
      unreadCount,
      runningPursuits,
      reloadThreads,
      reloadModels,
      reloadRunners,
      reloadApprovals,
      reloadUnread,
      reloadPursuits,
    }),
    [
      me,
      threads,
      threadsLoaded,
      models,
      runners,
      pendingApprovals,
      unreadCount,
      runningPursuits,
      reloadThreads,
      reloadModels,
      reloadRunners,
      reloadApprovals,
      reloadUnread,
      reloadPursuits,
    ],
  );

  return <AppDataContext.Provider value={value}>{children}</AppDataContext.Provider>;
}

export function useAppData(): AppData {
  const data = useContext(AppDataContext);
  if (data === null) {
    throw new Error('useAppData must be used inside an AppDataProvider');
  }
  return data;
}
