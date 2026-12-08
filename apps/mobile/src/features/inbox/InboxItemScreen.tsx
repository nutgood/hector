import { dateTime, errorText } from '@hector/client/format';
import { openInboxItem, patchInboxItem } from '@hector/client/inbox-api';
import {
  acceptsFeedback,
  attachmentMeta,
  bodyWithoutAttachmentList,
  emptyBody,
  feedbackNote,
  feedbackToast,
  kindLabel,
} from '@hector/client/inbox-format';
import type { Approval, AttachmentInfo, InboxFeedback, InboxItem } from '@hector/protocol';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import * as Haptics from 'expo-haptics';
import { useEffect, useLayoutEffect, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';
import { api } from '../../app-context';
import { AppSymbol, type AppSymbolName } from '../../components/ui/AppSymbol';
import { AppText } from '../../components/ui/AppText';
import { Button } from '../../components/ui/Button';
import { Pill } from '../../components/ui/Card';
import { ListRow } from '../../components/ui/ListRow';
import { ListSection } from '../../components/ui/ListSection';
import { Notice } from '../../components/ui/Notice';
import { ScreenScroll } from '../../components/ui/ScreenScroll';
import { toast } from '../../components/ui/Toast';
import { useTheme } from '../../lib/theme';
import type { RootParamList } from '../../navigation';
import { useAppData } from '../../state/app-data';
import { Markdown } from '../threads/Markdown';
import { shareAttachment } from '../threads/share-attachment';
import { BlockingRequest } from './BlockingRequest';
import { inboxKindIcon, kindTitle } from './inbox-presentation';

type Busy = 'archive' | InboxFeedback | null;

function attachmentIcon(mediaType: string): AppSymbolName {
  if (mediaType.startsWith('image/')) return 'photo';
  return mediaType.startsWith('text/') ? 'doc.text' : 'doc';
}

function Attachments({ attachments }: { attachments: AttachmentInfo[] }) {
  const { c } = useTheme();
  const [sharingId, setSharingId] = useState<string | null>(null);
  function share(attachment: AttachmentInfo): void {
    setSharingId(attachment.id);
    shareAttachment(attachment)
      .catch((cause: unknown) => toast.error(`Could not open ${attachment.name}`, errorText(cause)))
      .finally(() => setSharingId(null));
  }
  return (
    <ListSection title="Attachments">
      {attachments.map((attachment) => (
        <ListRow
          key={attachment.id}
          icon={attachmentIcon(attachment.mediaType)}
          label={attachment.name}
          description={attachmentMeta(attachment)}
          chevron={false}
          accessibilityLabel={`Share ${attachment.name}`}
          onPress={sharingId === attachment.id ? undefined : () => share(attachment)}
          accessory={
            sharingId === attachment.id ? (
              <ActivityIndicator color={c.foregroundMuted} />
            ) : (
              <AppSymbol name="square.and.arrow.up" size={17} color={c.iconMuted} />
            )
          }
        />
      ))}
    </ListSection>
  );
}

function FeedbackButton({
  icon,
  label,
  active,
  disabled,
  busy,
  onPress,
}: {
  icon: AppSymbolName;
  label: string;
  active: boolean;
  disabled: boolean;
  busy: boolean;
  onPress: () => void;
}) {
  const { c } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected: active, disabled }}
      disabled={disabled}
      onPress={() => {
        void Haptics.selectionAsync();
        onPress();
      }}
      style={({ pressed }) => [
        styles.feedback,
        {
          backgroundColor: active ? c.primaryWash : c.groupedCard,
          borderColor: active ? c.primary : 'transparent',
          opacity: pressed ? 0.7 : disabled && !busy ? 0.6 : 1,
        },
      ]}
    >
      {busy ? (
        <ActivityIndicator size="small" color={c.foregroundMuted} />
      ) : (
        <AppSymbol name={icon} size={16} color={active ? c.primaryText : c.foreground} weight="medium" />
      )}
      <AppText textRole="footnote" weight="medium" tone={active ? 'primaryText' : 'foreground'}>
        {label}
      </AppText>
    </Pressable>
  );
}

function Header({ item }: { item: InboxItem }) {
  const { c } = useTheme();
  const kind = kindTitle(kindLabel(item));
  return (
    <View style={styles.header}>
      <View style={styles.metaLine}>
        <AppSymbol name={inboxKindIcon(item)} size={14} color={c.foregroundMuted} />
        <AppText textRole="label" tone="foregroundMuted">
          {`${kind} · ${dateTime(item.createdAt)}`}
        </AppText>
      </View>
      <AppText textRole="title" weight="bold" accessibilityRole="header">
        {item.title}
      </AppText>
      {(item.priority === 'blocker' && item.archivedAt === null) ||
      item.priority === 'timely' ||
      item.archivedAt !== null ? (
        <View style={styles.pills}>
          {item.priority === 'blocker' && item.archivedAt === null ? (
            <Pill label="Needs you" tone="warningForeground" />
          ) : null}
          {item.priority === 'timely' ? <Pill label="Timely" /> : null}
          {item.archivedAt !== null ? <Pill label="Archived" /> : null}
        </View>
      ) : null}
    </View>
  );
}

type Props = NativeStackScreenProps<RootParamList, 'InboxItem'>;

export function InboxItemScreen({ navigation, route }: Props) {
  const { itemId } = route.params;
  const { pendingApprovals, reloadUnread } = useAppData();
  const [item, setItem] = useState<InboxItem | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<Busy>(null);
  const [blocking, setBlocking] = useState<Approval | null>(null);

  useEffect(() => {
    let live = true;
    setItem(null);
    setError(null);
    openInboxItem(api, itemId).then(
      (opened) => {
        if (live) {
          setItem(opened);
          reloadUnread().catch(() => undefined);
        }
      },
      (cause: unknown) => {
        if (live) setError(errorText(cause));
      },
    );
    return () => {
      live = false;
    };
  }, [itemId, reloadUnread]);

  useEffect(() => {
    const found = pendingApprovals.find((approval) => approval.id === item?.approvalId);
    if (found !== undefined) {
      setBlocking((current) => (current?.id === found.id ? current : found));
    }
  }, [pendingApprovals, item?.approvalId]);

  useLayoutEffect(() => {
    navigation.setOptions({ title: item === null ? 'Inbox' : kindTitle(kindLabel(item)) });
  }, [navigation, item]);

  async function setFeedback(next: InboxFeedback): Promise<void> {
    if (item === null) return;
    const feedback = item.feedback === next ? null : next;
    setBusy(next);
    try {
      setItem(await patchInboxItem(api, item.id, { feedback }));
      toast.success(feedbackToast(feedback));
    } catch (cause) {
      toast.error('Could not save feedback', errorText(cause));
    } finally {
      setBusy(null);
    }
  }

  async function archive(): Promise<void> {
    if (item === null) return;
    setBusy('archive');
    try {
      await patchInboxItem(api, item.id, { archived: true });
      toast.success('Archived', item.title);
      navigation.goBack();
    } catch (cause) {
      toast.error('Could not archive', errorText(cause));
      setBusy(null);
    }
  }

  if (item === null) {
    return (
      <ScreenScroll>
        {error === null ? <ActivityIndicator style={styles.loading} /> : <Notice message={error} />}
      </ScreenScroll>
    );
  }

  const threadId = item.threadId;
  const pendingBlocker = item.kind === 'approval' && item.archivedAt === null;
  const body = bodyWithoutAttachmentList(item.body, item.attachments).trim();

  return (
    <ScreenScroll>
      <Header item={item} />
      <View style={styles.actions}>
        {threadId !== null ? (
          <Button
            label="Open thread"
            size="compact"
            icon="bubble.left.and.text.bubble.right"
            tone={pendingBlocker && blocking === null ? 'primary' : 'secondary'}
            onPress={() => navigation.navigate('Thread', { threadId })}
          />
        ) : null}
        <Button
          label={item.archivedAt === null ? 'Archive' : 'Archived'}
          size="compact"
          icon="archivebox"
          disabled={item.archivedAt !== null || busy !== null}
          loading={busy === 'archive'}
          onPress={() => void archive()}
        />
      </View>
      {blocking !== null ? (
        <BlockingRequest
          approval={blocking}
          onSettled={() =>
            setItem((current) =>
              current === null ? current : { ...current, archivedAt: current.archivedAt ?? new Date().toISOString() },
            )
          }
        />
      ) : null}
      {body.length > 0 ? (
        <Markdown value={body} />
      ) : blocking === null ? (
        <AppText tone="foregroundMuted">{emptyBody(item, kindLabel(item))}</AppText>
      ) : null}
      {item.attachments.length > 0 ? <Attachments attachments={item.attachments} /> : null}
      {acceptsFeedback(item) ? (
        <View style={styles.feedbackSection}>
          <AppText textRole="headline" weight="bold">
            Was this useful?
          </AppText>
          <AppText textRole="footnote" tone="foregroundMuted">
            {feedbackNote(item)}
          </AppText>
          <View style={styles.feedbackRow}>
            <FeedbackButton
              icon="hand.thumbsup"
              label="More like this"
              active={item.feedback === 'up'}
              disabled={busy !== null}
              busy={busy === 'up'}
              onPress={() => void setFeedback('up')}
            />
            <FeedbackButton
              icon="hand.thumbsdown"
              label="Less like this"
              active={item.feedback === 'down'}
              disabled={busy !== null}
              busy={busy === 'down'}
              onPress={() => void setFeedback('down')}
            />
          </View>
        </View>
      ) : null}
    </ScreenScroll>
  );
}

const styles = StyleSheet.create({
  loading: { marginTop: 48 },
  header: { gap: 8 },
  metaLine: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  pills: { flexDirection: 'row', gap: 6, flexWrap: 'wrap' },
  actions: { flexDirection: 'row', gap: 10, flexWrap: 'wrap', marginTop: -6 },
  feedbackSection: { gap: 6 },
  feedbackRow: { flexDirection: 'row', gap: 10, flexWrap: 'wrap', marginTop: 6 },
  feedback: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 16,
    height: 38,
  },
});
