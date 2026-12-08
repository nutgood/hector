import { useNavigate, useRouter } from '@tanstack/react-router';
import { SearchIcon, XIcon } from 'lucide-react';
import { type KeyboardEvent, useEffect, useMemo, useRef, useState } from 'react';
import { cn } from '~/lib/utils';
import { useSession } from '~/session';
import {
  activeSettingsEntry,
  type RouteLike,
  type SettingsNavEntry,
  searchSettings,
  settingsEntries,
  settingsNavGroups,
} from '~/settings-pages';
import { Button } from '../ui/button';
import { Kbd } from '../ui/kbd';
import {
  SidebarContent,
  SidebarGroup,
  SidebarInput,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from '../ui/sidebar';

export function useSettingsEntries(): SettingsNavEntry[] {
  const router = useRouter();
  const isAdmin = useSession((state) => state.user?.role === 'admin');
  return useMemo(() => {
    const routes: RouteLike[] = Object.values(router.routesById).map((route) => ({
      fullPath: route.fullPath,
      options: { staticData: route.options.staticData },
    }));
    return settingsEntries(routes, isAdmin);
  }, [router, isAdmin]);
}

export function useActiveSettingsEntry(pathname: string): SettingsNavEntry | null {
  return activeSettingsEntry(useSettingsEntries(), pathname);
}

function isTypingTarget(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement &&
    (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)
  );
}

export function SettingsSidebarNav({ pathname }: { pathname: string }) {
  const navigate = useNavigate();
  const entries = useSettingsEntries();
  const active = activeSettingsEntry(entries, pathname);
  const searchRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [compactSearchOpen, setCompactSearchOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const results = searchSettings(entries, query);
  const searching = query.trim().length > 0;
  const groups = settingsNavGroups(entries);

  useEffect(() => {
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) return;
      const find = event.key === 'f' && (event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey;
      const slash = event.key === '/' && !event.metaKey && !event.ctrlKey && !event.altKey;
      if (!find && !slash) return;
      if (slash && isTypingTarget(event.target)) return;
      event.preventDefault();
      setCompactSearchOpen(true);
      searchRef.current?.focus();
      searchRef.current?.select();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  useEffect(() => {
    if (compactSearchOpen) searchRef.current?.focus();
  }, [compactSearchOpen]);

  const go = (path: string) => {
    void navigate({ to: path, replace: true });
  };

  const clearSearch = () => {
    setQuery('');
    setActiveIndex(0);
  };

  const pick = (entry: SettingsNavEntry) => {
    clearSearch();
    setCompactSearchOpen(false);
    go(entry.path);
  };

  const onSearchKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Escape' && query.length > 0) {
      event.preventDefault();
      event.stopPropagation();
      clearSearch();
      return;
    }
    if (results.length === 0) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const step = event.key === 'ArrowDown' ? 1 : -1;
      setActiveIndex((current) => (current + step + results.length) % results.length);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      const result = results[Math.min(activeIndex, results.length - 1)];
      if (result) pick(result);
    }
  };

  return (
    <nav
      aria-label="Settings sections"
      className={cn(
        'flex w-60 shrink-0 flex-col border-e bg-sidebar text-sidebar-foreground max-md:w-14',
        compactSearchOpen && 'max-md:absolute max-md:inset-y-0 max-md:start-0 max-md:z-10 max-md:w-full',
      )}
    >
      <SidebarContent className="overflow-x-hidden">
        <SidebarGroup>
          <div className="flex flex-col gap-2">
            <div
              className={cn(
                'flex h-8 items-center gap-2 rounded-md px-2 py-1.5 text-sm font-medium text-sidebar-muted-foreground hover:bg-sidebar-row-hover hover:text-sidebar-foreground',
                !compactSearchOpen && 'max-md:hidden',
              )}
            >
              <SearchIcon className="size-4 shrink-0 text-sidebar-muted-foreground/80" />
              <SidebarInput
                ref={searchRef}
                nativeInput
                type="text"
                value={query}
                onChange={(event) => {
                  setQuery(event.currentTarget.value);
                  setActiveIndex(0);
                }}
                onKeyDown={onSearchKeyDown}
                onFocus={() => setCompactSearchOpen(true)}
                onBlur={() => {
                  if (!searching) setCompactSearchOpen(false);
                }}
                placeholder="Search"
                aria-label="Search settings"
                className="min-w-0 flex-1"
              />
              {searching ? (
                <Button
                  type="button"
                  size="icon-micro"
                  variant="ghost-muted"
                  className="shrink-0"
                  aria-label="Clear settings search"
                  onClick={() => {
                    clearSearch();
                    searchRef.current?.focus();
                  }}
                >
                  <XIcon className="size-3" />
                </Button>
              ) : (
                <Kbd>/</Kbd>
              )}
            </div>
            {searching ? (
              results.length === 0 ? (
                <p role="status" className="px-2 py-6 text-center text-xs text-sidebar-muted-foreground">
                  No settings found
                </p>
              ) : (
                <SidebarMenu role="listbox" aria-label="Settings search results">
                  {results.map((entry, index) => {
                    const Icon = entry.icon;
                    return (
                      <SidebarMenuItem key={entry.path} role="presentation">
                        <SidebarMenuButton
                          role="option"
                          aria-selected={index === activeIndex}
                          tabIndex={-1}
                          isActive={index === activeIndex}
                          onMouseMove={() => setActiveIndex(index)}
                          onMouseDown={(event) => event.preventDefault()}
                          onClick={() => pick(entry)}
                        >
                          <Icon />
                          <span className="truncate">{entry.label}</span>
                        </SidebarMenuButton>
                      </SidebarMenuItem>
                    );
                  })}
                </SidebarMenu>
              )
            ) : (
              <div className="flex flex-col gap-4">
                {compactSearchOpen ? null : (
                  <SidebarMenu className="md:hidden">
                    <SidebarMenuItem>
                      <SidebarMenuButton aria-label="Search settings" onClick={() => setCompactSearchOpen(true)}>
                        <SearchIcon />
                      </SidebarMenuButton>
                    </SidebarMenuItem>
                  </SidebarMenu>
                )}
                {groups.map((group, index) => (
                  <div
                    key={group.key}
                    className="flex flex-col gap-1 max-md:border-t max-md:border-sidebar-border max-md:pt-4 max-md:first:border-t-0 max-md:first:pt-0"
                  >
                    <h3
                      id={`settings-nav-group-${index}`}
                      className={cn(
                        'px-2 text-xs font-medium text-sidebar-muted-foreground/80',
                        group.headingHidden ? 'sr-only' : !compactSearchOpen && 'max-md:sr-only',
                      )}
                    >
                      {group.heading}
                    </h3>
                    <SidebarMenu aria-labelledby={`settings-nav-group-${index}`}>
                      {group.entries.map((entry) => {
                        const Icon = entry.icon;
                        const isActive = active?.path === entry.path;
                        return (
                          <SidebarMenuItem key={entry.path}>
                            <SidebarMenuButton
                              aria-current={isActive ? 'page' : undefined}
                              aria-label={entry.label}
                              isActive={isActive}
                              onClick={() => go(entry.path)}
                            >
                              <Icon />
                              <span className={cn('truncate', !compactSearchOpen && 'max-md:sr-only')}>
                                {entry.label}
                              </span>
                            </SidebarMenuButton>
                          </SidebarMenuItem>
                        );
                      })}
                    </SidebarMenu>
                  </div>
                ))}
              </div>
            )}
          </div>
        </SidebarGroup>
      </SidebarContent>
    </nav>
  );
}
