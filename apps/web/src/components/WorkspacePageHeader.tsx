import type { ComponentPropsWithoutRef } from 'react';
import { cn } from '~/lib/utils';

export const COLLAPSED_SIDEBAR_TITLEBAR_INSET_CLASS =
  '[[data-sidebar-state=collapsed]:not([data-sidebar-drag-state=expanded])_&]:pl-[var(--workspace-titlebar-content-left)] [[data-sidebar-drag-state=collapsed]_&]:pl-[var(--workspace-titlebar-content-left)] max-md:[[data-sidebar-state=expanded]_&]:pl-[var(--workspace-titlebar-content-left)] [[data-sidebar-drag-state]_&]:transition-none!';

export function WorkspacePageHeader({ className, ...props }: ComponentPropsWithoutRef<'header'>) {
  return (
    <header
      className={cn(
        'flex h-[var(--workspace-topbar-height)]! min-h-[var(--workspace-topbar-height)]! max-h-[var(--workspace-topbar-height)]! shrink-0 items-center gap-3 pl-(--workspace-gutter-start) pr-(--workspace-gutter-end)',
        COLLAPSED_SIDEBAR_TITLEBAR_INSET_CLASS,
        className,
      )}
      {...props}
    />
  );
}
