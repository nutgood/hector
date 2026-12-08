import { errorText } from '@hector/client/format';
import { listInbox, markAllRead } from '@hector/client/inbox-api';
import { kindLabel, searchableInboxItems } from '@hector/client/inbox-format';
import { listPursuits } from '@hector/client/pursuits-api';
import type { InboxItem, Pursuit } from '@hector/protocol';
import { useNavigate } from '@tanstack/react-router';
import { CalendarPlusIcon, CheckCheckIcon, SquareIcon } from 'lucide-react';
import { type ReactNode, useEffect, useState } from 'react';
import { api } from '~/api';
import { useAppData } from '~/app-data';
import type { PaletteGroup, PaletteItem } from '~/command-palette';
import { usePursuitStop } from '~/pursuit-stop';
import { inboxKindIcon, kindTitle } from './inbox/inboxPresentation';
import { toastManager } from './ui/toast';

const ITEM_ICON_CLASS = 'size-4 text-icon-muted';
const SEARCHABLE_ITEMS = 50;
const IDLE_ITEMS = 4;

export type WorkPaletteAction = PaletteItem & { icon: ReactNode; run: () => void };

function usePaletteWorkData() {
  const [items, setItems] = useState<InboxItem[]>([]);
  const [running, setRunning] = useState<Pursuit[]>([]);
  useEffect(() => {
    let live = true;
    listInbox(api, 'all', null, SEARCHABLE_ITEMS).then(
      (page) => {
        if (live) setItems(searchableInboxItems(page.items, SEARCHABLE_ITEMS));
      },
      () => undefined,
    );
    listPursuits(api, 'running').then(
      (pursuits) => {
        if (live) setRunning(pursuits.filter((pursuit) => pursuit.stopRequestedAt === null));
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, []);
  return { items, running };
}

export function usePaletteWorkGroups(
  close: () => void,
  query: string,
): {
  actions: WorkPaletteAction[];
  groups: PaletteGroup<WorkPaletteAction>[];
} {
  const navigate = useNavigate();
  const unreadCount = useAppData((state) => state.unreadCount);
  const { items, running } = usePaletteWorkData();

  const readAll = async (): Promise<void> => {
    try {
      await markAllRead(api);
      await useAppData.getState().reloadUnread();
      toastManager.add({ type: 'success', title: 'Marked all as read' });
    } catch (cause) {
      toastManager.add({ type: 'error', title: 'Could not mark all as read', description: errorText(cause) });
    }
  };

  const actions: WorkPaletteAction[] = [
    {
      value: 'action:new-job',
      title: 'New job',
      keywords: ['schedule', 'cron', 'watch', 'automation', 'recurring'],
      icon: <CalendarPlusIcon className={ITEM_ICON_CLASS} />,
      run: () => {
        close();
        void navigate({ to: '/settings/jobs', search: { new: true } });
      },
    },
    ...(unreadCount > 0
      ? [
          {
            value: 'action:mark-all-read',
            title: 'Mark all inbox items read',
            keywords: ['inbox', 'clear', 'unread'],
            icon: <CheckCheckIcon className={ITEM_ICON_CLASS} />,
            run: () => {
              close();
              void readAll();
            },
          },
        ]
      : []),
  ];

  const visibleItems = query.trim().length > 0 ? items : items.slice(0, IDLE_ITEMS);
  const inboxGroup: PaletteGroup<WorkPaletteAction> = {
    value: 'inbox',
    label: 'Inbox',
    items: visibleItems.map((item) => {
      const Icon = inboxKindIcon(item);
      return {
        value: `inbox:${item.id}`,
        title: item.title,
        keywords: ['inbox', kindTitle(kindLabel(item))],
        icon: <Icon className={ITEM_ICON_CLASS} />,
        run: () => {
          close();
          void navigate({ to: '/inbox/$id', params: { id: item.id } });
        },
      };
    }),
  };

  const pursuitGroup: PaletteGroup<WorkPaletteAction> = {
    value: 'pursuits',
    label: 'Running pursuits',
    items: running.map((pursuit) => ({
      value: `pursuit:stop:${pursuit.id}`,
      title: `Stop “${pursuit.title}”`,
      keywords: ['pursuit', 'stop', 'cancel', 'abort'],
      icon: <SquareIcon className={ITEM_ICON_CLASS} />,
      run: () => {
        close();
        usePursuitStop.getState().request(pursuit);
      },
    })),
  };

  return { actions, groups: [inboxGroup, pursuitGroup] };
}
