import type { ReactNode } from 'react';
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from './ui/empty';
import { SidebarInset } from './ui/sidebar';
import { WorkspacePageHeader } from './WorkspacePageHeader';

export function PlaceholderPage({
  title,
  heading,
  description,
  icon,
  children,
}: {
  title: string;
  heading: string;
  description: string;
  icon?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <SidebarInset className="h-dvh min-h-0 overflow-hidden overscroll-y-none">
      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-x-hidden bg-background">
        <WorkspacePageHeader>
          <h1 className="truncate text-sm font-medium text-foreground">{title}</h1>
        </WorkspacePageHeader>
        <Empty className="flex-1">
          <div className="w-full max-w-lg px-8 py-12">
            <EmptyHeader className="max-w-none">
              {icon === undefined ? null : <EmptyMedia variant="icon">{icon}</EmptyMedia>}
              <EmptyTitle>{heading}</EmptyTitle>
              <EmptyDescription>{description}</EmptyDescription>
            </EmptyHeader>
            {children === undefined ? null : <EmptyContent className="mt-6">{children}</EmptyContent>}
          </div>
        </Empty>
      </div>
    </SidebarInset>
  );
}
