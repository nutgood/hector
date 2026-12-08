import { InfoIcon, TriangleAlertIcon } from 'lucide-react';
import type { ComponentProps, ComponentPropsWithoutRef, ReactNode } from 'react';
import { cn } from '~/lib/utils';
import { Skeleton } from '../ui/skeleton';

const WIDTH_CLASS = { readable: 'max-w-4xl', wide: 'max-w-5xl', expanded: 'max-w-6xl' } as const;

export function SettingsPageContainer({
  children,
  className,
  width = 'readable',
}: {
  children: ReactNode;
  className?: string;
  width?: keyof typeof WIDTH_CLASS;
}) {
  return (
    <div className="topbar-scroll-fade flex-1 overflow-y-auto" data-settings-page-scroll>
      <div className={cn('mx-auto flex w-full flex-col gap-8 px-5 pt-6 pb-12 sm:px-6', WIDTH_CLASS[width], className)}>
        {children}
      </div>
    </div>
  );
}

export function SettingsGroup({
  variant = 'grouped',
  divided = true,
  className,
  ...props
}: ComponentProps<'div'> & { variant?: 'grouped' | 'plain'; divided?: boolean }) {
  return (
    <div
      data-slot="settings-group"
      {...props}
      className={cn(
        'relative overflow-visible text-foreground',
        variant === 'grouped' ? 'rounded-xl border border-border/60 bg-card/40 shadow-xs/5' : 'space-y-1',
        variant === 'grouped' &&
          divided &&
          '*:not-first:border-t *:not-first:border-border/50 [&>[data-slot=settings-row]]:rounded-none',
        className,
      )}
    />
  );
}

export function SettingsSection({
  title,
  hideTitle = false,
  icon,
  count,
  titleAction,
  headerAction,
  description,
  variant = 'grouped',
  children,
  className,
  ...sectionProps
}: Omit<ComponentPropsWithoutRef<'section'>, 'title'> & {
  title: string;
  hideTitle?: boolean;
  icon?: ReactNode;
  count?: number;
  titleAction?: ReactNode;
  headerAction?: ReactNode;
  description?: ReactNode;
  variant?: 'grouped' | 'plain';
  children: ReactNode;
}) {
  return (
    <section {...sectionProps} className={cn(!hideTitle && 'space-y-2.5', className)}>
      {hideTitle ? (
        <h2 className="sr-only">{title}</h2>
      ) : (
        <div className="flex min-h-7 flex-wrap items-start justify-between gap-x-4 gap-y-1 px-3 sm:px-4">
          <div className="flex min-w-0 items-center gap-1">
            <h2 className="flex min-h-7 items-center gap-2 text-base font-semibold text-foreground">
              {icon}
              {title}
              {count === undefined ? null : (
                <span className="text-sm font-normal tabular-nums text-muted-foreground/70">{count}</span>
              )}
            </h2>
            {titleAction}
          </div>
          {headerAction ? (
            <div className="flex min-h-7 min-w-7 items-center justify-end gap-1">{headerAction}</div>
          ) : null}
          {description ? <p className="w-full text-xs text-muted-foreground">{description}</p> : null}
        </div>
      )}
      <SettingsGroup variant={variant}>{children}</SettingsGroup>
    </section>
  );
}

export function SettingsRow({
  title,
  description,
  status,
  control,
  children,
  className,
  stacked = false,
  ...rowProps
}: Omit<ComponentPropsWithoutRef<'div'>, 'title'> & {
  title: ReactNode;
  description?: ReactNode;
  status?: ReactNode;
  control?: ReactNode;
  children?: ReactNode;
  stacked?: boolean;
}) {
  return (
    <div
      {...rowProps}
      data-slot="settings-row"
      className={cn(
        'group/settings-row @container/settings-row rounded-xl px-3 sm:px-4',
        children ? 'pt-3 pb-3' : 'py-3',
        className,
      )}
    >
      <div
        className={cn(
          'flex flex-col gap-3',
          !stacked &&
            '@min-[32rem]/settings-row:grid @min-[32rem]/settings-row:grid-cols-[minmax(0,1fr)_auto] @min-[32rem]/settings-row:items-center @min-[32rem]/settings-row:gap-8',
        )}
      >
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex min-h-5 items-center gap-1.5">
            <h3 className="flex min-w-0 items-center gap-1.5 text-sm font-medium text-foreground">{title}</h3>
          </div>
          {description ? (
            <p className="max-w-2xl text-pretty text-xs leading-normal text-muted-foreground">{description}</p>
          ) : null}
          {status ? <div className="pt-0.5 text-xs text-muted-foreground">{status}</div> : null}
        </div>
        {control ? (
          <div className="flex w-full min-w-0 shrink-0 items-center gap-2 @min-[32rem]/settings-row:w-auto @min-[32rem]/settings-row:justify-end @min-[32rem]/settings-row:[&_[data-slot=select-trigger]]:min-w-40">
            {control}
          </div>
        ) : null}
      </div>
      {children ? <div className="mt-3">{children}</div> : null}
    </div>
  );
}

export function SettingsNotice({
  tone = 'info',
  children,
  action,
}: {
  tone?: 'info' | 'warning' | 'error';
  children: ReactNode;
  action?: ReactNode;
}) {
  const Icon = tone === 'info' ? InfoIcon : TriangleAlertIcon;
  return (
    <div
      role={tone === 'error' ? 'alert' : 'status'}
      className={cn(
        'flex items-start gap-2.5 rounded-xl border px-3 py-2.5 text-xs leading-relaxed sm:px-4',
        tone === 'info' && 'border-border/60 bg-muted/30 text-muted-foreground',
        tone === 'warning' && 'border-warning/30 bg-warning/8 text-warning-foreground',
        tone === 'error' && 'border-destructive/30 bg-destructive/6 text-destructive-foreground',
      )}
    >
      <Icon
        className={cn(
          'mt-0.5 size-3.5 shrink-0',
          tone === 'info' && 'text-muted-foreground',
          tone === 'warning' && 'text-warning',
          tone === 'error' && 'text-destructive',
        )}
      />
      <div className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <div className="min-w-48 flex-1">{children}</div>
        {action ? <div className="shrink-0">{action}</div> : null}
      </div>
    </div>
  );
}

export function SettingsEmptyRow({ children }: { children: ReactNode }) {
  return (
    <div data-slot="settings-row" className="px-3 py-6 text-center text-xs text-muted-foreground sm:px-4">
      {children}
    </div>
  );
}

export function SettingsEmptyState({
  icon,
  title,
  description,
}: {
  icon?: ReactNode;
  title: string;
  description: string;
}) {
  return (
    <div data-slot="settings-row" className="px-3 py-3 sm:px-4">
      <p className="flex items-center gap-2 text-sm font-medium text-foreground [&_svg]:size-4 [&_svg]:text-muted-foreground">
        {icon}
        {title}
      </p>
      <p className="mt-1 text-xs text-muted-foreground">{description}</p>
    </div>
  );
}

export function SettingsLoadingRows({ rows = 3 }: { rows?: number }) {
  return (
    <SettingsGroup aria-busy="true" aria-label="Loading">
      {Array.from({ length: rows }, (_, index) => `loading-${index}`).map((key) => (
        <div key={key} data-slot="settings-row" className="flex items-center gap-4 px-3 py-3.5 sm:px-4">
          <div className="flex-1 space-y-2">
            <Skeleton className="h-3.5 w-40 rounded" />
            <Skeleton className="h-3 w-64 max-w-full rounded" />
          </div>
          <Skeleton className="h-5 w-9 rounded-full" />
        </div>
      ))}
    </SettingsGroup>
  );
}

export function SettingsDetails({ children }: { children: ReactNode }) {
  return <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-6 gap-y-1.5 text-xs">{children}</dl>;
}

export function SettingsDetail({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words text-foreground">{children}</dd>
    </>
  );
}

export function MonoText({ className, ...props }: ComponentProps<'span'>) {
  return <span className={cn('font-mono text-[0.8125rem] tracking-tight', className)} {...props} />;
}

export function StatusDot({
  tone,
  label,
}: {
  tone: 'success' | 'muted' | 'warning' | 'error' | 'info';
  label: string;
}) {
  return (
    <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
      <span
        aria-hidden
        className={cn(
          'size-1.5 shrink-0 rounded-full',
          tone === 'success' && 'bg-success',
          tone === 'muted' && 'bg-muted-foreground/40',
          tone === 'warning' && 'bg-warning',
          tone === 'error' && 'bg-destructive',
          tone === 'info' && 'bg-info',
        )}
      />
      {label}
    </span>
  );
}
