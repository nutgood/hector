import { relativeAge } from '@hector/client/format';
import { canStop, noticedLine, statusLine } from '@hector/client/pursuit-format';
import type { Pursuit, Runner } from '@hector/protocol';
import { Link } from '@tanstack/react-router';
import { SquareIcon } from 'lucide-react';
import { usePursuitStop } from '~/pursuit-stop';
import { Button } from '../ui/button';
import { Spinner } from '../ui/spinner';
import { PursuitStatusGlyph } from './pursuitPresentation';

function StopButton({ pursuit }: { pursuit: Pursuit }) {
  const stopping = usePursuitStop((state) => state.stoppingId === pursuit.id);
  return (
    <Button
      size="xs"
      variant={pursuit.status === 'running' ? 'destructive-outline' : 'outline'}
      aria-label={`Stop ${pursuit.title}`}
      disabled={stopping}
      onClick={() => usePursuitStop.getState().request(pursuit)}
    >
      {stopping ? <Spinner className="size-3.5" /> : <SquareIcon className="size-3" />}
      Stop
    </Button>
  );
}

export function PursuitRow({ pursuit, now, runners }: { pursuit: Pursuit; now: Date; runners: Runner[] }) {
  const line = statusLine(pursuit, now, runners);
  const live = pursuit.status === 'running' || pursuit.status === 'queued';
  return (
    <div className="flex items-start gap-2 rounded-md pe-2 hover:bg-accent/60 has-[a:focus-visible]:ring-1 has-[a:focus-visible]:ring-ring has-[a:focus-visible]:ring-inset">
      <Link
        to="/pursuits/$id"
        params={{ id: pursuit.id }}
        aria-label={`${pursuit.title}, ${line}`}
        className="flex min-w-0 flex-1 items-start gap-3 px-3 py-2.5 outline-hidden"
      >
        <PursuitStatusGlyph pursuit={pursuit} className="mt-0.5" />
        <span className="min-w-0 flex-1">
          <span className="flex min-w-0 items-center gap-2">
            <span className="min-w-0 truncate text-sm font-medium text-foreground">{pursuit.title}</span>
            {live ? null : (
              <span className="ml-auto shrink-0 text-2xs text-muted-foreground tabular-nums">
                {relativeAge(pursuit.finishedAt ?? pursuit.createdAt, now)}
              </span>
            )}
          </span>
          <span className="mt-0.5 block truncate text-xs text-muted-foreground tabular-nums first-letter:uppercase">
            {line}
          </span>
          <span className="mt-1 text-xs text-muted-foreground/80 line-clamp-1">{noticedLine(pursuit.why)}</span>
        </span>
      </Link>
      {live && canStop(pursuit) ? (
        <div className="shrink-0 pt-2">
          <StopButton pursuit={pursuit} />
        </div>
      ) : null}
    </div>
  );
}
