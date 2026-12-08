import { relativeAge } from '@hector/client/format';
import { kindLabel, needsYou } from '@hector/client/inbox-format';
import { markdownPreview } from '@hector/client/markdown';
import type { InboxItem } from '@hector/protocol';
import { Link } from '@tanstack/react-router';
import { cn } from '~/lib/utils';
import { inboxKindIcon, kindTitle } from './inboxPresentation';

const PREVIEW_LENGTH = 160;

export function InboxRow({ item, now }: { item: InboxItem; now: Date }) {
  const unread = item.readAt === null;
  const blocker = needsYou(item);
  const emphasized = unread || blocker;
  const kind = kindLabel(item);
  const Icon = inboxKindIcon(item);
  const preview = markdownPreview(item.body, PREVIEW_LENGTH);
  return (
    <Link
      to="/inbox/$id"
      params={{ id: item.id }}
      aria-label={`${unread ? 'Unread. ' : ''}${kindTitle(kind)}: ${item.title}`}
      className="group/inbox-row flex w-full min-w-0 items-start gap-3 rounded-md px-3 py-2.5 text-left outline-hidden hover:bg-accent/60 focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring"
    >
      <span className="relative mt-0.5 flex size-4 shrink-0 items-center justify-center">
        <Icon aria-hidden className={cn('size-4', blocker ? 'text-primary' : 'text-icon-muted')} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex min-w-0 items-center gap-2">
          <span
            className={cn(
              'min-w-0 truncate text-sm',
              emphasized ? 'font-medium text-foreground' : 'text-foreground/80',
            )}
          >
            {item.title}
          </span>
          {item.priority === 'timely' && unread ? (
            <span className="shrink-0 rounded-sm bg-info/10 px-1 text-3xs font-medium text-info-foreground">
              Timely
            </span>
          ) : null}
          <span className="ml-auto flex shrink-0 items-center gap-2 text-2xs text-muted-foreground tabular-nums">
            {relativeAge(item.createdAt, now)}
            <span aria-hidden className={cn('size-1.5 rounded-full', unread ? 'bg-primary' : 'bg-transparent')} />
          </span>
        </span>
        <span className="mt-0.5 flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
          <span className="shrink-0">{kindTitle(kind)}</span>
          {preview.length > 0 ? (
            <>
              <span aria-hidden className="shrink-0 text-muted-foreground/50">
                ·
              </span>
              <span className="min-w-0 truncate">{preview}</span>
            </>
          ) : null}
        </span>
      </span>
    </Link>
  );
}
