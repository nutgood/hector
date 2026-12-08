import { relativeAge } from '@hector/client/format';
import { useLocation, useNavigate } from '@tanstack/react-router';
import { MessageSquareIcon, MonitorIcon, PencilIcon, SparklesIcon, Trash2Icon } from 'lucide-react';
import type { ReactNode } from 'react';
import type { PaletteGroup, PaletteItem } from '~/command-palette';
import { useChatData } from './chat-data';
import { useComposerPickers } from './Pickers';
import { useThreadActions } from './ThreadActionDialogs';

const ITEM_ICON_CLASS = 'size-4 text-icon-muted';
const RECENT_THREADS = 8;

export type ChatPaletteItem = PaletteItem & { icon: ReactNode; description?: string; run: () => void };

function threadIdOf(pathname: string): string | null {
  const match = /^\/threads\/([^/]+)$/.exec(pathname);
  return match?.[1] ?? null;
}

export function useChatPaletteGroups(
  close: () => void,
  query: string,
): { actions: ChatPaletteItem[]; threads: PaletteGroup<ChatPaletteItem> } {
  const navigate = useNavigate();
  const pathname = useLocation({ select: (location) => location.pathname });
  const threads = useChatData((state) => state.threads);
  const currentId = threadIdOf(pathname);
  const current = threads.find((thread) => thread.id === currentId) ?? null;
  const onChat = pathname === '/' || currentId !== null;
  const now = new Date();

  const openPicker = (picker: 'model' | 'runner') => () => {
    close();
    if (!onChat) void navigate({ to: '/' });
    useComposerPickers.getState().setOpen(picker);
  };

  const actions: ChatPaletteItem[] = [
    {
      value: 'chat:switch-model',
      title: 'Switch model',
      keywords: ['model', 'provider', 'llm'],
      icon: <SparklesIcon className={ITEM_ICON_CLASS} />,
      run: openPicker('model'),
    },
    {
      value: 'chat:switch-runner',
      title: 'Switch runner',
      keywords: ['runner', 'device', 'machine', 'working directory'],
      icon: <MonitorIcon className={ITEM_ICON_CLASS} />,
      run: openPicker('runner'),
    },
  ];
  if (current !== null) {
    actions.push(
      {
        value: 'chat:rename',
        title: 'Rename chat',
        keywords: ['title', 'thread'],
        icon: <PencilIcon className={ITEM_ICON_CLASS} />,
        run: () => {
          close();
          useThreadActions.getState().requestRename(current);
        },
      },
      {
        value: 'chat:delete',
        title: 'Delete chat',
        keywords: ['remove', 'thread'],
        icon: <Trash2Icon className={ITEM_ICON_CLASS} />,
        run: () => {
          close();
          useThreadActions.getState().requestDelete(current);
        },
      },
    );
  }

  const sorted = [...threads].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const shown = query.trim().length === 0 ? sorted.slice(0, RECENT_THREADS) : sorted;
  return {
    actions,
    threads: {
      value: 'chats',
      label: query.trim().length === 0 ? 'Recent chats' : 'Chats',
      items: shown.map((thread) => ({
        value: `thread:${thread.id}`,
        title: thread.title,
        keywords: ['chat', 'thread'],
        description: relativeAge(thread.updatedAt, now),
        icon: <MessageSquareIcon className={ITEM_ICON_CLASS} />,
        run: () => {
          close();
          void navigate({ to: '/threads/$id', params: { id: thread.id } });
        },
      })),
    },
  };
}
