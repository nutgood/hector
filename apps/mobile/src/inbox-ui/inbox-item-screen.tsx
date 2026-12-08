import type {
  Approval,
  ApprovalKind,
  ApprovalStatus,
  AttachmentInfo,
  InboxFeedback,
  InboxItem,
} from '@hector/protocol';
import { useRouter } from 'expo-router';
import { Download, File, FileImage, FileText, type LucideIcon, ThumbsDown, ThumbsUp } from 'lucide-react-native';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { api } from '../app-context';
import { decideApproval } from '../approvals-api';
import { useAppData } from '../chat-ui/app-data';
import { errorText } from '../chat-ui/format';
import { InstallCard } from '../chat-ui/install-card';
import { Markdown } from '../chat-ui/markdown';
import { useOpenAttachment } from '../chat-ui/open-attachment';
import { SecureCard } from '../chat-ui/secure-card';
import { openInboxItem, patchInboxItem } from '../inbox-api';
import { installRequestOf } from '../integrations-api';
import { secretRequestOf } from '../secrets-api';
import { SettingsPage } from '../settings-ui/settings-page';
import { Button, Ellipsis, Index, IndexRow, Pressable, Rule, Section, Text, useTheme, useToast } from '../ui';
import { attachmentMeta, bodyWithoutAttachmentList, emptyBody, inboxHref, itemMeta, kindLabel } from './inbox-format';

const SQUARE = 36;

function FeedbackToggle({
  icon: Icon,
  label,
  active,
  disabled,
  onPress,
}: {
  icon: LucideIcon;
  label: string;
  active: boolean;
  disabled: boolean;
  onPress: () => void;
}) {
  const { c, space, border } = useTheme();
  return (
    <Pressable
      onPress={disabled ? undefined : onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected: active, disabled }}
      hoverStyle={{ backgroundColor: c.wash }}
      style={[styles.row, { gap: space.md, paddingRight: space.md }]}
    >
      <View
        style={[
          styles.square,
          {
            borderWidth: border.hairline,
            borderColor: active ? c.accent : c.line,
            backgroundColor: active ? c.accentWash : 'transparent',
          },
        ]}
      >
        <Icon size={16} color={active ? c.accent : c.ink2} strokeWidth={1.5} />
      </View>
      <Text variant="mono" tone={active ? 'accent' : 'ink2'}>
        {label}
      </Text>
    </Pressable>
  );
}

function Breadcrumb({ kind, onInbox }: { kind: string; onInbox: () => void }) {
  const { c, space } = useTheme();
  return (
    <View style={[styles.row, { gap: space.sm }]}>
      <Pressable onPress={onInbox} accessibilityRole="link" hoverStyle={{ backgroundColor: c.wash }}>
        <Text variant="meta" tone="ink2">
          inbox
        </Text>
      </Pressable>
      <Text variant="meta" tone="ink3">
        /
      </Text>
      <Text variant="meta" tone="ink3">
        {kind}
      </Text>
    </View>
  );
}

function attachmentIcon(mediaType: string): LucideIcon {
  if (mediaType.startsWith('image/')) {
    return FileImage;
  }
  return mediaType.startsWith('text/') ? FileText : File;
}

function AttachmentRows({ attachments }: { attachments: AttachmentInfo[] }) {
  const { c, border } = useTheme();
  const { open, openingId, error } = useOpenAttachment();
  return (
    <Section label="Attachments">
      <Index>
        {attachments.map((attachment) => {
          const Icon = attachmentIcon(attachment.mediaType);
          return (
            <IndexRow
              key={attachment.id}
              title={attachment.name}
              description={attachmentMeta(attachment)}
              monoDescription
              accessibilityLabel={`Download ${attachment.name}`}
              onPress={openingId === attachment.id ? undefined : () => open(attachment)}
              leading={
                <View style={[styles.square, { borderWidth: border.hairline, borderColor: c.line }]}>
                  <Icon size={16} color={c.ink2} strokeWidth={1.5} />
                </View>
              }
              trailing={
                openingId === attachment.id ? (
                  <Ellipsis variant="meta" color={c.ink3} />
                ) : (
                  <Download size={16} color={c.ink3} strokeWidth={1.5} />
                )
              }
            />
          );
        })}
      </Index>
      {error !== null ? (
        <Text variant="meta" tone="danger" accessibilityRole="alert">
          {error}
        </Text>
      ) : null}
    </Section>
  );
}

const FEEDBACK_KINDS = new Set<InboxItem['kind']>(['job', 'watch', 'heartbeat', 'system', 'pursuit']);
const CARD_KINDS = new Set<ApprovalKind>(['secret', 'install']);

function BlockingRequest({ approval, onSettled }: { approval: Approval; onSettled: () => void }) {
  const { reloadApprovals } = useAppData();
  const [status, setStatus] = useState<ApprovalStatus>(approval.status);
  const [decidedAt, setDecidedAt] = useState<string | null>(approval.decidedAt);
  const [cancelling, setCancelling] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const request = secretRequestOf(approval);
  const install = installRequestOf(approval);

  function settle(next: ApprovalStatus, at: string | null): void {
    setStatus(next);
    setDecidedAt(at ?? new Date().toISOString());
    reloadApprovals().catch(() => undefined);
    onSettled();
  }

  async function cancel(): Promise<void> {
    setCancelling(true);
    setError(null);
    try {
      const decided = await decideApproval(api, approval.id, 'deny');
      settle(decided.status, decided.decidedAt);
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setCancelling(false);
    }
  }

  const card =
    install !== null ? (
      <InstallCard
        request={install}
        status={status}
        decidedAt={decidedAt}
        cancelling={cancelling}
        onCancel={() => void cancel()}
        onSettled={(next) => settle(next, null)}
      />
    ) : request !== null ? (
      <SecureCard
        approvalId={approval.id}
        request={request}
        status={status}
        decidedAt={decidedAt}
        cancelling={cancelling}
        onCancel={() => void cancel()}
        onSettled={(next) => settle(next, null)}
      />
    ) : null;
  if (card === null) {
    return null;
  }
  return (
    <>
      {card}
      {error !== null ? (
        <Text variant="meta" tone="danger">
          {error}
        </Text>
      ) : null}
    </>
  );
}

export function InboxItemScreen({ id }: { id: string }) {
  const { space } = useTheme();
  const router = useRouter();
  const toast = useToast();
  const { pendingApprovals, reloadUnread } = useAppData();
  const [item, setItem] = useState<InboxItem | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<'archive' | InboxFeedback | null>(null);
  const approvalKinds = useMemo(
    () => new Map(pendingApprovals.map((approval) => [approval.id, approval.kind])),
    [pendingApprovals],
  );
  const [blocking, setBlocking] = useState<Approval | null>(null);

  useEffect(() => {
    const found = pendingApprovals.find(
      (approval) => approval.id === item?.approvalId && CARD_KINDS.has(approval.kind),
    );
    if (found !== undefined) {
      setBlocking((current) => (current?.id === found.id ? current : found));
    }
  }, [pendingApprovals, item?.approvalId]);

  useEffect(() => {
    let live = true;
    openInboxItem(api, id).then(
      (opened) => {
        if (live) {
          setItem(opened);
          reloadUnread().catch(() => undefined);
        }
      },
      (cause: unknown) => {
        if (live) {
          setError(errorText(cause));
        }
      },
    );
    return () => {
      live = false;
    };
  }, [id, reloadUnread]);

  const toInbox = useCallback(() => router.navigate('/inbox'), [router]);
  const back = () => (router.canGoBack() ? router.back() : router.replace('/inbox'));
  const openAppLink = useCallback((path: string) => router.push(inboxHref(path) ?? path), [router]);

  async function setFeedback(next: InboxFeedback): Promise<void> {
    if (item === null) {
      return;
    }
    const feedback = item.feedback === next ? null : next;
    setBusy(next);
    setError(null);
    try {
      setItem(await patchInboxItem(api, item.id, { feedback }));
      toast(feedback === null ? 'feedback cleared' : `noted · ${feedback === 'up' ? 'more' : 'less'} like this`);
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setBusy(null);
    }
  }

  async function archive(): Promise<void> {
    if (item === null) {
      return;
    }
    setBusy('archive');
    setError(null);
    try {
      await patchInboxItem(api, item.id, { archived: true });
      toast(`archived · ${item.title}`);
      back();
    } catch (cause) {
      setError(errorText(cause));
      setBusy(null);
    }
  }

  const kind = item === null ? 'item' : kindLabel(item, approvalKinds);
  const threadId = item?.threadId ?? null;
  const blocker = item?.priority === 'blocker';

  const actions =
    item === null ? undefined : (
      <View style={{ gap: space.lg }}>
        <Text variant="meta" tone="ink3">
          {itemMeta(item, kind)}
        </Text>
        <View style={[styles.wrap, { gap: space.md }]}>
          {threadId !== null ? (
            <Button
              label="Open thread"
              arrow
              variant={blocker && blocking === null ? 'primary' : 'secondary'}
              onPress={() => router.push(`/threads/${threadId}`)}
            />
          ) : null}
          <Button
            label={item.archivedAt === null ? 'Archive' : 'Archived'}
            variant={threadId === null ? 'secondary' : 'ghost'}
            disabled={item.archivedAt !== null}
            loading={busy === 'archive'}
            onPress={() => void archive()}
          />
        </View>
      </View>
    );

  return (
    <SettingsPage
      title={item?.title ?? (error === null ? ' ' : 'Not found')}
      eyebrow={<Breadcrumb kind={kind} onInbox={toInbox} />}
      backLabel="inbox"
      onBack={back}
      action={actions}
    >
      <View style={{ gap: space.lg, marginTop: -space.lg }}>
        {error !== null ? (
          <Text variant="meta" tone="danger" accessibilityRole="alert">
            {error}
          </Text>
        ) : null}
        {item === null ? (
          error === null ? (
            <Ellipsis variant="meta" />
          ) : null
        ) : (
          <>
            <Rule />
            {blocking !== null ? (
              <BlockingRequest
                approval={blocking}
                onSettled={() =>
                  setItem((current) =>
                    current === null
                      ? current
                      : { ...current, archivedAt: current.archivedAt ?? new Date().toISOString() },
                  )
                }
              />
            ) : item.body.trim().length === 0 ? (
              <Text variant="body" tone="ink2">
                {emptyBody(item, kind)}
              </Text>
            ) : (
              <Markdown value={bodyWithoutAttachmentList(item.body, item.attachments)} onAppLink={openAppLink} />
            )}
          </>
        )}
      </View>
      {item !== null && item.attachments.length > 0 ? <AttachmentRows attachments={item.attachments} /> : null}
      {item !== null && FEEDBACK_KINDS.has(item.kind) ? (
        <Section label="Feedback">
          <View style={[styles.wrap, { gap: space.xl }]}>
            <FeedbackToggle
              icon={ThumbsUp}
              label="more like this"
              active={item.feedback === 'up'}
              disabled={busy !== null}
              onPress={() => void setFeedback('up')}
            />
            <FeedbackToggle
              icon={ThumbsDown}
              label="less like this"
              active={item.feedback === 'down'}
              disabled={busy !== null}
              onPress={() => void setFeedback('down')}
            />
          </View>
          <Text variant="meta" tone="ink3">
            {item.kind === 'pursuit'
              ? 'Hector notes this in interests.md and leans on it for future Pursuits.'
              : 'Hector notes this in preferences.md and leans on it for future heartbeats.'}
          </Text>
        </Section>
      ) : null}
    </SettingsPage>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center' },
  wrap: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap' },
  square: { width: SQUARE, height: SQUARE, alignItems: 'center', justifyContent: 'center' },
});
