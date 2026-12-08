import { groupThreads, modelLabel, threadTime } from '@hector/client/format';
import type { Thread } from '@hector/protocol';
import { Fragment, useMemo } from 'react';
import { ActivityIndicator, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { AppSymbol } from '../../components/ui/AppSymbol';
import { AppText } from '../../components/ui/AppText';
import { Button } from '../../components/ui/Button';
import { EmptyState } from '../../components/ui/EmptyState';
import { RowPressable } from '../../components/ui/RowPressable';
import { useTheme } from '../../lib/theme';
import { useRootNavigation } from '../../navigation';
import { useAppData } from '../../state/app-data';
import { useThreadOverrides } from '../../state/thread-settings';
import { confirmDelete, promptRename, showThreadActions } from '../threads/thread-actions';
import { useDockInset } from './TabDock';
import { ThreadSwipeable } from './ThreadSwipeable';

export function matchesQuery(thread: Thread, query: string): boolean {
  const needle = query.trim().toLowerCase();
  return needle.length === 0 || thread.title.toLowerCase().includes(needle);
}

interface ThreadRowProps {
  thread: Thread;
  now: Date;
  needsApproval: boolean;
  modelName: string | null;
  onPress: () => void;
  onLongPress: () => void;
}

function ThreadRow({ thread, now, needsApproval, modelName, onPress, onLongPress }: ThreadRowProps) {
  const { c } = useTheme();
  const time = threadTime(thread.updatedAt, now);
  return (
    <RowPressable
      onPress={onPress}
      onLongPress={onLongPress}
      delayLongPress={350}
      accessibilityRole="button"
      accessibilityLabel={[thread.title, needsApproval ? 'needs approval' : null, time].filter(Boolean).join(', ')}
      accessibilityHint="Swipe left or long press for rename and delete"
    >
      <View style={styles.row}>
        <View style={styles.titleLine}>
          <AppText weight="medium" numberOfLines={1} style={styles.title}>
            {thread.title}
          </AppText>
          <AppText textRole="label" tone="foregroundTertiary">
            {time}
          </AppText>
        </View>
        <View style={styles.metaLine}>
          {needsApproval ? (
            <View style={styles.status}>
              <AppSymbol name="exclamationmark.shield" size={13} color={c.warningForeground} />
              <AppText textRole="label" weight="medium" tone="warningForeground">
                Approval
              </AppText>
            </View>
          ) : null}
          {needsApproval && modelName !== null ? (
            <View style={[styles.dot, { backgroundColor: c.dotSeparator }]} />
          ) : null}
          {modelName !== null ? (
            <AppText textRole="label" tone="foregroundMuted" numberOfLines={1} style={styles.shrink}>
              {modelName}
            </AppText>
          ) : null}
          {!needsApproval && modelName === null ? (
            <AppText textRole="label" tone="foregroundMuted">
              Default chain
            </AppText>
          ) : null}
        </View>
      </View>
    </RowPressable>
  );
}

export interface ChatsPaneProps {
  query: string;
}

export function ChatsPane({ query }: ChatsPaneProps) {
  const { c } = useTheme();
  const navigation = useRootNavigation();
  const bottom = useDockInset();
  const { threads, threadsLoaded, models, pendingApprovals, reloadThreads } = useAppData();
  const overrides = useThreadOverrides();
  const now = new Date();
  const merged = useMemo(() => threads.map((thread) => overrides[thread.id] ?? thread), [threads, overrides]);
  const visible = merged.filter((thread) => matchesQuery(thread, query));
  const groups = groupThreads(visible, now);
  const waiting = new Set(pendingApprovals.map((approval) => approval.threadId));
  const searching = query.trim().length > 0;
  const callbacks = { onChanged: () => void reloadThreads().catch(() => undefined) };

  return (
    <ScrollView
      contentInsetAdjustmentBehavior="automatic"
      keyboardDismissMode="on-drag"
      contentContainerStyle={{ paddingBottom: bottom }}
      refreshControl={
        <RefreshControl refreshing={false} onRefresh={() => void reloadThreads().catch(() => undefined)} />
      }
    >
      {!threadsLoaded ? <ActivityIndicator style={styles.loading} color={c.foregroundMuted} /> : null}
      {threadsLoaded && merged.length === 0 ? (
        <EmptyState
          icon="bubble.left.and.text.bubble.right"
          title="No chats yet"
          detail="Ask Hector anything: plans, recipes, the household calendar, or work on one of your runners."
          action={
            <Button
              label="New chat"
              tone="primary"
              icon="square.and.pencil"
              onPress={() => navigation.navigate('Thread', {})}
            />
          }
        />
      ) : null}
      {threadsLoaded && searching && visible.length === 0 ? (
        <EmptyState icon="magnifyingglass" title="No matches" detail={`No chat titles contain “${query.trim()}”.`} />
      ) : null}
      {groups.map((group) => (
        <View key={group.key} style={styles.group}>
          <AppText
            textRole="footnote"
            weight="medium"
            tone="foregroundMuted"
            style={styles.groupLabel}
            accessibilityRole="header"
          >
            {group.label}
          </AppText>
          {group.threads.map((thread, index) => (
            <Fragment key={thread.id}>
              {index > 0 ? <View style={[styles.divider, { backgroundColor: c.separator }]} /> : null}
              <ThreadSwipeable
                actions={[
                  {
                    label: 'Rename',
                    accessibilityLabel: `Rename ${thread.title}`,
                    icon: 'pencil',
                    tone: 'secondary',
                    onPress: () => promptRename(thread, callbacks),
                  },
                  {
                    label: 'Delete',
                    accessibilityLabel: `Delete ${thread.title}`,
                    icon: 'trash',
                    tone: 'danger',
                    onPress: () => confirmDelete(thread, callbacks),
                  },
                ]}
              >
                <ThreadRow
                  thread={thread}
                  now={now}
                  needsApproval={waiting.has(thread.id)}
                  modelName={thread.model === null ? null : modelLabel(thread.model, models).model}
                  onPress={() => navigation.navigate('Thread', { threadId: thread.id })}
                  onLongPress={() => showThreadActions(thread, callbacks)}
                />
              </ThreadSwipeable>
            </Fragment>
          ))}
        </View>
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  loading: { marginTop: 48 },
  group: { paddingTop: 12 },
  groupLabel: { paddingHorizontal: 20, paddingTop: 8, paddingBottom: 6 },
  row: { paddingHorizontal: 20, paddingVertical: 10, gap: 3 },
  titleLine: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  title: { flex: 1, minWidth: 0 },
  metaLine: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 17 },
  status: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  dot: { width: 3, height: 3, borderRadius: 2 },
  shrink: { flexShrink: 1 },
  divider: { height: StyleSheet.hairlineWidth, marginLeft: 20 },
});
