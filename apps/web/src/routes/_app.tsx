import { createFileRoute, Outlet, redirect, useLocation, useNavigate } from '@tanstack/react-router';
import { useEffect } from 'react';
import { loadSession } from '~/api';
import { useAppDataPolling } from '~/app-data';
import { useChatDataLoader } from '~/chat/chat-data';
import { ThreadActionDialogs } from '~/chat/ThreadActionDialogs';
import { AppSidebarLayout } from '~/components/AppSidebarLayout';
import { CommandPalette } from '~/components/CommandPalette';
import { DesktopSync } from '~/components/DesktopSync';
import { StopPursuitDialog } from '~/components/pursuits/StopPursuitDialog';
import { useRememberMainLocation } from '~/main-location';
import { usePushNavigation } from '~/push';
import { useSession } from '~/session';

export const Route = createFileRoute('/_app')({
  beforeLoad: async ({ location }) => {
    const user = useSession.getState().user ?? (await loadSession());
    if (user === null) {
      throw redirect({ to: '/sign-in', search: { redirect: location.href }, replace: true });
    }
  },
  component: AppLayout,
});

function useSignedOutRedirect(): void {
  const navigate = useNavigate();
  const href = useLocation({ select: (location) => location.href });
  const signedOut = useSession((state) => state.signedOut);
  useEffect(() => {
    if (signedOut) {
      void navigate({ to: '/sign-in', search: { redirect: href }, replace: true });
    }
  }, [signedOut, href, navigate]);
}

function AppLayout() {
  useSignedOutRedirect();
  useAppDataPolling();
  useChatDataLoader();
  useRememberMainLocation();
  usePushNavigation();
  return (
    <CommandPalette>
      <AppSidebarLayout>
        <Outlet />
      </AppSidebarLayout>
      <DesktopSync />
      <ThreadActionDialogs />
      <StopPursuitDialog />
    </CommandPalette>
  );
}
