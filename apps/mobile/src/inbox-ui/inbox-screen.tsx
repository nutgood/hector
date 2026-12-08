import type { ApprovalKind, InboxItem } from '@hector/protocol';
import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { api } from '../app-context';
import { useAppData } from '../chat-ui/app-data';
import { errorText, relativeAge } from '../chat-ui/format';
import { PhoneHomeHeader } from '../chat-ui/phone-nav';
import { type InboxStatus, listInbox, markAllRead } from '../inbox-api';
import { SettingsPage } from '../settings-ui/settings-page';
import { Button, Ellipsis, EmptyState, Index, IndexRow, Section, Segmented, Text, useTheme, useToast } from '../ui';
import { kindLabel, mergeItems, splitInbox } from './inbox-format';
import { UnreadMark } from './unread-mark';

function InboxRow({
  item,
  approvalKinds,
  now,
  onOpen,
}: {
  item: InboxItem;
  approvalKinds: ReadonlyMap<string, ApprovalKind>;
  now: Date;
  onOpen: () => void;
}) {
  const unread = item.readAt === null;
  const kind = kindLabel(item, approvalKinds);
  return (
    <IndexRow
      leading={<UnreadMark unread={unread} />}
      title={item.title}
      titleTone={unread ? 'ink' : 'ink2'}
      description={kind}
      monoDescription
      meta={relativeAge(item.createdAt, now)}
      onPress={onOpen}
      accessibilityLabel={`${unread ? 'Unread ' : ''}${kind}: ${item.title}`}
    />
  );
}

export function InboxScreen() {
  const { space } = useTheme();
  const router = useRouter();
  const toast = useToast();
  const { pendingApprovals, unreadCount, reloadUnread } = useAppData();
  const [status, setStatus] = useState<InboxStatus>('all');
  const [items, setItems] = useState<InboxItem[] | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [markingAll, setMarkingAll] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const approvalKinds = useMemo(
    () => new Map(pendingApprovals.map((approval) => [approval.id, approval.kind])),
    [pendingApprovals],
  );
  const now = new Date();

  const load = useCallback(async (): Promise<void> => {
    try {
      const page = await listInbox(api, status);
      setItems(page.items);
      setCursor(page.nextCursor);
      setError(null);
    } catch (cause) {
      setError(errorText(cause));
    }
  }, [status]);

  useFocusEffect(
    useCallback(() => {
      void load();
      reloadUnread().catch(() => undefined);
    }, [load, reloadUnread]),
  );

  async function loadMore(): Promise<void> {
    if (cursor === null) {
      return;
    }
    setLoadingMore(true);
    try {
      const page = await listInbox(api, status, cursor);
      setItems((current) => mergeItems(current ?? [], page.items));
      setCursor(page.nextCursor);
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setLoadingMore(false);
    }
  }

  async function readAll(): Promise<void> {
    setMarkingAll(true);
    try {
      await markAllRead(api);
      toast('marked read · inbox');
      await Promise.all([load(), reloadUnread()]);
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setMarkingAll(false);
    }
  }

  function changeStatus(next: InboxStatus): void {
    setItems(null);
    setCursor(null);
    setStatus(next);
  }

  const open = (item: InboxItem) => router.push(`/inbox/${item.id}`);
  const { blockers, rest } = splitInbox(items ?? []);
  const unreadOption = unreadCount > 0 ? `Unread · ${unreadCount}` : 'Unread';

  const controls = (
    <View style={[styles.controls, { gap: space.md }]}>
      <Segmented
        options={[
          { value: 'all', label: 'All' },
          { value: 'unread', label: unreadOption },
        ]}
        value={status}
        onChange={changeStatus}
      />
      <Button
        label="Mark all read"
        variant="secondary"
        size="sm"
        loading={markingAll}
        disabled={unreadCount === 0}
        onPress={() => void readAll()}
      />
    </View>
  );

  return (
    <SettingsPage
      title="Inbox"
      lede="What Hector did while you were away, and what it needs from you."
      phoneHeader={<PhoneHomeHeader current="inbox" />}
      action={controls}
    >
      {error !== null ? (
        <Text variant="meta" tone="danger" accessibilityRole="alert" style={{ marginTop: -space.lg }}>
          {error}
        </Text>
      ) : null}
      {items === null ? (
        error === null ? (
          <Ellipsis variant="meta" />
        ) : null
      ) : items.length === 0 ? (
        status === 'unread' ? (
          <EmptyState
            label="Unread"
            title="You're caught up."
            body="New job results, watch hits and anything Hector needs from you show up here first."
            action={<Button label="Show all" variant="secondary" onPress={() => changeStatus('all')} />}
          />
        ) : (
          <EmptyState
            label="Inbox"
            title="Nothing here yet."
            body="Scheduled jobs, watches and the heartbeat post here. Approvals Hector waits on are pinned to the top."
            action={<Button label="Set up a job" arrow onPress={() => router.push('/settings/jobs')} />}
          />
        )
      ) : (
        <>
          {blockers.length > 0 ? (
            <Section ordinal="01" label="Needs you">
              <Index>
                {blockers.map((item) => (
                  <InboxRow
                    key={item.id}
                    item={item}
                    approvalKinds={approvalKinds}
                    now={now}
                    onOpen={() => open(item)}
                  />
                ))}
              </Index>
            </Section>
          ) : null}
          {rest.length > 0 ? (
            <Section ordinal={blockers.length > 0 ? '02' : '01'} label={status === 'unread' ? 'Unread' : 'Latest'}>
              <Index>
                {rest.map((item) => (
                  <InboxRow
                    key={item.id}
                    item={item}
                    approvalKinds={approvalKinds}
                    now={now}
                    onOpen={() => open(item)}
                  />
                ))}
              </Index>
            </Section>
          ) : null}
          {cursor !== null ? (
            <Button
              label="Load more"
              variant="secondary"
              loading={loadingMore}
              onPress={() => void loadMore()}
              style={{ marginTop: -space.lg }}
            />
          ) : null}
        </>
      )}
    </SettingsPage>
  );
}

const styles = StyleSheet.create({
  controls: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap' },
});
