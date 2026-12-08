import type { ReactNode } from 'react';
import { cn } from '~/lib/utils';
import { observeVisibleAnimation } from '~/lib/visibleAnimation';

export function ActivityShimmerOverlay({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <span
      aria-hidden
      ref={observeVisibleAnimation}
      className="live-activity-focus pointer-events-none absolute inset-y-0 select-none"
    >
      <span className="live-activity-focus-counter block">
        <span className={cn('live-activity-focus-aligned block text-foreground', className)}>{children}</span>
      </span>
    </span>
  );
}
