import { pathFromRoute } from '@hector/client/memory-format';
import { createFileRoute, Outlet, useParams } from '@tanstack/react-router';
import { MemoryFileList, MemoryFilesProvider, MemoryHeaderActions } from '~/components/memory/MemoryBrowser';
import { SidebarInset } from '~/components/ui/sidebar';
import { WorkspacePageHeader } from '~/components/WorkspacePageHeader';
import { cn } from '~/lib/utils';

export const Route = createFileRoute('/_app/memory')({
  component: MemoryLayout,
});

function MemoryLayout() {
  const params = useParams({ strict: false });
  const active =
    params.scope === undefined || params._splat === undefined
      ? null
      : `${params.scope}/${pathFromRoute(params._splat)}`;
  return (
    <SidebarInset className="h-dvh min-h-0 overflow-hidden overscroll-y-none">
      <MemoryFilesProvider>
        <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-x-hidden bg-background">
          <WorkspacePageHeader>
            <h1 className="truncate text-sm font-medium text-foreground">Memory</h1>
            <MemoryHeaderActions />
          </WorkspacePageHeader>
          <div className="flex min-h-0 flex-1 border-t">
            <aside
              aria-label="Memory files"
              className={cn(
                'flex w-full min-w-0 flex-col pt-2 md:w-72 md:shrink-0 md:border-e',
                active !== null && 'max-md:hidden',
              )}
            >
              <MemoryFileList active={active} />
            </aside>
            <div className={cn('flex min-h-0 min-w-0 flex-1 flex-col', active === null && 'max-md:hidden')}>
              <Outlet />
            </div>
          </div>
        </div>
      </MemoryFilesProvider>
    </SidebarInset>
  );
}
