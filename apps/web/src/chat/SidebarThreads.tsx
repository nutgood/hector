import { filterThreads } from '@hector/client/chat-view';
import { groupThreads, modelLabel, timeAgo } from '@hector/client/format';
import { runnerDisplayName } from '@hector/client/runner-format';
import type { Thread } from '@hector/protocol';
import { Link, useLocation } from '@tanstack/react-router';
import { EllipsisIcon, MonitorIcon, PencilIcon, ShieldAlertIcon, SparklesIcon, Trash2Icon } from 'lucide-react';
import { useState } from 'react';
import { Button } from '~/components/ui/button';
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from '~/components/ui/menu';
import { useSidebarMobile } from '~/components/ui/sidebar';
import { useNow } from '~/hooks/useNow';
import { cn } from '~/lib/utils';
import { ActivityShimmerOverlay } from './ActivityShimmer';
import { useChatData, useThreadSearch } from './chat-data';
import { useThreadActions } from './ThreadActionDialogs';

function ThreadMenu({ thread, onOpenChange }: { thread: Thread; onOpenChange: (open: boolean) => void }) {
  const requestRename = useThreadActions((state) => state.requestRename);
  const requestDelete = useThreadActions((state) => state.requestDelete);
  return (
    <Menu onOpenChange={onOpenChange}>
      <MenuTrigger
        render={
          <Button
            size="icon-xs"
            variant="ghost-muted"
            aria-label={`Actions for ${thread.title}`}
            className="pointer-coarse:opacity-100 opacity-0 group-focus-within/sidebar-row:opacity-100 group-hover/sidebar-row:opacity-100 data-popup-open:opacity-100"
          />
        }
      >
        <EllipsisIcon />
      </MenuTrigger>
      <MenuPopup align="start" side="bottom" className="min-w-48">
        <MenuItem onClick={() => requestRename(thread)}>
          <PencilIcon />
          Rename chat
        </MenuItem>
        <MenuSeparator />
        <MenuItem variant="destructive" onClick={() => requestDelete(thread)}>
          <Trash2Icon />
          Delete
        </MenuItem>
      </MenuPopup>
    </Menu>
  );
}

function ThreadMeta({ thread, now }: { thread: Thread; now: Date }) {
  const runner = useChatData((state) => {
    const entry = state.runners.find((candidate) => candidate.id === thread.runnerId);
    return entry === undefined ? null : runnerDisplayName(entry);
  });
  const models = useChatData((state) => state.models);
  const model = thread.model === null ? null : modelLabel(thread.model, models).model;
  const Icon = runner !== null ? MonitorIcon : model !== null ? SparklesIcon : null;
  const parts = [runner, model, timeAgo(thread.updatedAt, now)].filter((part) => part !== null);
  return (
    <span className="flex min-w-0 items-center gap-1.5 text-muted-foreground/70 text-xs leading-4 tabular-nums">
      {Icon === null ? null : <Icon aria-hidden className="size-3 shrink-0" />}
      <span className="truncate">{parts.join(' · ')}</span>
    </span>
  );
}

function ThreadRow({ thread, now }: { thread: Thread; now: Date }) {
  const { isMobile, setOpenMobile } = useSidebarMobile();
  const active = useLocation({ select: (location) => location.pathname === `/threads/${thread.id}` });
  const pending = useChatData((state) => state.pendingThreadIds.has(thread.id));
  const streaming = useChatData((state) => state.streamingThreadId === thread.id);
  const [menuOpen, setMenuOpen] = useState(false);
  return (
    <li
      className={cn(
        'group/sidebar-row relative flex items-center rounded-lg text-sm',
        active
          ? 'bg-sidebar-row-active text-sidebar-foreground light:ring-1 light:ring-inset light:ring-sidebar-border/70'
          : 'text-sidebar-foreground hover:bg-sidebar-row-hover',
        menuOpen && !active && 'bg-sidebar-row-hover',
      )}
    >
      <Link
        to="/threads/$id"
        params={{ id: thread.id }}
        aria-current={active ? 'page' : undefined}
        onClick={() => {
          if (isMobile) setOpenMobile(false);
        }}
        className="flex min-w-0 flex-1 flex-col gap-0.5 rounded-lg py-1.5 ps-2.5 pe-2.5 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      >
        <span className="flex min-w-0 items-center gap-2 pointer-coarse:pe-6 group-focus-within/sidebar-row:pe-6 group-hover/sidebar-row:pe-6">
          <span
            className={cn(
              'relative min-w-0 flex-1 truncate leading-5',
              active ? 'font-medium text-foreground' : 'text-foreground/85 group-hover/sidebar-row:text-foreground',
            )}
          >
            {thread.title}
            {streaming ? <ActivityShimmerOverlay className="truncate">{thread.title}</ActivityShimmerOverlay> : null}
          </span>
          {pending ? (
            <span className="inline-flex shrink-0 items-center gap-1 text-warning-foreground text-xs transition-opacity group-focus-within/sidebar-row:opacity-0 group-hover/sidebar-row:opacity-0">
              <ShieldAlertIcon aria-hidden className="size-3.5" />
              Approval
            </span>
          ) : streaming ? (
            <span className="shrink-0 text-muted-foreground/70 text-xs transition-opacity group-focus-within/sidebar-row:opacity-0 group-hover/sidebar-row:opacity-0">
              Working
            </span>
          ) : null}
        </span>
        <ThreadMeta thread={thread} now={now} />
      </Link>
      <div className="absolute end-1.5 top-1.5 flex items-center">
        <ThreadMenu thread={thread} onOpenChange={setMenuOpen} />
      </div>
    </li>
  );
}

export function SidebarThreads() {
  const threads = useChatData((state) => state.threads);
  const loaded = useChatData((state) => state.threadsLoaded);
  const query = useThreadSearch((state) => state.query);
  const now = useNow(60_000);
  const visible = filterThreads(threads, query);
  const groups = groupThreads(visible, now);

  if (!loaded) {
    return null;
  }
  if (visible.length === 0) {
    return (
      <div className="px-2 py-6 text-center text-muted-foreground/60 text-xs">
        {query.trim().length > 0 ? 'No matching chats' : 'No chats yet'}
      </div>
    );
  }
  return (
    <nav aria-label="Chats" className="flex flex-col gap-3">
      {groups.map((group) => (
        <section key={group.key} aria-label={group.label} className="flex flex-col">
          <p className="px-[var(--sidebar-row-content-inset)] pt-1 pb-1.5 font-medium text-2xs text-sidebar-muted-foreground/70">
            {group.label}
          </p>
          <ul className="flex flex-col gap-px">
            {group.threads.map((thread) => (
              <ThreadRow key={thread.id} thread={thread} now={now} />
            ))}
          </ul>
        </section>
      ))}
    </nav>
  );
}
