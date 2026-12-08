import { ChevronLeftIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from '~/lib/utils';
import { Button } from '../ui/button';

export function SettingsSplit({
  list,
  detail,
  detailOpen,
  backLabel,
  onBack,
}: {
  list: ReactNode;
  detail: ReactNode;
  detailOpen: boolean;
  backLabel: string;
  onBack: () => void;
}) {
  return (
    <div className="@container/split overflow-hidden rounded-xl border border-border/60 bg-card/40 shadow-xs/5">
      <div className="grid @min-[46rem]/split:grid-cols-[minmax(15rem,24rem)_minmax(0,1fr)]">
        <div
          className={cn(
            'min-w-0 divide-y divide-border/50 @min-[46rem]/split:border-e @min-[46rem]/split:border-border/50',
            detailOpen && '@max-[46rem]/split:hidden',
          )}
        >
          {list}
        </div>
        <div className={cn('min-w-0', !detailOpen && '@max-[46rem]/split:hidden')}>
          <div className="border-b border-border/50 px-2 py-1.5 @min-[46rem]/split:hidden">
            <Button size="xs" variant="ghost-muted" onClick={onBack}>
              <ChevronLeftIcon />
              {backLabel}
            </Button>
          </div>
          {detail}
        </div>
      </div>
    </div>
  );
}

export function SplitListRow({
  selected,
  icon,
  title,
  subtitle,
  trailing,
  onSelect,
}: {
  selected: boolean;
  icon?: ReactNode;
  title: ReactNode;
  subtitle?: ReactNode;
  trailing?: ReactNode;
  onSelect: () => void;
}) {
  return (
    <div
      className={cn(
        'relative flex items-center gap-3 px-4 py-3 transition-colors',
        selected ? 'bg-accent/60 dark:bg-accent/40' : 'hover:bg-accent/30',
      )}
    >
      <button
        type="button"
        aria-current={selected ? 'true' : undefined}
        onClick={onSelect}
        className="absolute inset-0 cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      >
        <span className="sr-only">{typeof title === 'string' ? title : 'Open'}</span>
      </button>
      {icon ? (
        <span className="pointer-events-none flex size-5 shrink-0 items-center justify-center">{icon}</span>
      ) : null}
      <span className="pointer-events-none flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="truncate text-sm font-medium text-foreground">{title}</span>
        {subtitle ? <span className="truncate text-xs text-muted-foreground">{subtitle}</span> : null}
      </span>
      {trailing ? <span className="relative z-[1] flex shrink-0 items-center gap-2">{trailing}</span> : null}
    </div>
  );
}

export function SplitDetailHeader({
  icon,
  title,
  actions,
}: {
  icon?: ReactNode;
  title: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="flex min-h-14 flex-wrap items-center gap-x-3 gap-y-1.5 px-4 py-3">
      {icon}
      <h3 className="min-w-0 flex-1 basis-40 truncate text-base font-semibold text-foreground">{title}</h3>
      {actions ? <div className="flex shrink-0 items-center gap-1">{actions}</div> : null}
    </div>
  );
}

export function SplitDetailRow({
  title,
  description,
  control,
  children,
}: {
  title: ReactNode;
  description?: ReactNode;
  control?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="@container/detail-row border-t border-border/50 px-4 py-3">
      <div className="flex flex-col gap-2.5 @min-[28rem]/detail-row:flex-row @min-[28rem]/detail-row:items-center @min-[28rem]/detail-row:gap-6">
        <div className="min-w-0 flex-1 space-y-0.5">
          <div className="text-sm font-medium text-foreground">{title}</div>
          {description ? <div className="text-xs text-muted-foreground">{description}</div> : null}
        </div>
        {control ? (
          <div className="flex min-w-0 shrink-0 items-center gap-2 @min-[28rem]/detail-row:max-w-[60%] @min-[28rem]/detail-row:justify-end">
            {control}
          </div>
        ) : null}
      </div>
      {children ? <div className="mt-2.5">{children}</div> : null}
    </div>
  );
}

export function SplitDetailHeading({ children }: { children: ReactNode }) {
  return <h4 className="border-t border-border/50 px-4 pt-5 pb-2 text-sm font-semibold text-foreground">{children}</h4>;
}
