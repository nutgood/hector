import type { ReactNode } from 'react';
import { cn } from '~/lib/utils';
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from './ui/empty';
import { SidebarInset } from './ui/sidebar';
import { WorkspacePageContainer, type WorkspacePageWidth } from './WorkspacePageContainer';
import { WorkspacePageHeader } from './WorkspacePageHeader';

export function WorkspacePage({
  header,
  width = 'readable',
  className,
  children,
}: {
  header: ReactNode;
  width?: WorkspacePageWidth;
  className?: string;
  children: ReactNode;
}) {
  return (
    <SidebarInset className="h-dvh min-h-0 overflow-hidden overscroll-y-none">
      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-x-hidden bg-background">
        <WorkspacePageHeader>{header}</WorkspacePageHeader>
        <div className="topbar-scroll-fade scrollbar-gutter-both min-h-0 flex-1 overflow-y-auto">
          <WorkspacePageContainer width={width} className={cn('min-h-full', className)}>
            {children}
          </WorkspacePageContainer>
        </div>
      </div>
    </SidebarInset>
  );
}

export function WorkspaceEmpty({
  icon,
  title,
  description,
  children,
}: {
  icon: ReactNode;
  title: string;
  description: ReactNode;
  children?: ReactNode;
}) {
  return (
    <Empty className="flex-1">
      <div className="w-full max-w-lg px-2 py-12">
        <EmptyHeader className="max-w-none">
          <EmptyMedia variant="icon">{icon}</EmptyMedia>
          <EmptyTitle>{title}</EmptyTitle>
          <EmptyDescription>{description}</EmptyDescription>
        </EmptyHeader>
        {children === undefined ? null : <EmptyContent className="mt-6">{children}</EmptyContent>}
      </div>
    </Empty>
  );
}

export function PageError({ message }: { message: string | null }) {
  if (message === null) {
    return null;
  }
  return (
    <p
      role="alert"
      className="rounded-lg border border-destructive/30 bg-destructive/6 px-3 py-2 text-xs text-destructive-foreground"
    >
      {message}
    </p>
  );
}
