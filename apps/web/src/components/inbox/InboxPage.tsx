import { errorText } from '@hector/client/format';
import { type InboxStatus, listInbox, markAllRead } from '@hector/client/inbox-api';
import { mergeItems, splitInbox, unreadLabel } from '@hector/client/inbox-format';
import type { InboxItem } from '@hector/protocol';
import { Link } from '@tanstack/react-router';
import { CheckCheckIcon, InboxIcon, ListIcon } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '~/api';
import { useAppData } from '~/app-data';
import { useNow } from '~/hooks/useNow';
import { GroupHeader } from '../GroupHeader';
import { Button } from '../ui/button';
import { Skeleton } from '../ui/skeleton';
import { Spinner } from '../ui/spinner';
import { toastManager } from '../ui/toast';
import { Toggle, ToggleGroup } from '../ui/toggle-group';
import { WorkspaceBreadcrumb, WorkspaceBreadcrumbItem } from '../WorkspaceBreadcrumb';
import { PageError, WorkspaceEmpty, WorkspacePage } from '../WorkspacePage';
import { InboxRow } from './InboxRow';
import { NEEDS_YOU_ICON } from './inboxPresentation';

type InboxList = { items: InboxItem[]; cursor: string | null };

function useInboxList(status: InboxStatus) {
  const unreadCount = useAppData((state) => state.unreadCount);
  const [list, setList] = useState<InboxList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const statusRef = useRef(status);
  statusRef.current = status;

  const load = useCallback(async (requested: InboxStatus): Promise<void> => {
    try {
      const page = await listInbox(api, requested);
      if (statusRef.current !== requested) return;
      setList((current) =>
        current === null || current.items.length <= page.items.length
          ? { items: page.items, cursor: page.nextCursor }
          : { items: mergeItems(page.items, current.items), cursor: current.cursor },
      );
      setError(null);
    } catch (cause) {
      setError(errorText(cause));
    }
  }, []);

  const refresh = useCallback(() => load(statusRef.current), [load]);

  useEffect(() => {
    setList(null);
    void load(status);
  }, [status, load]);

  const seenUnread = useRef(unreadCount);
  useEffect(() => {
    if (seenUnread.current === unreadCount) return;
    seenUnread.current = unreadCount;
    void refresh();
  }, [unreadCount, refresh]);

  const loadMore = async (): Promise<void> => {
    if (list?.cursor == null) return;
    setLoadingMore(true);
    try {
      const page = await listInbox(api, status, list.cursor);
      setList((current) => ({ items: mergeItems(current?.items ?? [], page.items), cursor: page.nextCursor }));
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setLoadingMore(false);
    }
  };

  return { list, error, loadingMore, loadMore, refresh };
}

function InboxSkeleton() {
  return (
    <div className="space-y-1 pt-6" aria-hidden>
      {[0, 1, 2, 3, 4].map((row) => (
        <div key={row} className="flex items-start gap-3 px-3 py-2.5">
          <Skeleton className="size-4 rounded-sm" />
          <div className="min-w-0 flex-1 space-y-2">
            <Skeleton shape="pill" className="h-3.5 w-64 max-w-full" />
            <Skeleton shape="pill" className="h-3 w-96 max-w-full" />
          </div>
        </div>
      ))}
    </div>
  );
}

function StatusToggle({
  status,
  unreadCount,
  onChange,
}: {
  status: InboxStatus;
  unreadCount: number;
  onChange: (status: InboxStatus) => void;
}) {
  return (
    <ToggleGroup
      aria-label="Which items to show"
      size="sm"
      value={[status]}
      onValueChange={(next) => {
        if (next[0] === 'all' || next[0] === 'unread') onChange(next[0]);
      }}
    >
      <Toggle value="all">All</Toggle>
      <Toggle value="unread">
        Unread
        {unreadCount > 0 ? (
          <span className="tabular-nums text-muted-foreground">{unreadLabel(unreadCount)}</span>
        ) : null}
      </Toggle>
    </ToggleGroup>
  );
}

function EmptyInbox({ status, onShowAll }: { status: InboxStatus; onShowAll: () => void }) {
  if (status === 'unread') {
    return (
      <WorkspaceEmpty
        icon={<CheckCheckIcon />}
        title="You're caught up"
        description="New job results, watch hits and anything Hector needs from you show up here first."
      >
        <Button size="sm" variant="outline" onClick={onShowAll}>
          Show all
        </Button>
      </WorkspaceEmpty>
    );
  }
  return (
    <WorkspaceEmpty
      icon={<InboxIcon />}
      title="Nothing here yet"
      description="Scheduled jobs, watches and the heartbeat post here. Anything Hector waits on is pinned to the top."
    >
      <Button size="sm" variant="outline" render={<Link to="/settings/jobs" />}>
        Set up a job
      </Button>
    </WorkspaceEmpty>
  );
}

export function InboxPage() {
  const now = useNow();
  const [status, setStatus] = useState<InboxStatus>('all');
  const [markingAll, setMarkingAll] = useState(false);
  const unreadCount = useAppData((state) => state.unreadCount);
  const reloadUnread = useAppData((state) => state.reloadUnread);
  const { list, error, loadingMore, loadMore, refresh } = useInboxList(status);

  useEffect(() => {
    reloadUnread().catch(() => undefined);
  }, [reloadUnread]);

  const readAll = async (): Promise<void> => {
    setMarkingAll(true);
    try {
      await markAllRead(api);
      toastManager.add({ type: 'success', title: 'Marked all as read' });
      await Promise.all([refresh(), reloadUnread()]);
    } catch (cause) {
      toastManager.add({ type: 'error', title: 'Could not mark all as read', description: errorText(cause) });
    } finally {
      setMarkingAll(false);
    }
  };

  const { blockers, rest } = splitInbox(list?.items ?? []);
  const RestIcon = status === 'unread' ? InboxIcon : ListIcon;

  return (
    <WorkspacePage
      width="readable"
      className="gap-5"
      header={
        <>
          <WorkspaceBreadcrumb ariaLabel="Inbox" className="flex-1">
            <WorkspaceBreadcrumbItem current>
              <h1 className="truncate">Inbox</h1>
            </WorkspaceBreadcrumbItem>
          </WorkspaceBreadcrumb>
          <div className="flex shrink-0 items-center gap-2">
            <StatusToggle status={status} unreadCount={unreadCount} onChange={setStatus} />
            <Button
              size="xs"
              variant="ghost-muted"
              aria-label="Mark all read"
              disabled={unreadCount === 0 || markingAll}
              onClick={() => void readAll()}
            >
              {markingAll ? <Spinner className="size-3.5" /> : <CheckCheckIcon />}
              <span className="max-sm:hidden">Mark all read</span>
            </Button>
          </div>
        </>
      }
    >
      <PageError message={error} />
      {list === null ? (
        error === null ? (
          <InboxSkeleton />
        ) : null
      ) : list.items.length === 0 ? (
        <EmptyInbox status={status} onShowAll={() => setStatus('all')} />
      ) : (
        <div className="space-y-5">
          {blockers.length > 0 ? (
            <div className="space-y-0.5">
              <GroupHeader icon={<NEEDS_YOU_ICON />} label="Needs you" count={blockers.length} />
              {blockers.map((item) => (
                <InboxRow key={item.id} item={item} now={now} />
              ))}
            </div>
          ) : null}
          {rest.length > 0 ? (
            <div className="space-y-0.5">
              <GroupHeader icon={<RestIcon />} label={status === 'unread' ? 'Unread' : 'Latest'} count={rest.length} />
              {rest.map((item) => (
                <InboxRow key={item.id} item={item} now={now} />
              ))}
            </div>
          ) : null}
          {list.cursor !== null ? (
            <div className="flex justify-center pt-1">
              <Button size="sm" variant="outline" disabled={loadingMore} onClick={() => void loadMore()}>
                {loadingMore ? <Spinner /> : null}
                Load more
              </Button>
            </div>
          ) : null}
        </div>
      )}
    </WorkspacePage>
  );
}
