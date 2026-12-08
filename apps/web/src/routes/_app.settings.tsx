import { createFileRoute, Outlet, useLocation } from '@tanstack/react-router';
import { AppRouteModal, AppRouteModalClose } from '~/components/AppRouteModal';
import { SettingsSidebarNav, useActiveSettingsEntry } from '~/components/settings/SettingsSidebarNav';

export const Route = createFileRoute('/_app/settings')({
  component: SettingsRouteLayout,
});

function SettingsBreadcrumb({ pathname }: { pathname: string }) {
  const entry = useActiveSettingsEntry(pathname);
  return (
    <nav aria-label="Settings breadcrumb" className="min-w-0">
      <ol className="m-0 flex min-w-0 list-none items-center gap-2 p-0 text-sm sm:gap-3">
        {entry === null ? null : (
          <>
            <li className="flex shrink-0 items-center font-medium text-muted-foreground">Settings</li>
            <li aria-hidden="true" className="flex shrink-0 items-center text-icon-muted">
              /
            </li>
          </>
        )}
        <li aria-current="page" className="flex min-w-0 items-center truncate font-medium text-foreground">
          {entry?.label ?? 'Settings'}
        </li>
      </ol>
    </nav>
  );
}

function SettingsRouteLayout() {
  const pathname = useLocation({ select: (location) => location.pathname });
  return (
    <AppRouteModal label="Settings">
      <div className="relative flex min-h-0 flex-1">
        <SettingsSidebarNav pathname={pathname} />
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          <header className="flex h-12 shrink-0 items-center gap-3 border-b ps-5 pe-2">
            <SettingsBreadcrumb pathname={pathname} />
            <div className="ms-auto flex shrink-0 items-center gap-1">
              <AppRouteModalClose />
            </div>
          </header>
          <div className="flex min-h-0 flex-1 flex-col">
            <Outlet />
          </div>
        </div>
      </div>
    </AppRouteModal>
  );
}
