import { dateTime, errorText, modelLabel } from '@hector/client/format';
import {
  canStop,
  durationText,
  elapsedMs,
  noticedLine,
  runnerName,
  statusWord,
  stepsText,
  usageDetail,
} from '@hector/client/pursuit-format';
import { fetchPursuit } from '@hector/client/pursuits-api';
import { listRunners } from '@hector/client/runners-api';
import { fetchModels } from '@hector/client/settings-api';
import type { Model, Pursuit, PursuitDetail, Runner } from '@hector/protocol';
import { Link } from '@tanstack/react-router';
import { ArrowUpRightIcon, ChevronRightIcon, CornerLeftUpIcon, InboxIcon, SquareIcon } from 'lucide-react';
import { type ReactNode, useCallback, useEffect, useState } from 'react';
import { api } from '~/api';
import { useNow } from '~/hooks/useNow';
import { usePursuitStop } from '~/pursuit-stop';
import { SettingsEmptyState, SettingsGroup, SettingsSection } from '../settings/SettingsLayout';
import { Button } from '../ui/button';
import { Skeleton } from '../ui/skeleton';
import { Spinner } from '../ui/spinner';
import { WorkspaceBreadcrumb, WorkspaceBreadcrumbItem, WorkspaceBreadcrumbSeparator } from '../WorkspaceBreadcrumb';
import { PageError, WorkspacePage } from '../WorkspacePage';
import { PursuitRow } from './PursuitRow';
import { PursuitStatusGlyph, statusTitle } from './pursuitPresentation';

const POLL_MS = 10_000;

function usePursuitDetail(id: string) {
  const [detail, setDetail] = useState<PursuitDetail | null>(null);
  const [parent, setParent] = useState<Pursuit | null>(null);
  const [runners, setRunners] = useState<Runner[]>([]);
  const [models, setModels] = useState<Model[]>([]);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (): Promise<void> => {
    try {
      setDetail(await fetchPursuit(api, id));
      setError(null);
    } catch (cause) {
      setError(errorText(cause));
    }
  }, [id]);

  useEffect(() => {
    void load();
    listRunners(api).then(
      (roster) => setRunners(roster.items),
      () => undefined,
    );
    fetchModels(api).then(
      (data) => setModels(data.models),
      () => undefined,
    );
    return usePursuitStop.subscribe((state, previous) => {
      if (state.revision !== previous.revision) void load();
    });
  }, [load]);

  const status = detail?.pursuit.status;
  const live = status === 'running' || status === 'queued';
  useEffect(() => {
    if (!live) return;
    const timer = setInterval(() => void load(), POLL_MS);
    return () => clearInterval(timer);
  }, [live, load]);

  const parentId = detail?.pursuit.parentId ?? null;
  useEffect(() => {
    if (parentId === null) {
      setParent(null);
      return;
    }
    fetchPursuit(api, parentId).then(
      (found) => setParent(found.pursuit),
      () => setParent(null),
    );
  }, [parentId]);

  return { detail, parent, runners, models, error };
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[7rem_minmax(0,1fr)] items-baseline gap-4 px-4 py-2.5 text-sm sm:grid-cols-[9rem_minmax(0,1fr)] sm:px-5">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words text-foreground tabular-nums">{children}</dd>
    </div>
  );
}

function timing(pursuit: Pursuit, now: Date): { label: string; value: string }[] {
  const rows = [{ label: 'Queued', value: dateTime(pursuit.createdAt) }];
  if (pursuit.startedAt !== null) rows.push({ label: 'Started', value: dateTime(pursuit.startedAt) });
  if (pursuit.finishedAt !== null) rows.push({ label: 'Finished', value: dateTime(pursuit.finishedAt) });
  const elapsed = elapsedMs(pursuit, now);
  if (elapsed !== null) {
    rows.push({ label: pursuit.finishedAt === null ? 'Running for' : 'Took', value: durationText(elapsed) });
  }
  return rows;
}

function deliverableHint(pursuit: Pursuit): string {
  return pursuit.status === 'queued' || pursuit.status === 'running'
    ? 'Hector posts the result to your inbox when this ends, even if you stop it.'
    : 'Nothing was posted to your inbox for this one.';
}

function LinkRow({ to, icon, title, meta }: { to: ReactNode; icon: ReactNode; title: string; meta: string }) {
  return (
    <div className="relative flex items-center gap-3 px-4 py-3 hover:bg-accent/40 sm:px-5 [&_svg]:shrink-0">
      <span className="text-icon-muted [&_svg]:size-4">{icon}</span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium text-foreground">{title}</span>
        <span className="block truncate text-xs text-muted-foreground">{meta}</span>
      </span>
      <ChevronRightIcon aria-hidden className="size-4 text-icon-muted" />
      {to}
    </div>
  );
}

const STRETCHED_LINK =
  'absolute inset-0 rounded-[inherit] outline-hidden focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring';

function DetailSkeleton() {
  return (
    <div className="space-y-4 px-3 sm:px-4" aria-hidden>
      <Skeleton shape="pill" className="h-3 w-32" />
      <Skeleton shape="pill" className="h-6 w-96 max-w-full" />
      <Skeleton shape="pill" className="h-3.5 w-full" />
      <Skeleton shape="pill" className="h-3.5 w-3/4" />
      <Skeleton shape="card" className="mt-6 h-48 w-full" />
    </div>
  );
}

export function PursuitPage({ id }: { id: string }) {
  const now = useNow(15_000);
  const { detail, parent, runners, models, error } = usePursuitDetail(id);
  const stopping = usePursuitStop((state) => state.stoppingId === id);
  const pursuit = detail?.pursuit ?? null;
  const model = pursuit?.model == null ? null : modelLabel(pursuit.model, models);

  return (
    <WorkspacePage
      width="readable"
      header={
        <WorkspaceBreadcrumb ariaLabel="Pursuit" className="flex-1">
          <WorkspaceBreadcrumbItem>
            <Link
              to="/pursuits"
              className="rounded-sm text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
            >
              Pursuits
            </Link>
          </WorkspaceBreadcrumbItem>
          <WorkspaceBreadcrumbSeparator />
          <WorkspaceBreadcrumbItem current className="min-w-0 flex-1">
            <span className="truncate">{pursuit?.title ?? (error === null ? '' : 'Not found')}</span>
          </WorkspaceBreadcrumbItem>
        </WorkspaceBreadcrumb>
      }
    >
      <PageError message={error} />
      {pursuit === null || detail === null ? (
        error === null ? (
          <DetailSkeleton />
        ) : null
      ) : (
        <>
          <header className="space-y-3 px-3 sm:px-4">
            <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <PursuitStatusGlyph pursuit={pursuit} className="size-3.5" />
              {statusTitle(statusWord(pursuit))}
              {pursuit.depth > 0 ? (
                <>
                  <span aria-hidden className="text-muted-foreground/50">
                    ·
                  </span>
                  Follow-up
                </>
              ) : null}
            </div>
            <h1 className="text-xl font-semibold leading-snug text-foreground text-balance">{pursuit.title}</h1>
            <p className="text-sm leading-relaxed text-foreground/90">{pursuit.goal}</p>
            <p className="text-sm leading-relaxed text-muted-foreground">{noticedLine(pursuit.why)}</p>
            <div className="flex flex-wrap items-center gap-2 pt-1">
              {detail.deliverable !== null ? (
                <Button size="sm" render={<Link to="/inbox/$id" params={{ id: detail.deliverable.id }} />}>
                  <InboxIcon />
                  Open result
                </Button>
              ) : null}
              {pursuit.threadId !== null ? (
                <Button
                  size="sm"
                  variant="outline"
                  render={<Link to="/threads/$id" params={{ id: pursuit.threadId }} />}
                >
                  Open thread
                  <ArrowUpRightIcon />
                </Button>
              ) : null}
              {canStop(pursuit) ? (
                <Button
                  size="sm"
                  variant="destructive-outline"
                  disabled={stopping}
                  onClick={() => usePursuitStop.getState().request(pursuit)}
                >
                  {stopping ? <Spinner /> : <SquareIcon className="size-3.5" />}
                  Stop
                </Button>
              ) : null}
            </div>
          </header>

          <section className="space-y-2.5">
            <h2 className="flex min-h-7 items-center px-3 text-base font-semibold text-foreground sm:px-4">Usage</h2>
            <SettingsGroup>
              <dl className="divide-y divide-border/50">
                <Fact label="Steps">{stepsText(pursuit.steps)}</Fact>
                <Fact label="Tokens">{usageDetail(pursuit.usage)}</Fact>
                <Fact label="Model">
                  {model === null ? (
                    <span className="text-muted-foreground">
                      {pursuit.status === 'queued' ? 'Not started' : 'None'}
                    </span>
                  ) : (
                    <>
                      <span className="font-mono text-xs">{model.model}</span>
                      {model.provider !== null ? (
                        <span className="text-muted-foreground"> · {model.provider}</span>
                      ) : null}
                    </>
                  )}
                </Fact>
                <Fact label="Runner">
                  {runnerName(pursuit.runnerId, runners) ?? (pursuit.status === 'queued' ? 'Not started' : 'sandbox')}
                </Fact>
                {timing(pursuit, now).map((row) => (
                  <Fact key={row.label} label={row.label}>
                    {row.value}
                  </Fact>
                ))}
                {pursuit.error !== null ? (
                  <Fact label="Error">
                    <span className="text-destructive-foreground">{pursuit.error}</span>
                  </Fact>
                ) : null}
              </dl>
            </SettingsGroup>
          </section>

          <SettingsSection title="Deliverable">
            {detail.deliverable === null ? (
              <SettingsEmptyState title="No result yet" description={deliverableHint(pursuit)} />
            ) : (
              <LinkRow
                icon={<InboxIcon />}
                title={detail.deliverable.title}
                meta={`Inbox · ${dateTime(detail.deliverable.createdAt)}${detail.deliverable.readAt === null ? ' · unread' : ''}`}
                to={
                  <Link
                    to="/inbox/$id"
                    params={{ id: detail.deliverable.id }}
                    aria-label={`Open ${detail.deliverable.title}`}
                    className={STRETCHED_LINK}
                  />
                }
              />
            )}
          </SettingsSection>

          <section className="space-y-2.5">
            <h2 className="flex min-h-7 items-center gap-2 px-3 text-base font-semibold text-foreground sm:px-4">
              Follow-ups
              {detail.children.length > 0 ? (
                <span className="text-sm font-normal tabular-nums text-muted-foreground/70">
                  {detail.children.length}
                </span>
              ) : null}
            </h2>
            {parent === null && detail.children.length === 0 ? (
              <SettingsGroup>
                <SettingsEmptyState
                  title="None"
                  description="Hector can queue a follow-up from inside a pursuit when it finds a lead worth chasing."
                />
              </SettingsGroup>
            ) : (
              <div className="space-y-3">
                {parent !== null ? (
                  <SettingsGroup>
                    <LinkRow
                      icon={<CornerLeftUpIcon />}
                      title={parent.title}
                      meta="Started from this pursuit"
                      to={
                        <Link
                          to="/pursuits/$id"
                          params={{ id: parent.id }}
                          aria-label={`Open ${parent.title}`}
                          className={STRETCHED_LINK}
                        />
                      }
                    />
                  </SettingsGroup>
                ) : null}
                {detail.children.length > 0 ? (
                  <div className="space-y-0.5">
                    {detail.children.map((child) => (
                      <PursuitRow key={child.id} pursuit={child} now={now} runners={runners} />
                    ))}
                  </div>
                ) : null}
              </div>
            )}
          </section>
        </>
      )}
    </WorkspacePage>
  );
}
