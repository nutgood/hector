import { dateTime, errorText } from '@hector/client/format';
import { openInboxItem, patchInboxItem } from '@hector/client/inbox-api';
import {
  acceptsFeedback,
  attachmentMeta,
  bodyWithoutAttachmentList,
  emptyBody,
  feedbackNote,
  feedbackToast,
  kindLabel,
} from '@hector/client/inbox-format';
import type { AttachmentInfo, InboxFeedback, InboxItem } from '@hector/protocol';
import { Link, useNavigate } from '@tanstack/react-router';
import {
  ArchiveIcon,
  ArrowUpRightIcon,
  DownloadIcon,
  FileIcon,
  FileImageIcon,
  FileTextIcon,
  type LucideIcon,
  ThumbsDownIcon,
  ThumbsUpIcon,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { api } from '~/api';
import { useAppData } from '~/app-data';
import { saveAttachment } from '~/attachments';
import { cn } from '~/lib/utils';
import { ListGroup, ListRow, ListSection } from '../ListSection';
import { MarkdownBody } from '../MarkdownBody';
import { Badge } from '../ui/badge';
import { Button } from '../ui/button';
import { Skeleton } from '../ui/skeleton';
import { Spinner } from '../ui/spinner';
import { toastManager } from '../ui/toast';
import { WorkspaceBreadcrumb, WorkspaceBreadcrumbItem, WorkspaceBreadcrumbSeparator } from '../WorkspaceBreadcrumb';
import { PageError, WorkspacePage } from '../WorkspacePage';
import { inboxKindIcon, kindTitle } from './inboxPresentation';

type Busy = 'archive' | InboxFeedback | null;

function attachmentIcon(mediaType: string): LucideIcon {
  if (mediaType.startsWith('image/')) return FileImageIcon;
  return mediaType.startsWith('text/') ? FileTextIcon : FileIcon;
}

function AttachmentRows({ attachments }: { attachments: AttachmentInfo[] }) {
  const [savingId, setSavingId] = useState<string | null>(null);
  const save = (attachment: AttachmentInfo) => {
    setSavingId(attachment.id);
    saveAttachment(attachment)
      .catch((cause: unknown) =>
        toastManager.add({
          type: 'error',
          title: `Could not download ${attachment.name}`,
          description: errorText(cause),
        }),
      )
      .finally(() => setSavingId(null));
  };
  return (
    <ListSection title="Attachments" count={attachments.length}>
      {attachments.map((attachment) => {
        const Icon = attachmentIcon(attachment.mediaType);
        const saving = savingId === attachment.id;
        return (
          <div key={attachment.id} className="flex items-center gap-3 px-4 py-3 sm:px-5">
            <Icon aria-hidden className="size-4 shrink-0 self-start mt-0.5 text-icon-muted" />
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium text-foreground">{attachment.name}</p>
              <p className="mt-0.5 text-xs text-muted-foreground">{attachmentMeta(attachment)}</p>
            </div>
            <Button
              size="xs"
              variant="outline"
              aria-label={`Download ${attachment.name}`}
              disabled={saving}
              onClick={() => save(attachment)}
            >
              {saving ? <Spinner className="size-3.5" /> : <DownloadIcon />}
              <span className="max-sm:hidden">Download</span>
            </Button>
          </div>
        );
      })}
    </ListSection>
  );
}

type BlockerCopy = { title: string; description: string };

const DECISION_COPY: BlockerCopy = {
  title: 'Hector is waiting for your decision',
  description: 'Open the thread to see the request and approve or deny it.',
};

const BLOCKER_COPY: Record<string, BlockerCopy> = {
  credential: {
    title: 'Hector is waiting for a credential',
    description: 'Answer in the thread. The secure form keeps the value away from the model and the chat history.',
  },
  install: {
    title: 'Hector wants to install an integration',
    description: 'Review what it asks for in the thread, then approve or decline.',
  },
  takeover: {
    title: 'Hector handed the browser to you',
    description: 'Open the thread to take over the live browser, then hand it back when you are done.',
  },
};

function BlockerCard({ kind, threadId }: { kind: string; threadId: string | null }) {
  const copy = BLOCKER_COPY[kind] ?? DECISION_COPY;
  return (
    <ListGroup className="border-primary/30 bg-primary/4">
      <ListRow
        title={copy.title}
        description={copy.description}
        control={
          threadId === null ? null : (
            <Button size="sm" render={<Link to="/threads/$id" params={{ id: threadId }} />}>
              Open thread
              <ArrowUpRightIcon />
            </Button>
          )
        }
      />
    </ListGroup>
  );
}

function FeedbackButton({
  icon: Icon,
  label,
  active,
  disabled,
  busy,
  onClick,
}: {
  icon: LucideIcon;
  label: string;
  active: boolean;
  disabled: boolean;
  busy: boolean;
  onClick: () => void;
}) {
  return (
    <Button
      size="sm"
      variant="outline"
      aria-pressed={active}
      disabled={disabled}
      onClick={onClick}
      className={cn(active && 'border-primary/40 bg-primary/8 text-foreground dark:bg-primary/12 [&_svg]:text-primary')}
    >
      {busy ? <Spinner /> : <Icon />}
      {label}
    </Button>
  );
}

function FeedbackSection({
  item,
  busy,
  onFeedback,
}: {
  item: InboxItem;
  busy: Busy;
  onFeedback: (next: InboxFeedback) => void;
}) {
  return (
    <section className="space-y-2.5">
      <div className="px-3 sm:px-4">
        <h2 className="text-base font-semibold text-foreground">Was this useful?</h2>
        <p className="mt-1 text-xs text-muted-foreground">{feedbackNote(item)}</p>
      </div>
      <div className="flex flex-wrap gap-2 px-3 sm:px-4">
        <FeedbackButton
          icon={ThumbsUpIcon}
          label="More like this"
          active={item.feedback === 'up'}
          disabled={busy !== null}
          busy={busy === 'up'}
          onClick={() => onFeedback('up')}
        />
        <FeedbackButton
          icon={ThumbsDownIcon}
          label="Less like this"
          active={item.feedback === 'down'}
          disabled={busy !== null}
          busy={busy === 'down'}
          onClick={() => onFeedback('down')}
        />
      </div>
    </section>
  );
}

function ItemSkeleton() {
  return (
    <div className="space-y-4 px-3 sm:px-4" aria-hidden>
      <Skeleton shape="pill" className="h-6 w-80 max-w-full" />
      <Skeleton shape="pill" className="h-3 w-48" />
      <div className="space-y-2 pt-4">
        <Skeleton shape="pill" className="h-3.5 w-full" />
        <Skeleton shape="pill" className="h-3.5 w-11/12" />
        <Skeleton shape="pill" className="h-3.5 w-2/3" />
      </div>
    </div>
  );
}

function useInboxItem(id: string) {
  const reloadUnread = useAppData((state) => state.reloadUnread);
  const [item, setItem] = useState<InboxItem | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    setItem(null);
    setError(null);
    openInboxItem(api, id).then(
      (opened) => {
        if (!live) return;
        setItem(opened);
        reloadUnread().catch(() => undefined);
      },
      (cause: unknown) => {
        if (live) setError(errorText(cause));
      },
    );
    return () => {
      live = false;
    };
  }, [id, reloadUnread]);

  return { item, setItem, error };
}

export function InboxItemPage({ id }: { id: string }) {
  const navigate = useNavigate();
  const { item, setItem, error } = useInboxItem(id);
  const [busy, setBusy] = useState<Busy>(null);

  const setFeedback = async (next: InboxFeedback): Promise<void> => {
    if (item === null) return;
    const feedback = item.feedback === next ? null : next;
    setBusy(next);
    try {
      setItem(await patchInboxItem(api, item.id, { feedback }));
      toastManager.add({ type: 'success', title: feedbackToast(feedback) });
    } catch (cause) {
      toastManager.add({ type: 'error', title: 'Could not save feedback', description: errorText(cause) });
    } finally {
      setBusy(null);
    }
  };

  const archive = async (): Promise<void> => {
    if (item === null) return;
    setBusy('archive');
    try {
      await patchInboxItem(api, item.id, { archived: true });
      toastManager.add({ type: 'success', title: 'Archived', description: item.title });
      void navigate({ to: '/inbox' });
    } catch (cause) {
      toastManager.add({ type: 'error', title: 'Could not archive', description: errorText(cause) });
      setBusy(null);
    }
  };

  const kind = item === null ? null : kindLabel(item);
  const Icon = item === null ? null : inboxKindIcon(item);
  const threadId = item?.threadId ?? null;
  const pendingBlocker = item !== null && item.kind === 'approval' && item.archivedAt === null;
  const body = item === null ? '' : bodyWithoutAttachmentList(item.body, item.attachments).trim();

  return (
    <WorkspacePage
      width="readable"
      header={
        <WorkspaceBreadcrumb ariaLabel="Inbox item" className="flex-1">
          <WorkspaceBreadcrumbItem>
            <Link
              to="/inbox"
              className="rounded-sm text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
            >
              Inbox
            </Link>
          </WorkspaceBreadcrumbItem>
          <WorkspaceBreadcrumbSeparator />
          <WorkspaceBreadcrumbItem current className="min-w-0 flex-1">
            <span className="truncate">{item?.title ?? (error === null ? '' : 'Not found')}</span>
          </WorkspaceBreadcrumbItem>
        </WorkspaceBreadcrumb>
      }
    >
      <PageError message={error} />
      {item === null || kind === null || Icon === null ? (
        error === null ? (
          <ItemSkeleton />
        ) : null
      ) : (
        <>
          <header className="space-y-3 px-3 sm:px-4">
            <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              <span className="inline-flex items-center gap-1.5">
                <Icon aria-hidden className="size-3.5" />
                {kindTitle(kind)}
              </span>
              <span aria-hidden className="text-muted-foreground/50">
                ·
              </span>
              <time dateTime={item.createdAt}>{dateTime(item.createdAt)}</time>
              {item.priority === 'blocker' && item.archivedAt === null ? (
                <Badge variant="warning">Needs you</Badge>
              ) : null}
              {item.priority === 'timely' ? <Badge variant="info">Timely</Badge> : null}
              {item.archivedAt !== null ? <Badge variant="outline">Archived</Badge> : null}
            </div>
            <h1 className="text-xl font-semibold leading-snug text-foreground text-balance">{item.title}</h1>
            <div className="flex flex-wrap items-center gap-2 pt-1">
              {threadId !== null && !pendingBlocker ? (
                <Button size="sm" variant="outline" render={<Link to="/threads/$id" params={{ id: threadId }} />}>
                  Open thread
                  <ArrowUpRightIcon />
                </Button>
              ) : null}
              <Button
                size="sm"
                variant="outline"
                disabled={item.archivedAt !== null || busy !== null}
                onClick={() => void archive()}
              >
                {busy === 'archive' ? <Spinner /> : <ArchiveIcon />}
                {item.archivedAt === null ? 'Archive' : 'Archived'}
              </Button>
            </div>
          </header>

          {pendingBlocker ? <BlockerCard kind={kind} threadId={threadId} /> : null}

          {body.length > 0 ? (
            <div className="px-3 sm:px-4">
              <MarkdownBody source={body} />
            </div>
          ) : pendingBlocker ? null : (
            <p className="px-3 text-sm text-muted-foreground sm:px-4">{emptyBody(item, kind)}</p>
          )}

          {item.attachments.length > 0 ? <AttachmentRows attachments={item.attachments} /> : null}

          {acceptsFeedback(item) ? (
            <FeedbackSection item={item} busy={busy} onFeedback={(next) => void setFeedback(next)} />
          ) : null}
        </>
      )}
    </WorkspacePage>
  );
}
