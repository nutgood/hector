import { fetchUserSettings } from '@hector/client/approvals-api';
import { errorText } from '@hector/client/format';
import { groupPursuits } from '@hector/client/pursuit-format';
import { listPursuits } from '@hector/client/pursuits-api';
import { listRunners } from '@hector/client/runners-api';
import type { Pursuit, Runner } from '@hector/protocol';
import { Link } from '@tanstack/react-router';
import {
  CircleCheckIcon,
  CircleDashedIcon,
  CompassIcon,
  LoaderCircleIcon,
  PauseCircleIcon,
  PowerOffIcon,
  Settings2Icon,
} from 'lucide-react';
import { type ReactNode, useCallback, useEffect, useState } from 'react';
import { api } from '~/api';
import { useNow } from '~/hooks/useNow';
import { usePursuitStop } from '~/pursuit-stop';
import { GroupHeader } from '../ListSection';
import { Alert, AlertDescription, AlertTitle } from '../ui/alert';
import { Button } from '../ui/button';
import { Skeleton } from '../ui/skeleton';
import { WorkspaceBreadcrumb, WorkspaceBreadcrumbItem } from '../WorkspaceBreadcrumb';
import { PageError, WorkspaceEmpty, WorkspacePage } from '../WorkspacePage';
import { PursuitRow } from './PursuitRow';

const POLL_MS = 10_000;

type PursuitFlags = { enabled: boolean; paused: boolean };

function usePursuitsData() {
  const [pursuits, setPursuits] = useState<Pursuit[] | null>(null);
  const [runners, setRunners] = useState<Runner[]>([]);
  const [flags, setFlags] = useState<PursuitFlags | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (): Promise<void> => {
    try {
      setPursuits(await listPursuits(api));
      setError(null);
    } catch (cause) {
      setError(errorText(cause));
    }
  }, []);

  useEffect(() => {
    listRunners(api).then(setRunners, () => undefined);
    fetchUserSettings(api).then(
      (settings) => setFlags({ enabled: settings.pursuits.enabled, paused: settings.pursuitsPaused }),
      () => undefined,
    );
  }, []);

  useEffect(() => {
    void load();
    return usePursuitStop.subscribe((state, previous) => {
      if (state.revision !== previous.revision) void load();
    });
  }, [load]);

  const live = pursuits?.some((pursuit) => pursuit.status === 'running' || pursuit.status === 'queued') ?? false;
  useEffect(() => {
    if (!live) return;
    const timer = setInterval(() => void load(), POLL_MS);
    return () => clearInterval(timer);
  }, [live, load]);

  return { pursuits, runners, flags, error };
}

function PursuitsSkeleton() {
  return (
    <div className="space-y-1 pt-6" aria-hidden>
      {[0, 1, 2, 3].map((row) => (
        <div key={row} className="flex items-start gap-3 px-3 py-2.5">
          <Skeleton shape="pill" className="size-4" />
          <div className="min-w-0 flex-1 space-y-2">
            <Skeleton shape="pill" className="h-3.5 w-72 max-w-full" />
            <Skeleton shape="pill" className="h-3 w-48" />
            <Skeleton shape="pill" className="h-3 w-96 max-w-full" />
          </div>
        </div>
      ))}
    </div>
  );
}

function PursuitGroup({
  icon,
  label,
  pursuits,
  now,
  runners,
}: {
  icon: ReactNode;
  label: string;
  pursuits: Pursuit[];
  now: Date;
  runners: Runner[];
}) {
  if (pursuits.length === 0) return null;
  return (
    <div className="space-y-0.5">
      <GroupHeader icon={icon} label={label} count={pursuits.length} />
      {pursuits.map((pursuit) => (
        <PursuitRow key={pursuit.id} pursuit={pursuit} now={now} runners={runners} />
      ))}
    </div>
  );
}

function SettingsLink({ children }: { children: ReactNode }) {
  return (
    <Button size="xs" variant="ghost-muted" render={<Link to="/settings/$" params={{ _splat: 'pursuits' }} />}>
      <Settings2Icon />
      {children}
    </Button>
  );
}

export function PursuitsPage() {
  const now = useNow(15_000);
  const { pursuits, runners, flags, error } = usePursuitsData();
  const groups = groupPursuits(pursuits ?? []);
  const off = flags !== null && !flags.enabled;

  return (
    <WorkspacePage
      width="readable"
      className="gap-5"
      header={
        <>
          <WorkspaceBreadcrumb ariaLabel="Pursuits" className="flex-1">
            <WorkspaceBreadcrumbItem current>
              <h1 className="truncate">Pursuits</h1>
            </WorkspaceBreadcrumbItem>
          </WorkspaceBreadcrumb>
          <SettingsLink>
            <span className="max-sm:hidden">Pursuit settings</span>
            <span className="sm:hidden">Settings</span>
          </SettingsLink>
        </>
      }
    >
      {flags?.paused ? (
        <Alert variant="warning">
          <PauseCircleIcon />
          <AlertTitle>Paused by your admin</AlertTitle>
          <AlertDescription>
            Nothing new starts while the pause is on. Queued pursuits run once it is lifted.
          </AlertDescription>
        </Alert>
      ) : null}
      {off && pursuits !== null && pursuits.length > 0 ? (
        <Alert>
          <PowerOffIcon />
          <AlertTitle>Pursuits are off</AlertTitle>
          <AlertDescription>Hector starts no new ones. Turn them back on in Pursuit settings.</AlertDescription>
        </Alert>
      ) : null}
      <PageError message={error} />
      {pursuits === null ? (
        error === null ? (
          <PursuitsSkeleton />
        ) : null
      ) : pursuits.length === 0 ? (
        <WorkspaceEmpty
          icon={off ? <PowerOffIcon /> : <CompassIcon />}
          title={off ? 'Pursuits are off' : 'No pursuits yet'}
          description={
            off
              ? 'Turn them on and Hector starts looking into things on its own, from your interests, then shows you the result.'
              : 'Hector starts these on its own from your interests: a price you track, a plan that stalled. It works in a sandbox and posts the result to your inbox.'
          }
        >
          <Button
            size="sm"
            variant={off ? 'default' : 'outline'}
            render={<Link to="/settings/$" params={{ _splat: 'pursuits' }} />}
          >
            {off ? 'Turn on in settings' : 'Pursuit settings'}
          </Button>
        </WorkspaceEmpty>
      ) : (
        <div className="space-y-5">
          <PursuitGroup
            icon={<LoaderCircleIcon />}
            label="Running"
            pursuits={groups.running}
            now={now}
            runners={runners}
          />
          <PursuitGroup
            icon={<CircleDashedIcon />}
            label="Queued"
            pursuits={groups.queued}
            now={now}
            runners={runners}
          />
          <PursuitGroup icon={<CircleCheckIcon />} label="Done" pursuits={groups.done} now={now} runners={runners} />
        </div>
      )}
    </WorkspacePage>
  );
}
