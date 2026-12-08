import { actorName, auditActionLabel, auditDetail, listAudit, listUsers } from '@hector/client/admin-api';
import { dateTime } from '@hector/client/format';
import type { AuditEvent } from '@hector/protocol';
import { BellIcon } from 'lucide-react';
import { useState } from 'react';
import { api } from '~/api';
import { useResource } from '~/hooks/useResource';
import { attempt } from '~/lib/notify';
import { Button } from '../ui/button';
import { Spinner } from '../ui/spinner';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../ui/table';
import {
  SettingsEmptyRow,
  SettingsGroup,
  SettingsLoadingRows,
  SettingsPageContainer,
  SettingsSection,
} from './SettingsLayout';

type AuditState = { events: AuditEvent[]; cursor: string | null };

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
          <SettingsGroup className="overflow-hidden">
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
                        <div className="flex items-center gap-1.5 font-medium text-foreground">
                          {auditActionLabel(event.action)}
                          {event.notify ? (
                            <BellIcon aria-label="Member notified" className="size-3 text-muted-foreground" />
                          ) : null}
                        </div>
                        {detail.length > 0 ? (
                          <div className="mt-0.5 max-w-md truncate font-mono text-2xs text-muted-foreground">
                            {detail}
                          </div>
                        ) : null}
                      </TableCell>
                      <TableCell className="align-top max-sm:hidden">{actorName(event.actorUserId, people)}</TableCell>
                      <TableCell className="align-top text-muted-foreground max-md:hidden">
                        {event.subjectUserId === null || event.subjectUserId === event.actorUserId
                          ? '—'
                          : actorName(event.subjectUserId, people)}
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
