import { cn } from '~/lib/utils';

export function HectorMark({ className }: { className?: string }) {
  return <span aria-hidden className={cn('inline-block size-[0.62em] shrink-0 rounded-[1px] bg-brand', className)} />;
}

export function HectorWordmark({ className }: { className?: string }) {
  return (
    <span className={cn('inline-flex items-center gap-[0.4em] font-medium tracking-tight', className)}>
      <HectorMark />
      <span>hector</span>
    </span>
  );
}
