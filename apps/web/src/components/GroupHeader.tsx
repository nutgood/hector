import type { ReactNode } from 'react';
import { Separator } from './ui/separator';

export function GroupHeader({ icon, label, count }: { icon: ReactNode; label: string; count: number }) {
  return (
    <div className="flex items-center gap-2 px-3 pb-1 text-xs font-medium text-muted-foreground/70 [&_svg]:size-3.5 [&_svg]:shrink-0">
      {icon}
      <h2 className="shrink-0">{label}</h2>
      <span className="shrink-0 tabular-nums text-muted-foreground/50">{count}</span>
      <Separator className="min-w-2 flex-1" />
    </div>
  );
}
