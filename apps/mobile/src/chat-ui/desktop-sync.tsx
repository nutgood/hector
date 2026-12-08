import { isDesktop, notify, setBadge } from '@hector/client/desktop-bridge';
import { badgeCount, inboxFrame, notifyKind, reconnectDelay, userSocketUrl } from '@hector/client/desktop-sync';
import { useEffect } from 'react';
import { Platform } from 'react-native';
import { liveSocketTarget } from '../app-context';
import { useAppData } from './app-data';

const PING_MS = 30_000;
const PING = JSON.stringify({ type: 'ping' });

function inShell(): boolean {
  return Platform.OS === 'web' && isDesktop();
}

function ignore(): void {}

export function DesktopSync() {
  const { unreadCount, pendingApprovals, reloadUnread, reloadApprovals } = useAppData();
  const badge = badgeCount(unreadCount, pendingApprovals.length);

  useEffect(() => {
    if (inShell()) {
      setBadge(badge).catch(ignore);
    }
  }, [badge]);

  useEffect(
    () => () => {
      if (inShell()) {
        setBadge(0).catch(ignore);
      }
    },
    [],
  );

  useEffect(() => {
    if (!inShell()) {
      return;
    }
    let stopped = false;
    let attempt = 0;
    let socket: WebSocket | null = null;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let ping: ReturnType<typeof setInterval> | undefined;

    const schedule = (): void => {
      retry = setTimeout(connect, reconnectDelay(attempt));
      attempt += 1;
    };

    const connect = (): void => {
      liveSocketTarget().then(
        (target) => {
          if (stopped) {
            return;
          }
          const ws = new WebSocket(userSocketUrl(target.base));
          socket = ws;
          ws.onopen = () => {
            attempt = 0;
            ping = setInterval(() => ws.send(PING), PING_MS);
          };
          ws.onmessage = (event: MessageEvent) => {
            const frame = inboxFrame(event.data);
            if (frame === null) {
              return;
            }
            notify(notifyKind(frame.priority), frame.itemId).catch(ignore);
            reloadUnread().catch(ignore);
            if (frame.priority === 'blocker') {
              reloadApprovals().catch(ignore);
            }
          };
          ws.onclose = () => {
            clearInterval(ping);
            if (!stopped && socket === ws) {
              socket = null;
              schedule();
            }
          };
        },
        () => {
          if (!stopped) {
            schedule();
          }
        },
      );
    };

    connect();
    return () => {
      stopped = true;
      clearTimeout(retry);
      clearInterval(ping);
      socket?.close(1000, 'done');
      socket = null;
    };
  }, [reloadUnread, reloadApprovals]);

  return null;
}
