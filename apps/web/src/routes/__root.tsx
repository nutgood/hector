import { createRootRoute, type ErrorComponentProps, Link, Outlet, useRouter } from '@tanstack/react-router';
import { Button } from '~/components/ui/button';
import { SharedTooltipProvider } from '~/components/ui/shared-tooltip';
import { StandalonePage, StandalonePageHeader } from '~/components/ui/standalone-page';
import { AnchoredToastProvider, ToastProvider } from '~/components/ui/toast';

export const Route = createRootRoute({
  component: RootRouteView,
  errorComponent: RootRouteErrorView,
  notFoundComponent: RootRouteNotFoundView,
});

function RootRouteView() {
  return (
    <ToastProvider>
      <AnchoredToastProvider>
        <SharedTooltipProvider>
          <Outlet />
        </SharedTooltipProvider>
      </AnchoredToastProvider>
    </ToastProvider>
  );
}

function RootRouteNotFoundView() {
  return (
    <main className="flex h-dvh min-h-0 min-w-0 flex-1 items-center justify-center p-6">
      <div className="flex max-w-sm flex-col items-center gap-4 text-center">
        <h1 className="text-lg font-medium text-foreground">Page not found</h1>
        <p className="text-sm text-muted-foreground">This link doesn't point to a page in Hector.</p>
        <Button render={<Link to="/" replace />}>Go home</Button>
      </div>
    </main>
  );
}

function RootRouteErrorView({ error }: ErrorComponentProps) {
  const router = useRouter();
  const message =
    error instanceof Error && error.message.trim().length > 0 ? error.message : 'An unexpected error occurred.';
  return (
    <StandalonePage>
      <StandalonePageHeader title="Something went wrong." description={message} />
      <div className="mt-5 flex flex-wrap gap-2">
        <Button size="sm" onClick={() => void router.invalidate()}>
          Try again
        </Button>
        <Button size="sm" variant="outline" onClick={() => window.location.reload()}>
          Reload app
        </Button>
      </div>
    </StandalonePage>
  );
}
