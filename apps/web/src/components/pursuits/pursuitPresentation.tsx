import { isStopping } from '@hector/client/pursuit-format';
import type { Pursuit } from '@hector/protocol';
import { CircleCheckIcon, CircleDashedIcon, CircleSlashIcon, CircleXIcon, LoaderCircleIcon } from 'lucide-react';
import { cn } from '~/lib/utils';

export function PursuitStatusGlyph({
  pursuit,
  className,
}: {
  pursuit: Pick<Pursuit, 'status' | 'stopRequestedAt'>;
  className?: string;
}) {
  const base = cn('size-4 shrink-0', className);
  if (isStopping(pursuit)) {
    return <LoaderCircleIcon aria-hidden className={cn(base, 'text-muted-foreground motion-safe:animate-spin')} />;
  }
  switch (pursuit.status) {
    case 'running':
      return <LoaderCircleIcon aria-hidden className={cn(base, 'text-primary motion-safe:animate-spin')} />;
    case 'queued':
      return <CircleDashedIcon aria-hidden className={cn(base, 'text-icon-muted')} />;
    case 'done':
      return <CircleCheckIcon aria-hidden className={cn(base, 'text-success')} />;
    case 'failed':
      return <CircleXIcon aria-hidden className={cn(base, 'text-destructive')} />;
    case 'stopped':
      return <CircleSlashIcon aria-hidden className={cn(base, 'text-icon-muted')} />;
  }
}

const STATUS_TITLES: Record<string, string> = {
  running: 'Running',
  queued: 'Queued',
  done: 'Done',
  failed: 'Failed',
  stopped: 'Stopped',
  stopping: 'Stopping',
};

export function statusTitle(word: string): string {
  return STATUS_TITLES[word] ?? word;
}
