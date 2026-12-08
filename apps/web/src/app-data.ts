import { listApprovals } from '@hector/client/approvals-api';
import { fetchUnreadCount } from '@hector/client/inbox-api';
import { useEffect } from 'react';
import { create } from 'zustand';
import { api } from './api';

const POLL_MS = 30_000;

type AppDataState = {
  unreadCount: number;
  pendingApprovals: number;
  reloadUnread: () => Promise<void>;
  reloadApprovals: () => Promise<void>;
};

export const useAppData = create<AppDataState>((set) => ({
  unreadCount: 0,
  pendingApprovals: 0,
  reloadUnread: async () => set({ unreadCount: await fetchUnreadCount(api) }),
  reloadApprovals: async () => set({ pendingApprovals: (await listApprovals(api, 'pending')).length }),
}));

function ignore(): void {}

export function useAppDataPolling(): void {
  useEffect(() => {
    const { reloadUnread, reloadApprovals } = useAppData.getState();
    const reload = () => {
      reloadUnread().catch(ignore);
      reloadApprovals().catch(ignore);
    };
    reload();
    const timer = setInterval(reload, POLL_MS);
    return () => clearInterval(timer);
  }, []);
}
