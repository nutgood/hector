import type { NotificationTarget } from './notification-target';

export type NotificationTaps = {
  receive: (id: string, target: NotificationTarget) => void;
  flush: () => void;
};

export function createNotificationTaps(navigate: (target: NotificationTarget) => boolean): NotificationTaps {
  let pending: { id: string; target: NotificationTarget } | null = null;
  let handled: string | null = null;
  const flush = (): void => {
    if (pending === null || !navigate(pending.target)) {
      return;
    }
    handled = pending.id;
    pending = null;
  };
  const receive = (id: string, target: NotificationTarget): void => {
    if (id !== handled) {
      pending = { id, target };
    }
    flush();
  };
  return { receive, flush };
}
