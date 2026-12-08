import { errorText, relativeAge } from '@hector/client/format';
import { type InboxStatus, listInbox, markAllRead } from '@hector/client/inbox-api';
import { kindLabel, mergeItems, needsYou, splitInbox } from '@hector/client/inbox-format';
import type { InboxItem } from '@hector/protocol';
import { useFocusEffect } from '@react-navigation/native';
import { Fragment, useCallback, useEffect, useLayoutEffect, useState } from 'react';
import { ActivityIndicator, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { api } from '../../app-context';
import { AppSymbol } from '../../components/ui/AppSymbol';
import { AppText } from '../../components/ui/AppText';
import { Button } from '../../components/ui/Button';
import { EmptyState } from '../../components/ui/EmptyState';
import { HeaderButton } from '../../components/ui/HeaderButton';
import { Notice } from '../../components/ui/Notice';
import { RowPressable } from '../../components/ui/RowPressable';
import { SegmentedControl } from '../../components/ui/SegmentedControl';
import { toast } from '../../components/ui/Toast';
import { useTheme } from '../../lib/theme';
import { useRootNavigation } from '../../navigation';
import { useAppData } from '../../state/app-data';
import { useDockInset } from '../home/TabDock';
import { inboxKindIcon, kindTitle } from './inbox-presentation';

function InboxRow({ item, now, onPress }: { item: InboxItem; now: Date; onPress: () => void }) {
  const { c } = useTheme();
  const unread = item.readAt === null;
  const kind = kindTitle(kindLabel(item));
  const blocker = needsYou(item);
  const emphasized = unread || blocker;
  return (
    <RowPressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={[unread ? 'Unread' : null, kind, item.title, relativeAge(item.createdAt, now)]
        .filter(Boolean)
        .join(', ')}
    >
      <View style={styles.row}>
        <View style={styles.mark}>{unread ? <View style={[styles.dot, { backgroundColor: c.primary }]} /> : null}</View>
        <AppSymbol
          name={inboxKindIcon(item)}
          size={17}
          color={blocker ? c.warningForeground : c.iconMuted}
          style={styles.icon}
        />
        <View style={styles.text}>
          <View style={styles.titleLine}>
            <AppText
              weight={emphasized ? 'medium' : 'regular'}
              tone={emphasized ? 'foreground' : 'foregroundMuted'}
              numberOfLines={1}
              style={styles.title}
            >
              {item.title}
            </AppText>
            <AppText textRole="label" tone="foregroundTertiary">
              {relativeAge(item.createdAt, now)}
            </AppText>
          </View>
          <View style={styles.metaLine}>
            <AppText
              textRole="label"
              tone={blocker ? 'warningForeground' : 'foregroundMuted'}
              weight={blocker ? 'medium' : 'regular'}
            >
              {blocker ? 'Needs you' : kind}
            </AppText>
            {blocker ? (
              <>
                <View style={[styles.sep, { backgroundColor: c.dotSeparator }]} />
                <AppText textRole="label" tone="foregroundMuted">
                  {kind}
                </AppText>
              </>
            ) : null}
            {item.priority === 'timely' ? (
              <>
                <View style={[styles.sep, { backgroundColor: c.dotSeparator }]} />
                <AppText textRole="label" tone="foregroundMuted">
                  Timely
                </AppText>
              </>
            ) : null}
          </View>
        </View>
      </View>
    </RowPressable>
  );
}

function InboxGroup({ label, items, now }: { label: string; items: InboxItem[]; now: Date }) {
  const { c } = useTheme();
  const navigation = useRootNavigation();
  if (items.length === 0) {
    return null;
  }
  return (
    <View style={styles.group}>
      <AppText
        textRole="footnote"
        weight="medium"
        tone="foregroundMuted"
        style={styles.groupLabel}
        accessibilityRole="header"
      >
        {label}
      </AppText>
      {items.map((item, index) => (
        <Fragment key={item.id}>
          {index > 0 ? <View style={[styles.divider, { backgroundColor: c.separator }]} /> : null}
          <InboxRow item={item} now={now} onPress={() => navigation.navigate('InboxItem', { itemId: item.id })} />
        </Fragment>
      ))}
    </View>
  );
}

export function InboxPane() {
  const { c } = useTheme();
  const navigation = useRootNavigation();
  const bottom = useDockInset();
  const { unreadCount, reloadUnread } = useAppData();
  const [status, setStatus] = useState<InboxStatus>('all');
  const [items, setItems] = useState<InboxItem[] | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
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

  const [seenUnread, setSeenUnread] = useState(unreadCount);
  useEffect(() => {
    if (unreadCount !== seenUnread) {
      setSeenUnread(unreadCount);
      void load();
    }
  }, [unreadCount, seenUnread, load]);

  const readAll = useCallback(async (): Promise<void> => {
    try {
      await markAllRead(api);
      toast.success('Marked all read');
      await Promise.all([load(), reloadUnread()]);
    } catch (cause) {
      toast.error('Could not mark all read', errorText(cause));
    }
  }, [load, reloadUnread]);

  useLayoutEffect(() => {
    navigation.setOptions({
      headerRight:
        unreadCount === 0
          ? undefined
          : () => (
              <HeaderButton icon="checkmark.circle" accessibilityLabel="Mark all read" onPress={() => void readAll()} />
            ),
    });
    return () => navigation.setOptions({ headerRight: undefined });
  }, [navigation, unreadCount, readAll]);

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

  function changeStatus(next: InboxStatus): void {
    setItems(null);
    setCursor(null);
    setStatus(next);
  }

  const { blockers, rest } = splitInbox(items ?? []);

  return (
    <ScrollView
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={{ paddingBottom: bottom }}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={() => {
            setRefreshing(true);
            void Promise.all([load(), reloadUnread().catch(() => undefined)]).finally(() => setRefreshing(false));
          }}
        />
      }
    >
      <View style={styles.controls}>
        <SegmentedControl
          options={[
            { value: 'all', label: 'All' },
            { value: 'unread', label: unreadCount > 0 ? `Unread · ${unreadCount}` : 'Unread' },
          ]}
          selected={status}
          onSelect={changeStatus}
        />
      </View>
      {error !== null ? (
        <View style={styles.notice}>
          <Notice message={error} />
        </View>
      ) : null}
      {items === null && error === null ? <ActivityIndicator style={styles.loading} color={c.foregroundMuted} /> : null}
      {items !== null && items.length === 0 ? (
        status === 'unread' ? (
          <EmptyState
            icon="checkmark.circle"
            title="You’re caught up"
            detail="New job results, watch hits and anything Hector needs from you show up here first."
            action={<Button label="Show all" onPress={() => changeStatus('all')} />}
          />
        ) : (
          <EmptyState
            icon="tray"
            title="Nothing here yet"
            detail="Scheduled jobs, watches and the heartbeat post here. Requests Hector waits on are pinned to the top."
            action={
              <Button label="Set up a job" icon="calendar.badge.plus" onPress={() => navigation.navigate('Jobs')} />
            }
          />
        )
      ) : null}
      <InboxGroup label="Needs you" items={blockers} now={now} />
      <InboxGroup label={status === 'unread' ? 'Unread' : 'Latest'} items={rest} now={now} />
      {cursor !== null ? (
        <View style={styles.more}>
          <Button label="Load more" loading={loadingMore} onPress={() => void loadMore()} />
        </View>
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  controls: { paddingHorizontal: 20, paddingTop: 8, paddingBottom: 4 },
  notice: { paddingHorizontal: 20, paddingTop: 12 },
  loading: { marginTop: 48 },
  group: { paddingTop: 12 },
  groupLabel: { paddingHorizontal: 20, paddingTop: 8, paddingBottom: 6 },
  row: { flexDirection: 'row', alignItems: 'flex-start', paddingLeft: 8, paddingRight: 20, paddingVertical: 10 },
  mark: { width: 12, height: 22, alignItems: 'center', justifyContent: 'center' },
  dot: { width: 7, height: 7, borderRadius: 4 },
  icon: { marginTop: 3, marginRight: 10 },
  text: { flex: 1, minWidth: 0, gap: 3 },
  titleLine: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  title: { flex: 1, minWidth: 0 },
  metaLine: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 17 },
  sep: { width: 3, height: 3, borderRadius: 2 },
  divider: { height: StyleSheet.hairlineWidth, marginLeft: 47 },
  more: { alignItems: 'center', paddingTop: 16 },
});
