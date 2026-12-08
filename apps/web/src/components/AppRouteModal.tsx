import { Dialog as DialogPrimitive } from '@base-ui/react/dialog';
import { useNavigate } from '@tanstack/react-router';
import { XIcon } from 'lucide-react';
import { type CSSProperties, type ReactNode, useEffect, useRef, useState } from 'react';
import { cn } from '~/lib/utils';
import { useNativeTitlebarHeight } from '~/lib/windowControlsOverlay';
import { mainLocationHref } from '~/main-location';
import { Button } from './ui/button';
import { DialogBackdrop } from './ui/dialog';
import { closeOpenPopups } from './ui/open-popups';
import { SharedTooltipTrigger } from './ui/shared-tooltip';
import { SidebarInset } from './ui/sidebar';

export function useCloseAppModal(): () => void {
  const navigate = useNavigate();
  return () => void navigate({ href: mainLocationHref(), replace: true });
}

export function AppRouteModal({
  label,
  className,
  onClose,
  children,
}: {
  label: string;
  className?: string;
  onClose?: () => void;
  children: ReactNode;
}) {
  const closeAppModal = useCloseAppModal();
  const [open, setOpen] = useState(true);
  const popupRef = useRef<HTMLDivElement>(null);
  const backdropPressRef = useRef(false);
  const nativeTitlebarHeight = useNativeTitlebarHeight();
  useEffect(closeOpenPopups, []);

  return (
    <>
      <SidebarInset className="h-dvh min-h-0" aria-hidden />
      <DialogPrimitive.Root
        open={open}
        disablePointerDismissal
        onOpenChange={(nextOpen, details) => {
          if (nextOpen) return;
          if (details.reason === 'escape-key' && details.event.repeat) return details.cancel();
          setOpen(false);
        }}
        onOpenChangeComplete={(nextOpen) => {
          if (!nextOpen) (onClose ?? closeAppModal)();
        }}
      >
        <DialogPrimitive.Portal>
          <DialogBackdrop />
          <DialogPrimitive.Viewport
            style={
              {
                '--app-modal-top-inset': `max(env(safe-area-inset-top), ${nativeTitlebarHeight}px)`,
                '--app-modal-sm-top': `max(1.5rem, ${nativeTitlebarHeight}px)`,
              } as CSSProperties
            }
            className="fixed inset-0 z-50 flex items-center justify-center [-webkit-app-region:no-drag] sm:p-6 sm:pt-(--app-modal-sm-top) lg:p-10"
            onPointerDown={(event) => {
              backdropPressRef.current = event.target === event.currentTarget;
            }}
            onPointerUp={(event) => {
              if (event.target !== event.currentTarget) backdropPressRef.current = false;
            }}
            onClick={(event) => {
              if (backdropPressRef.current && event.target === event.currentTarget) setOpen(false);
              backdropPressRef.current = false;
            }}
          >
            <DialogPrimitive.Popup
              ref={popupRef}
              initialFocus={popupRef}
              aria-label={label}
              data-slot="dialog-popup"
              data-app-modal=""
              className={cn(
                'relative flex size-full min-h-0 min-w-0 flex-col overflow-hidden bg-background text-foreground outline-none transition-[opacity,scale] duration-150 ease-out max-sm:pt-(--app-modal-top-inset) max-sm:pb-safe data-ending-style:scale-[0.985] data-ending-style:opacity-0 data-starting-style:scale-[0.985] data-starting-style:opacity-0 sm:max-h-[60rem] sm:max-w-[80rem] sm:rounded-2xl sm:border sm:shadow-2xl/40',
                className,
              )}
            >
              {children}
            </DialogPrimitive.Popup>
          </DialogPrimitive.Viewport>
        </DialogPrimitive.Portal>
      </DialogPrimitive.Root>
    </>
  );
}

export function AppRouteModalClose({ label = 'Close' }: { label?: string }) {
  return (
    <SharedTooltipTrigger
      render={<DialogPrimitive.Close aria-label={label} render={<Button size="icon-sm" variant="ghost" />} />}
      label="Close (Esc)"
      side="bottom"
    >
      <XIcon />
    </SharedTooltipTrigger>
  );
}
