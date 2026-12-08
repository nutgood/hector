import { useNavigate } from '@tanstack/react-router';
import { type CSSProperties, type ReactNode, useEffect, useState, useSyncExternalStore } from 'react';
import { getLocalStorageItem, isFiniteNumber, removeLocalStorageItem } from '~/hooks/useLocalStorage';
import { cn } from '~/lib/utils';
import { isMacLike, matchesShortcut, SHORTCUTS, shortcutLabel } from '~/shortcuts';
import { AppSidebar } from './AppSidebar';
import { SharedTooltipTrigger } from './ui/shared-tooltip';
import {
  Sidebar,
  SidebarProvider,
  SidebarRail,
  SidebarTrigger,
  useMobileSidebarSheetMounted,
  useSidebar,
} from './ui/sidebar';

const SIDEBAR_WIDTH_STORAGE_KEY = 'hector:sidebar-width';
const SIDEBAR_OPEN_STORAGE_KEY = 'hector:sidebar-open';
const SIDEBAR_DEFAULT_WIDTH = 16 * 16;
const SIDEBAR_MIN_WIDTH = 13 * 16;
const MAIN_CONTENT_MIN_WIDTH = 40 * 16;

function subscribeToViewportWidth(onChange: () => void): () => void {
  window.addEventListener('resize', onChange);
  return () => window.removeEventListener('resize', onChange);
}

function readViewportWidth(): number {
  return window.innerWidth;
}

function readInitialSidebarWidth(): number {
  const stored = getLocalStorageItem(SIDEBAR_WIDTH_STORAGE_KEY, isFiniteNumber);
  return stored === null ? SIDEBAR_DEFAULT_WIDTH : Math.max(SIDEBAR_MIN_WIDTH, stored);
}

function isKeybindingCaptureTarget(event: KeyboardEvent): boolean {
  return event.target instanceof HTMLElement && event.target.closest('[data-keybinding-capture]') !== null;
}

function SidebarControl() {
  const navigate = useNavigate();
  const { toggleSidebar } = useSidebar();
  const mobileSidebarSheetMounted = useMobileSidebarSheetMounted();
  const mac = isMacLike();

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || isKeybindingCaptureTarget(event)) return;
      if (matchesShortcut(event, SHORTCUTS.toggleSidebar, mac)) {
        event.preventDefault();
        event.stopPropagation();
        toggleSidebar();
        return;
      }
      if (matchesShortcut(event, SHORTCUTS.newChat, mac)) {
        event.preventDefault();
        event.stopPropagation();
        void navigate({ to: '/' });
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [mac, navigate, toggleSidebar]);

  return (
    <div
      className={cn(
        'pointer-events-none fixed left-[var(--workspace-controls-left)] top-[var(--workspace-controls-top)] z-50 flex h-[var(--workspace-topbar-height)] items-center [body:has([data-slot=sheet-popup])_&]:hidden',
        mobileSidebarSheetMounted && 'hidden',
      )}
      data-sidebar-control=""
    >
      <SharedTooltipTrigger
        render={<SidebarTrigger className="pointer-events-auto" aria-label="Toggle main sidebar" />}
        label={`Toggle main sidebar (${shortcutLabel(SHORTCUTS.toggleSidebar, mac)})`}
        side="bottom"
      />
    </div>
  );
}

export function AppSidebarLayout({ children }: { children: ReactNode }) {
  const [sidebarWidth, setSidebarWidth] = useState(readInitialSidebarWidth);
  const viewportWidth = useSyncExternalStore(subscribeToViewportWidth, readViewportWidth);
  const sidebarMaximumWidth = Math.max(SIDEBAR_MIN_WIDTH, viewportWidth - MAIN_CONTENT_MIN_WIDTH);
  const clampedWidth = Math.min(sidebarMaximumWidth, Math.max(SIDEBAR_MIN_WIDTH, sidebarWidth));
  const resetSidebarWidth = () => {
    removeLocalStorageItem(SIDEBAR_WIDTH_STORAGE_KEY);
    setSidebarWidth(SIDEBAR_DEFAULT_WIDTH);
  };

  return (
    <SidebarProvider
      className="h-dvh! min-h-0!"
      data-panel-animations="false"
      storageKey={SIDEBAR_OPEN_STORAGE_KEY}
      style={{ '--sidebar-width': `${clampedWidth}px` } as CSSProperties}
    >
      <Sidebar
        side="left"
        collapsible="offcanvas"
        data-app-sidebar=""
        role="navigation"
        aria-label="Hector"
        resizable={{
          collapseOnResize: true,
          maxWidth: sidebarMaximumWidth,
          minWidth: SIDEBAR_MIN_WIDTH,
          shouldAcceptWidth: ({ currentWidth, nextWidth, wrapper }) =>
            nextWidth <= currentWidth || wrapper.clientWidth - nextWidth >= MAIN_CONTENT_MIN_WIDTH,
          storageKey: SIDEBAR_WIDTH_STORAGE_KEY,
          onResize: setSidebarWidth,
        }}
      >
        <AppSidebar />
        <SidebarRail onDoubleClick={resetSidebarWidth} />
      </Sidebar>
      {children}
      <SidebarControl />
    </SidebarProvider>
  );
}
