import { sameOriginBaseUrl } from '@hector/client/api';
import { isDesktop, notify, setBadge } from '@hector/client/desktop-bridge';
import { badgeCount, inboxFrame, notifyKind, reconnectDelay, userSocketUrl } from '@hector/client/desktop-sync';
import { useEffect } from 'react';
import { api } from '~/api';
import { useAppData } from '~/app-data';

const PING_MS = 30_000;
const PING = JSON.stringify({ type: 'ping' });

function ignore(): void {}

export function DesktopSync() {
  const badge = useAppData((state) => badgeCount(state.unreadCount, state.pendingApprovals));

  useEffect(() => {
    if (isDesktop()) {
      setBadge(badge).catch(ignore);
    }
  }, [badge]);

  useEffect(() => {
    if (!isDesktop()) {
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

    // A WebSocket upgrade can't refresh an expired access token, so a cheap request refreshes it first.
    const connect = (): void => {
      api.me().then(
        () => {
          if (stopped) {
            return;
          }
          const ws = new WebSocket(userSocketUrl(sameOriginBaseUrl()));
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
            const { reloadUnread, reloadApprovals } = useAppData.getState();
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
      setBadge(0).catch(ignore);
    };
  }, []);

  return null;
}
