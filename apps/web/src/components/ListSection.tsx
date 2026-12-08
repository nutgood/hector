import type { ComponentProps, ReactNode } from 'react';
import { cn } from '~/lib/utils';
import { Separator } from './ui/separator';

export function ListGroup({ className, ...props }: ComponentProps<'div'>) {
  return (
    <div
      data-slot="list-group"
      {...props}
      className={cn(
        'relative overflow-hidden rounded-xl border border-border/60 bg-card/40 text-foreground shadow-xs/5',
        '*:not-first:border-t *:not-first:border-border/50',
        className,
      )}
    />
  );
}

export function ListSection({
  title,
  icon,
  count,
  action,
  description,
  children,
  className,
}: {
  title: string;
  icon?: ReactNode;
  count?: number;
  action?: ReactNode;
  description?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={cn('space-y-2.5', className)}>
      <div className="flex min-h-7 flex-wrap items-center justify-between gap-x-4 gap-y-1 px-3 sm:px-4">
        <h2 className="flex min-h-7 items-center gap-2 text-base font-semibold text-foreground">
          {icon}
          {title}
          {count === undefined ? null : (
            <span className="text-sm font-normal tabular-nums text-muted-foreground/70">{count}</span>
          )}
        </h2>
        {action ? <div className="flex min-h-7 items-center justify-end gap-1">{action}</div> : null}
        {description ? <p className="w-full text-xs text-muted-foreground">{description}</p> : null}
      </div>
      <ListGroup>{children}</ListGroup>
    </section>
  );
}

export function ListRow({
  title,
  description,
  status,
  control,
  className,
}: {
  title: ReactNode;
  description?: ReactNode;
  status?: ReactNode;
  control?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn('@container/list-row px-4 py-3 sm:px-5', className)}>
      <div className="flex flex-col gap-3 @min-[32rem]/list-row:grid @min-[32rem]/list-row:grid-cols-[minmax(0,1fr)_auto] @min-[32rem]/list-row:items-center @min-[32rem]/list-row:gap-8">
        <div className="min-w-0 flex-1 space-y-1">
          <h3 className="flex min-h-5 min-w-0 items-center gap-1.5 text-sm font-medium text-foreground">{title}</h3>
          {description ? (
            <div className="max-w-2xl text-pretty text-xs leading-normal text-muted-foreground">{description}</div>
          ) : null}
          {status ? <div className="pt-0.5 text-xs text-muted-foreground">{status}</div> : null}
        </div>
        {control ? (
          <div className="flex w-full min-w-0 shrink-0 items-center gap-2 @min-[32rem]/list-row:w-auto @min-[32rem]/list-row:justify-end">
            {control}
          </div>
        ) : null}
      </div>
    </div>
  );
}

export function ListEmptyRow({ icon, title, description }: { icon?: ReactNode; title: string; description: string }) {
  return (
    <div className="px-4 py-3 sm:px-5">
      <p className="flex items-center gap-2 text-sm font-medium text-foreground [&_svg]:size-4 [&_svg]:text-muted-foreground">
        {icon}
        {title}
      </p>
      <p className="mt-1 text-xs text-muted-foreground">{description}</p>
    </div>
  );
}

export function GroupHeader({ icon, label, count }: { icon: ReactNode; label: string; count: number }) {
  return (
    <div className="flex items-center gap-2 px-3 pb-1 text-xs font-medium text-muted-foreground/70 [&_svg]:size-3.5 [&_svg]:shrink-0">
      {icon}
      <h2 className="shrink-0">{label}</h2>
      <span className="shrink-0 tabular-nums text-muted-foreground/50">{count}</span>
      <Separator className="min-w-2 flex-1" />
    </div>
  );
}
