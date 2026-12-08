import { fetchUserSettings } from '@hector/client/approvals-api';
import { errorText } from '@hector/client/format';
import { deleteJob, listJobs, patchJob, runJobNow } from '@hector/client/jobs-api';
import { deviceTimezone } from '@hector/client/notification-format';
import { jobDetail, scheduleLine, sortJobs } from '@hector/client/schedule-format';
import type { Job } from '@hector/protocol';
import { Link, useNavigate, useSearch } from '@tanstack/react-router';
import {
  CalendarClockIcon,
  ChevronRightIcon,
  EyeIcon,
  HeartPulseIcon,
  MoreHorizontalIcon,
  PlayIcon,
  PlusIcon,
  Trash2Icon,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { api } from '~/api';
import { useNow } from '~/hooks/useNow';
import { ListEmptyRow, ListRow, ListSection } from '../ListSection';
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from '../ui/alert-dialog';
import { Badge } from '../ui/badge';
import { Button } from '../ui/button';
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from '../ui/menu';
import { Skeleton } from '../ui/skeleton';
import { Spinner } from '../ui/spinner';
import { Switch } from '../ui/switch';
import { toastManager } from '../ui/toast';
import { WorkspaceBreadcrumb, WorkspaceBreadcrumbItem, WorkspaceBreadcrumbSeparator } from '../WorkspaceBreadcrumb';
import { PageError, WorkspacePage } from '../WorkspacePage';
import { NewJobDialog } from './NewJobDialog';

function toastError(title: string, cause: unknown): void {
  toastManager.add({ type: 'error', title, description: errorText(cause) });
}

function useJobs() {
  const [jobs, setJobs] = useState<Job[] | null>(null);
  const [timezone, setTimezone] = useState(deviceTimezone);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async (): Promise<void> => {
    try {
      setJobs(sortJobs(await listJobs(api)));
      setError(null);
    } catch (cause) {
      setError(errorText(cause));
    }
  }, []);

  useEffect(() => {
    void reload();
    fetchUserSettings(api).then(
      (settings) => setTimezone(settings.notifications.timezone),
      () => undefined,
    );
  }, [reload]);

  const replace = (job: Job) =>
    setJobs((current) => (current === null ? current : current.map((entry) => (entry.id === job.id ? job : entry))));

  return { jobs, timezone, error, reload, replace };
}

function JobRow({
  job,
  now,
  onToggle,
  onRun,
  onDelete,
}: {
  job: Job;
  now: Date;
  onToggle: (enabled: boolean) => void;
  onRun: () => void;
  onDelete: () => void;
}) {
  const Icon = job.kind === 'watch' ? EyeIcon : CalendarClockIcon;
  const description = job.kind === 'watch' ? job.condition : job.prompt;
  return (
    <ListRow
      title={
        <>
          <Icon aria-hidden className="size-4 shrink-0 text-icon-muted" />
          <span className={job.enabled ? 'min-w-0 truncate' : 'min-w-0 truncate text-muted-foreground'}>
            {job.title}
          </span>
          {job.runningSince !== null ? <Badge variant="info">Running</Badge> : null}
        </>
      }
      description={description ? <span className="line-clamp-2 ps-5.5">{description}</span> : undefined}
      status={
        <span className="flex flex-wrap items-center gap-x-1.5 ps-5.5">
          <span className="font-mono text-2xs">{scheduleLine(job)}</span>
          <span aria-hidden className="text-muted-foreground/50">
            ·
          </span>
          <span>{jobDetail(job, now)}</span>
        </span>
      }
      control={
        <div className="flex items-center gap-2 max-[32rem]:ps-5.5">
          <Switch checked={job.enabled} aria-label={`Enable ${job.title}`} onCheckedChange={onToggle} />
          <Menu>
            <MenuTrigger render={<Button size="icon-sm" variant="ghost" aria-label={`Actions for ${job.title}`} />}>
              <MoreHorizontalIcon className="size-4" />
            </MenuTrigger>
            <MenuPopup align="end">
              <MenuItem onClick={onRun}>
                <PlayIcon />
                Run now
              </MenuItem>
              <MenuSeparator />
              <MenuItem variant="destructive" onClick={onDelete}>
                <Trash2Icon />
                Delete
              </MenuItem>
            </MenuPopup>
          </Menu>
        </div>
      }
    />
  );
}

function HeartbeatRow({ job, now }: { job: Job; now: Date }) {
  return (
    <ListRow
      title={
        <>
          <HeartPulseIcon aria-hidden className="size-4 shrink-0 text-icon-muted" />
          <span className="min-w-0 truncate">{job.title}</span>
        </>
      }
      description={
        <span className="block ps-5.5">
          Reviews your memory, recent threads and open items, and posts only what is worth your time.
        </span>
      }
      status={
        <span className="flex flex-wrap items-center gap-x-1.5 ps-5.5">
          <span>{scheduleLine(job)}</span>
          <span aria-hidden className="text-muted-foreground/50">
            ·
          </span>
          <span>{jobDetail(job, now)}</span>
        </span>
      }
      control={
        <Button
          size="xs"
          variant="outline"
          className="max-[32rem]:ms-5.5"
          render={<Link to="/settings/$" params={{ _splat: 'notifications' }} />}
        >
          Notifications
          <ChevronRightIcon />
        </Button>
      }
    />
  );
}

function JobsSkeleton() {
  return (
    <div className="space-y-2.5" aria-hidden>
      <Skeleton shape="pill" className="ms-4 h-5 w-28" />
      <div className="divide-y divide-border/50 rounded-xl border border-border/60">
        {[0, 1, 2].map((row) => (
          <div key={row} className="flex items-center justify-between gap-3 px-5 py-3">
            <div className="min-w-0 flex-1 space-y-2">
              <Skeleton shape="pill" className="h-4 w-40" />
              <Skeleton shape="pill" className="h-3 w-full max-w-sm" />
              <Skeleton shape="pill" className="h-3 w-48" />
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <Skeleton shape="pill" className="h-5 w-9" />
              <Skeleton className="size-7" />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function DeleteJobDialog({
  job,
  deleting,
  onCancel,
  onConfirm,
}: {
  job: Job | null;
  deleting: boolean;
  onCancel: () => void;
  onConfirm: (job: Job) => void;
}) {
  return (
    <AlertDialog
      open={job !== null}
      onOpenChange={(open) => {
        if (!open && !deleting) onCancel();
      }}
    >
      <AlertDialogPopup>
        <AlertDialogHeader>
          <AlertDialogTitle>Delete “{job?.title ?? 'this job'}”?</AlertDialogTitle>
          <AlertDialogDescription>It stops running. Items it already posted stay in your inbox.</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogClose render={<Button variant="outline" disabled={deleting} />}>Cancel</AlertDialogClose>
          <Button
            variant="destructive"
            disabled={deleting}
            onClick={() => {
              if (job !== null) onConfirm(job);
            }}
          >
            {deleting ? <Spinner /> : null}
            Delete job
          </Button>
        </AlertDialogFooter>
      </AlertDialogPopup>
    </AlertDialog>
  );
}

export function JobsPage() {
  const now = useNow();
  const navigate = useNavigate();
  const search = useSearch({ from: '/_app/jobs' });
  const { jobs, timezone, error, reload, replace } = useJobs();
  const [session, setSession] = useState(0);
  const [confirming, setConfirming] = useState<Job | null>(null);
  const [deleting, setDeleting] = useState(false);
  const creating = search.new === true;

  useEffect(() => {
    if (creating) setSession((current) => current + 1);
  }, [creating]);

  const setCreating = (open: boolean) => {
    void navigate({ to: '/jobs', search: open ? { new: true } : {}, replace: true });
  };

  const toggle = async (job: Job, enabled: boolean): Promise<void> => {
    replace({ ...job, enabled });
    try {
      replace(await patchJob(api, job.id, { enabled }));
      toastManager.add({ type: 'success', title: enabled ? 'Job enabled' : 'Job paused', description: job.title });
    } catch (cause) {
      replace(job);
      toastError('Could not update the job', cause);
    }
  };

  const run = async (job: Job): Promise<void> => {
    try {
      await runJobNow(api, job.id);
      toastManager.add({
        type: 'success',
        title: 'Run queued',
        description: `${job.title} posts to your inbox when it finishes.`,
      });
      await reload();
    } catch (cause) {
      toastError('Could not run the job', cause);
    }
  };

  const remove = async (job: Job): Promise<void> => {
    setDeleting(true);
    try {
      await deleteJob(api, job.id);
      toastManager.add({ type: 'success', title: 'Job deleted', description: job.title });
      await reload();
    } catch (cause) {
      toastError('Could not delete the job', cause);
    } finally {
      setDeleting(false);
      setConfirming(null);
    }
  };

  const heartbeat = jobs?.find((job) => job.kind === 'heartbeat') ?? null;
  const scheduled = jobs?.filter((job) => job.kind !== 'heartbeat') ?? [];

  return (
    <WorkspacePage
      width="readable"
      className="gap-8"
      header={
        <WorkspaceBreadcrumb ariaLabel="Jobs" className="flex-1">
          <WorkspaceBreadcrumbItem>
            <Link
              to="/settings"
              className="rounded-sm text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
            >
              Settings
            </Link>
          </WorkspaceBreadcrumbItem>
          <WorkspaceBreadcrumbSeparator />
          <WorkspaceBreadcrumbItem current>
            <h1 className="truncate">Jobs</h1>
          </WorkspaceBreadcrumbItem>
        </WorkspaceBreadcrumb>
      }
    >
      <PageError message={error} />
      {jobs === null ? (
        error === null ? (
          <JobsSkeleton />
        ) : null
      ) : (
        <>
          <ListSection
            title="Jobs"
            description="Scheduled prompts and page watches. Each run posts its result to your inbox."
            action={
              <Button size="xs" variant="ghost-muted" onClick={() => setCreating(true)}>
                <PlusIcon className="size-3" />
                New job
              </Button>
            }
          >
            {scheduled.length === 0 ? (
              <ListEmptyRow
                title="No jobs yet"
                description="Ask Hector for a morning brief on weekdays, or watch a page until tickets go on sale."
              />
            ) : (
              scheduled.map((job) => (
                <JobRow
                  key={job.id}
                  job={job}
                  now={now}
                  onToggle={(enabled) => void toggle(job, enabled)}
                  onRun={() => void run(job)}
                  onDelete={() => setConfirming(job)}
                />
              ))
            )}
          </ListSection>
          {heartbeat !== null ? (
            <ListSection title="Heartbeat">
              <HeartbeatRow job={heartbeat} now={now} />
            </ListSection>
          ) : null}
        </>
      )}

      <NewJobDialog
        open={creating}
        session={session}
        timezone={timezone}
        onOpenChange={setCreating}
        onCreated={(job) => {
          setCreating(false);
          toastManager.add({ type: 'success', title: 'Job created', description: job.title });
          void reload();
        }}
      />
      <DeleteJobDialog
        job={confirming}
        deleting={deleting}
        onCancel={() => setConfirming(null)}
        onConfirm={(job) => void remove(job)}
      />
    </WorkspacePage>
  );
}
