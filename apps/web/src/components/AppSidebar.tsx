import { Link, useLocation, useNavigate } from '@tanstack/react-router';
import { LogOutIcon, MoonIcon, SearchIcon, SquarePenIcon, SunIcon, XIcon } from 'lucide-react';
import { type ComponentProps, type ReactNode, useRef, useState } from 'react';
import { signOut } from '~/api';
import { useAppData } from '~/app-data';
import { cn } from '~/lib/utils';
import { DESTINATIONS, type Destination, SIDEBAR_DESTINATIONS } from '~/navigation';
import { useSession } from '~/session';
import { isMacLike, SHORTCUTS, shortcutLabel } from '~/shortcuts';
import { setThemePreference, useThemePreference } from '~/theme';
import { HectorWordmark } from './HectorMark';
import { Button } from './ui/button';
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from './ui/menu';
import { SharedTooltipTrigger } from './ui/shared-tooltip';
import {
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarInput,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarTrigger,
  useSidebarMobile,
} from './ui/sidebar';

function useCloseMobileSidebar(): () => void {
  const { isMobile, setOpenMobile } = useSidebarMobile();
  return () => {
    if (isMobile) setOpenMobile(false);
  };
}

function SidebarChromeHeader() {
  return (
    <div className="relative flex h-[var(--workspace-topbar-height)] shrink-0 flex-row items-center gap-2 pr-3">
      <div className="relative top-[calc(var(--workspace-controls-top)-env(safe-area-inset-top))] z-10 ml-[calc(var(--workspace-controls-left)-env(safe-area-inset-left))] flex shrink-0 items-center md:hidden">
        <SidebarTrigger className="relative top-auto translate-y-0" aria-label="Toggle main sidebar" />
      </div>
      <Link
        aria-label="Hector home"
        className="relative z-10 ml-1 flex h-7 w-fit min-w-0 shrink-0 items-center overflow-hidden rounded-md text-foreground outline-hidden ring-ring focus-visible:ring-2 focus-visible:ring-inset md:ml-[var(--workspace-titlebar-content-left)]"
        to="/"
      >
        <HectorWordmark className="text-sm" />
      </Link>
    </div>
  );
}

export function SidebarHeaderIconButton({
  label,
  tooltip = label,
  className,
  children,
  ...rest
}: {
  label: string;
  tooltip?: ReactNode;
  className?: string;
  children?: ReactNode;
} & Omit<ComponentProps<typeof SidebarMenuButton>, 'children' | 'className' | 'tooltip' | 'isActive' | 'aria-label'>) {
  return (
    <SharedTooltipTrigger
      render={
        <SidebarMenuButton
          size="icon"
          type="button"
          aria-label={label}
          {...rest}
          className={cn('relative size-7 shrink-0', className)}
        />
      }
      label={tooltip}
    >
      {children}
      <span
        aria-hidden
        className="pointer-events-none absolute left-1/2 top-1/2 size-[max(100%,3rem)] -translate-1/2 pointer-fine:hidden"
      />
    </SharedTooltipTrigger>
  );
}

function SidebarThreadHeader() {
  const navigate = useNavigate();
  const closeMobileSidebar = useCloseMobileSidebar();
  const searchInputRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const newChatLabel = `New chat (${shortcutLabel(SHORTCUTS.newChat, isMacLike())})`;
  return (
    <div className="flex items-center gap-1">
      <div className="flex h-8 min-w-0 flex-1 items-center gap-2 rounded-md px-2 py-1.5 text-sm font-medium text-sidebar-muted-foreground hover:bg-sidebar-row-hover hover:text-sidebar-foreground focus-within:bg-sidebar-row-hover focus-within:text-sidebar-foreground focus-within:ring-1 focus-within:ring-inset focus-within:ring-ring/70">
        <SearchIcon className="size-4 shrink-0 text-(--sidebar-icon-color)" />
        <SidebarInput
          ref={searchInputRef}
          nativeInput
          type="search"
          value={query}
          onChange={(event) => setQuery(event.currentTarget.value)}
          placeholder="Search"
          aria-label="Search threads"
          className="min-w-0 flex-1"
        />
        {query.length > 0 ? (
          <Button
            type="button"
            size="icon-micro"
            variant="ghost-muted"
            className="shrink-0"
            aria-label="Clear thread search"
            onClick={() => {
              setQuery('');
              searchInputRef.current?.focus();
            }}
          >
            <XIcon className="size-3" />
          </Button>
        ) : null}
      </div>
      <div className="flex shrink-0 items-center">
        <SidebarHeaderIconButton
          label="New chat"
          tooltip={newChatLabel}
          onClick={() => {
            closeMobileSidebar();
            void navigate({ to: '/' });
          }}
        >
          <SquarePenIcon />
        </SidebarHeaderIconButton>
      </div>
    </div>
  );
}

function DestinationRow({ destination, badge }: { destination: Destination; badge?: number }) {
  const closeMobileSidebar = useCloseMobileSidebar();
  const active = useLocation({
    select: (location) => location.pathname === destination.to || location.pathname.startsWith(`${destination.to}/`),
  });
  const Icon = destination.icon;
  return (
    <SidebarMenuItem>
      <SidebarMenuButton isActive={active} render={<Link to={destination.to} onClick={closeMobileSidebar} />}>
        <Icon />
        <span className="min-w-0 flex-1">{destination.label}</span>
        {badge !== undefined && badge > 0 ? (
          <span className="ml-auto min-w-5 rounded-full bg-primary/12 px-1.5 text-center text-2xs font-medium text-primary tabular-nums">
            {badge > 99 ? '99+' : badge}
            <span className="sr-only"> unread</span>
          </span>
        ) : null}
      </SidebarMenuButton>
    </SidebarMenuItem>
  );
}

function SidebarDestinations() {
  const unread = useAppData((state) => state.unreadCount);
  return (
    <SidebarMenu className="gap-px">
      {SIDEBAR_DESTINATIONS.map((destination) => (
        <DestinationRow
          key={destination.to}
          destination={destination}
          {...(destination.to === '/inbox' ? { badge: unread } : {})}
        />
      ))}
    </SidebarMenu>
  );
}

function SidebarThreadList() {
  return (
    <div className="flex flex-col items-center gap-2 px-2 py-6 text-center text-xs text-muted-foreground/60">
      No chats yet
    </div>
  );
}

function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return parts
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('');
}

function AccountMenu() {
  const navigate = useNavigate();
  const user = useSession((state) => state.user);
  const theme = useThemePreference();
  const name = user?.displayName ?? 'Account';
  return (
    <Menu>
      <MenuTrigger
        render={
          <SidebarMenuButton className="min-w-0 flex-1" aria-label={`Account: ${name}`}>
            <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-sidebar-control-surface text-3xs font-semibold text-sidebar-foreground ring-1 ring-sidebar-border">
              {initialsOf(name)}
            </span>
            <span className="truncate">{name}</span>
          </SidebarMenuButton>
        }
      />
      <MenuPopup align="start" side="top" className="min-w-52">
        <MenuItem onClick={() => setThemePreference(theme === 'dark' ? 'light' : 'dark')}>
          {theme === 'dark' ? <SunIcon /> : <MoonIcon />}
          {theme === 'dark' ? 'Use light theme' : 'Use dark theme'}
        </MenuItem>
        {theme === 'system' ? null : (
          <MenuItem onClick={() => setThemePreference('system')}>Match system theme</MenuItem>
        )}
        <MenuItem render={<Link to="/licenses" />}>Open source licenses</MenuItem>
        <MenuSeparator />
        <MenuItem
          onClick={() => {
            void signOut().finally(() => navigate({ to: '/sign-in', replace: true }));
          }}
        >
          <LogOutIcon />
          Sign out
        </MenuItem>
      </MenuPopup>
    </Menu>
  );
}

function SidebarChromeFooter() {
  const navigate = useNavigate();
  const closeMobileSidebar = useCloseMobileSidebar();
  const SettingsIcon = DESTINATIONS.settings.icon;
  return (
    <SidebarFooter>
      <SidebarMenu className="flex-row items-center">
        <SidebarMenuItem className="min-w-0 flex-1">
          <AccountMenu />
        </SidebarMenuItem>
        <SidebarMenuItem className="shrink-0">
          <SharedTooltipTrigger
            render={
              <SidebarMenuButton
                aria-label="Settings"
                size="icon"
                onClick={() => {
                  closeMobileSidebar();
                  void navigate({ to: '/settings' });
                }}
              >
                <SettingsIcon />
              </SidebarMenuButton>
            }
            label="Settings"
          />
        </SidebarMenuItem>
      </SidebarMenu>
    </SidebarFooter>
  );
}

export function AppSidebar() {
  return (
    <>
      <SidebarChromeHeader />
      <SidebarContent
        className="min-h-full"
        fixedHeader={
          <SidebarGroup className="z-[1] gap-2">
            <SidebarThreadHeader />
            <SidebarDestinations />
          </SidebarGroup>
        }
      >
        <SidebarGroup className="flex-1" role="presentation">
          <p className="px-[var(--sidebar-row-content-inset)] pt-1 pb-1.5 text-2xs font-medium text-sidebar-muted-foreground/70">
            Chats
          </p>
          <SidebarThreadList />
        </SidebarGroup>
      </SidebarContent>
      <SidebarChromeFooter />
    </>
  );
}
