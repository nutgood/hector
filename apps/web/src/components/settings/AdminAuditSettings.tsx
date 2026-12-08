import { actorName, auditActionLabel, auditDetail, auditFields, listAudit, listUsers } from '@hector/client/admin-api';
import { dateTime } from '@hector/client/format';
import type { AuditEvent, User } from '@hector/protocol';
import { BellIcon, ChevronRightIcon } from 'lucide-react';
import { useState } from 'react';
import { api } from '~/api';
import { useResource } from '~/hooks/useResource';
import { attempt } from '~/lib/notify';
import { cn } from '~/lib/utils';
import { Button } from '../ui/button';
import { Spinner } from '../ui/spinner';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../ui/table';
import {
  SettingsDetail,
  SettingsDetails,
  SettingsEmptyRow,
  SettingsGroup,
  SettingsLoadingRows,
  SettingsPageContainer,
  SettingsSection,
} from './SettingsLayout';

type AuditState = { events: AuditEvent[]; cursor: string | null };

type People = Pick<User, 'id' | 'displayName'>[];

function subjectName(event: AuditEvent, people: People): string | null {
  return event.subjectUserId === null || event.subjectUserId === event.actorUserId
    ? null
    : actorName(event.subjectUserId, people);
}

function AuditActionLabel({ event }: { event: AuditEvent }) {
  return (
    <span className="flex min-w-0 items-center gap-1.5 font-medium text-foreground">
      <span className="truncate">{auditActionLabel(event.action)}</span>
      {event.notify ? (
        <BellIcon aria-label="Member notified" className="size-3 shrink-0 text-muted-foreground" />
      ) : null}
    </span>
  );
}

function AuditEventRow({ event, people }: { event: AuditEvent; people: People }) {
  const [open, setOpen] = useState(false);
  const fields = auditFields(event);
  const subject = subjectName(event, people);
  const who = [actorName(event.actorUserId, people), subject === null ? null : `→ ${subject}`]
    .filter((part) => part !== null)
    .join(' ');
  return (
    <div data-slot="settings-row" data-audit-event="">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((current) => !current)}
        className="flex w-full cursor-pointer items-start gap-2 px-3 py-2.5 text-start text-[0.8125rem] outline-none hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
      >
        <span className="min-w-0 flex-1 space-y-0.5">
          <span className="flex min-w-0 items-baseline justify-between gap-3">
            <AuditActionLabel event={event} />
            <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{dateTime(event.at)}</span>
          </span>
          <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
            <span className="truncate">{who}</span>
            {event.ip === null ? null : (
              <>
                <span aria-hidden className="text-muted-foreground/50">
                  ·
                </span>
                <span className="shrink-0 font-mono text-2xs">{event.ip}</span>
              </>
            )}
          </span>
        </span>
        <ChevronRightIcon
          aria-hidden
          className={cn(
            'mt-0.5 size-3.5 shrink-0 text-icon-muted transition-transform duration-150',
            open && 'rotate-90',
            fields.length === 0 && 'invisible',
          )}
        />
      </button>
      {open && fields.length > 0 ? (
        <div className="px-3 pb-3">
          <div className="rounded-lg border border-border/60 bg-muted/30 px-3 py-2.5">
            <SettingsDetails>
              {fields.map(([key, value]) => (
                <SettingsDetail key={key} label={key}>
                  <span className="font-mono text-2xs break-all">{value}</span>
                </SettingsDetail>
              ))}
            </SettingsDetails>
          </div>
        </div>
      ) : null}
    </div>
  );
}

export function AdminAuditSettings() {
  const users = useResource(() => listUsers(api), []);
  const first = useResource(async (): Promise<AuditState> => {
    const page = await listAudit(api, 'admin', null);
    return { events: page.items, cursor: page.nextCursor };
  }, []);
  const [loadingMore, setLoadingMore] = useState(false);
  const people = users.data ?? [];
  const state = first.data;

  const loadMore = async () => {
    if (state === null || state.cursor === null) return;
    setLoadingMore(true);
    await attempt('Could not load more events', async () => {
      const page = await listAudit(api, 'admin', state.cursor);
      first.setData({ events: [...state.events, ...page.items], cursor: page.nextCursor });
    });
    setLoadingMore(false);
  };

  return (
    <SettingsPageContainer width="wide">
      <SettingsSection
        title="Audit log"
        variant="plain"
        description="Sign-ins, device and passkey changes, secrets, installs and admin actions across the instance."
      >
        {state === null ? (
          first.error === null ? (
            <SettingsLoadingRows rows={5} />
          ) : (
            <SettingsGroup>
              <SettingsEmptyRow>{first.error}</SettingsEmptyRow>
            </SettingsGroup>
          )
        ) : state.events.length === 0 ? (
          <SettingsGroup>
            <SettingsEmptyRow>Nothing recorded yet.</SettingsEmptyRow>
          </SettingsGroup>
        ) : (
          <>
            <SettingsGroup className="overflow-hidden max-sm:hidden">
              <Table className="text-[0.8125rem]">
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <TableHead className="w-36 ps-4">Time</TableHead>
                    <TableHead>Event</TableHead>
                    <TableHead className="max-sm:hidden">Actor</TableHead>
                    <TableHead className="max-md:hidden">Subject</TableHead>
                    <TableHead className="pe-4 max-lg:hidden">IP</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {state.events.map((event) => {
                    const detail = auditDetail(event);
                    return (
                      <TableRow key={event.id} className="border-border/50">
                        <TableCell className="ps-4 align-top whitespace-nowrap text-muted-foreground tabular-nums">
                          {dateTime(event.at)}
                        </TableCell>
                        <TableCell className="align-top">
                          <AuditActionLabel event={event} />
                          {detail.length > 0 ? (
                            <div className="mt-0.5 max-w-md truncate font-mono text-2xs text-muted-foreground">
                              {detail}
                            </div>
                          ) : null}
                        </TableCell>
                        <TableCell className="align-top max-sm:hidden">
                          {actorName(event.actorUserId, people)}
                        </TableCell>
                        <TableCell className="align-top text-muted-foreground max-md:hidden">
                          {subjectName(event, people) ?? '—'}
                        </TableCell>
                        <TableCell className="pe-4 align-top font-mono text-2xs text-muted-foreground max-lg:hidden">
                          {event.ip ?? '—'}
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </SettingsGroup>
            <SettingsGroup className="overflow-hidden sm:hidden">
              {state.events.map((event) => (
                <AuditEventRow key={event.id} event={event} people={people} />
              ))}
            </SettingsGroup>
          </>
        )}
        {state !== null && state.cursor !== null ? (
          <div className="flex justify-center pt-2">
            <Button size="sm" variant="outline" disabled={loadingMore} onClick={() => void loadMore()}>
              {loadingMore ? <Spinner size="sm" /> : null}
              Load older events
            </Button>
          </div>
        ) : null}
      </SettingsSection>
    </SettingsPageContainer>
  );
}
