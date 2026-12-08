import { decideApproval, listApprovals } from '@hector/client/approvals-api';
import { BROWSER_CAPABILITY, hostOfUrl, lastBrowserUrl, usedBrowser } from '@hector/client/browser-tools';
import type { PickedFile } from '@hector/client/chat-api';
import {
  cancelTurn,
  createThread,
  decodeBase64,
  deleteThread,
  getThread,
  renameThread,
  sendMessage,
  setThreadModel,
  uploadAttachment,
} from '@hector/client/chat-api';
import { errorText, modelLabel } from '@hector/client/format';
import { installRequestOf } from '@hector/client/integrations-api';
import {
  type ApprovalView,
  applyLiveEvent,
  approvalViews,
  EMPTY_LIVE,
  type LiveTools,
  upsertApproval,
} from '@hector/client/live-tools';
import { setThreadRunner } from '@hector/client/runners-api';
import { secretRequestOf } from '@hector/client/secrets-api';
import { appendStreamEvent } from '@hector/client/tool-parts';
import type { Approval, ApprovalStatus, AttachmentInfo, Message, MessagePart, Thread } from '@hector/protocol';
import * as DocumentPicker from 'expo-document-picker';
import { useRouter } from 'expo-router';
import { MoreHorizontal, Pencil, Trash2 } from 'lucide-react-native';
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  type ScrollViewInstance,
  StyleSheet,
  type TextInputInstance,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { api } from '../app-context';
import {
  Button,
  Ellipsis,
  IconButton,
  Menu,
  Pressable,
  Rule,
  ScreenHeader,
  Sheet,
  Text,
  TextField,
  useIsWide,
  useMenuAnchor,
  useTheme,
} from '../ui';
import { cachedThread, cacheThread, forgetThread, useAppData } from './app-data';
import { ApprovalCard } from './approval-card';
import { type BrowserChat, BrowserChatContext } from './browser-chat';
import { BrowserLiveView } from './browser-live-view';
import { Composer } from './composer';
import { InstallCard } from './install-card';
import { MessageBlock, StreamingBlock } from './message-block';
import { ModelSheet } from './model-sheet';
import { NewChat } from './new-chat';
import { type RunnerBinding, RunnerSheet } from './runner-sheet';
import { SecureCard } from './secure-card';
import { TakeoverCard } from './takeover-card';
import { type Decision, type TranscriptTools, TranscriptToolsContext } from './transcript-tools';

const SETTLE_POLL_MS = 2000;
const SETTLE_POLL_TRIES = 45;
const NO_BINDING: RunnerBinding = { runnerId: null, cwd: null };

type Pending = PickedFile & { id: string; size?: number };
type LiveTarget = { runner: { id: string; name: string }; approvalId: string | null };

async function pickedFileOf(asset: DocumentPicker.DocumentPickerAsset): Promise<PickedFile> {
  const mediaType = asset.mimeType ?? 'application/octet-stream';
  if (asset.file !== undefined) {
    return { name: asset.name, mediaType, data: new Uint8Array(await asset.file.arrayBuffer()) };
  }
  if (asset.base64 !== undefined) {
    return { name: asset.name, mediaType, data: decodeBase64(asset.base64) };
  }
  return { name: asset.name, mediaType, uri: asset.uri };
}

function optimisticUserMessage(content: string, attachments: AttachmentInfo[]): Message {
  return {
    id: 'pending-user',
    role: 'user',
    content,
    parts: [{ type: 'text', text: content }],
    attachments,
    model: null,
    status: 'complete',
    error: null,
    usage: null,
    createdAt: new Date().toISOString(),
  };
}

interface HeaderSelectorProps {
  kind: string;
  label: string;
  onPress: () => void;
  compact: boolean;
  online?: boolean;
}

function HeaderSelector({ kind, label, onPress, compact, online }: HeaderSelectorProps) {
  const { c, space } = useTheme();
  const variant = compact ? 'meta' : 'mono';
  return (
    <Pressable
      onPress={onPress}
      accessibilityLabel={`${kind}: ${label}`}
      hoverStyle={{ backgroundColor: c.wash }}
      style={[
        styles.selector,
        { paddingHorizontal: space.sm + 2, gap: space.xs + 2 },
        compact && { height: 28, maxWidth: '100%' },
      ]}
    >
      {online !== undefined ? <View style={[styles.dot, { backgroundColor: online ? c.success : c.ink3 }]} /> : null}
      <Text variant={variant} numberOfLines={1} style={styles.selectorLabel}>
        {label}
      </Text>
      <Text variant={variant} tone="ink3">
        ▾
      </Text>
    </Pressable>
  );
}

function ModelRow({ children }: { children: ReactNode }) {
  const { space } = useTheme();
  return (
    <View>
      <View
        style={[
          styles.modelRow,
          { paddingHorizontal: space.lg - (space.sm + 2), paddingVertical: space.xs, gap: space.sm },
        ]}
      >
        {children}
      </View>
      <Rule />
    </View>
  );
}

export interface ChatViewProps {
  threadId: string | null;
}

export function ChatView({ threadId: routeId }: ChatViewProps) {
  const { c, space, layout } = useTheme();
  const wide = useIsWide();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { me, models, runners, reloadThreads, reloadApprovals } = useAppData();
  const initial = routeId === null ? undefined : cachedThread(routeId);
  const [threadId, setThreadId] = useState<string | null>(routeId);
  const [thread, setThread] = useState<Thread | null>(initial?.thread ?? null);
  const [messages, setMessages] = useState<Message[]>(initial?.messages ?? []);
  const [loaded, setLoaded] = useState(routeId === null || initial !== undefined);
  const [draftModel, setDraftModel] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [pending, setPending] = useState<Pending[]>([]);
  const [streamParts, setStreamParts] = useState<MessagePart[] | null>(null);
  const [streamModel, setStreamModel] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [streaming, setStreaming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [modelSheet, setModelSheet] = useState(false);
  const [runnerSheet, setRunnerSheet] = useState(false);
  const [draftBinding, setDraftBinding] = useState<RunnerBinding>(NO_BINDING);
  const [live, setLive] = useState<LiveTools>(EMPTY_LIVE);
  const [stored, setStored] = useState<Approval[]>([]);
  const [deciding, setDeciding] = useState<string | null>(null);
  const partsRef = useRef<MessagePart[]>([]);
  const activeThread = useRef<string | null>(routeId);
  const [menuOpen, setMenuOpen] = useState(false);
  const [renameValue, setRenameValue] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [liveTarget, setLiveTarget] = useState<LiveTarget | null>(null);
  const pickSeq = useRef(0);
  const scrollRef = useRef<ScrollViewInstance>(null);
  const inputRef = useRef<TextInputInstance>(null);
  const menuAnchor = useMenuAnchor();

  const loadApprovals = useCallback(async (id: string): Promise<void> => {
    const items = await listApprovals(api);
    if (activeThread.current === id) {
      setStored(items.filter((item) => item.threadId === id));
    }
  }, []);

  const load = useCallback(
    async (id: string): Promise<void> => {
      try {
        const detail = await getThread(api, id);
        cacheThread(detail);
        setThread(detail.thread);
        setMessages(detail.messages);
        await loadApprovals(id).catch(() => undefined);
      } catch (cause) {
        setError(errorText(cause));
      } finally {
        setLoaded(true);
      }
    },
    [loadApprovals],
  );

  useEffect(() => {
    activeThread.current = routeId;
    if (routeId !== null) {
      void load(routeId);
    }
  }, [routeId, load]);

  async function attach(): Promise<void> {
    try {
      const result = await DocumentPicker.getDocumentAsync({ copyToCacheDirectory: true });
      const asset = result.canceled ? undefined : result.assets[0];
      if (asset === undefined) {
        return;
      }
      const picked = await pickedFileOf(asset);
      pickSeq.current += 1;
      const id = `${asset.uri}#${pickSeq.current}`;
      setPending((current) => [...current, { ...picked, id, size: asset.size }]);
    } catch (cause) {
      setError(errorText(cause));
    }
  }

  async function send(): Promise<void> {
    const content = draft.trim();
    if (sending || streaming || (content.length === 0 && pending.length === 0)) {
      return;
    }
    const isNew = threadId === null;
    let id = threadId;
    setSending(true);
    setError(null);
    try {
      if (id === null) {
        let created = await createThread(api, draftModel === null ? {} : { model: draftModel });
        if (draftBinding.runnerId !== null) {
          created = await setThreadRunner(api, created.id, draftBinding);
        }
        id = created.id;
        activeThread.current = created.id;
        setThreadId(created.id);
        setThread(created);
      }
      const uploaded: AttachmentInfo[] = [];
      for (const file of pending) {
        uploaded.push(await uploadAttachment(api, file));
      }
      setPending([]);
      setDraft('');
      setMessages((current) => [...current, optimisticUserMessage(content, uploaded)]);
      partsRef.current = [];
      setStreamParts([]);
      setStreamModel(null);
      setSending(false);
      setStreaming(true);
      const threadKey = id;
      await sendMessage(api, threadKey, { content, attachmentIds: uploaded.map((file) => file.id) }, (event) => {
        const parts = appendStreamEvent(partsRef.current, event);
        partsRef.current = parts;
        setStreamParts(parts);
        setLive((current) => applyLiveEvent(current, parts, event, new Date().toISOString()));
        if (event.type === 'approval-request' || event.type === 'approval-resolved') {
          void reloadApprovals().catch(() => undefined);
        }
        if (event.type === 'start') {
          setStreamModel(event.model);
        } else if (event.type === 'error') {
          setError(event.message);
        }
      });
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setSending(false);
      setStreaming(false);
      if (id !== null) {
        await finishTurn(id, isNew);
      }
      void reloadThreads().catch(() => undefined);
    }
  }

  async function finishTurn(id: string, isNew: boolean): Promise<void> {
    try {
      const detail = await getThread(api, id);
      cacheThread(detail);
      if (isNew) {
        router.replace(`/threads/${id}`);
        return;
      }
      setThread(detail.thread);
      setMessages(detail.messages);
      await loadApprovals(id).catch(() => undefined);
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setStreamParts(null);
    }
  }

  async function settleTurn(id: string): Promise<void> {
    for (let attempt = 0; attempt < SETTLE_POLL_TRIES; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, SETTLE_POLL_MS));
      if (activeThread.current !== id) {
        return;
      }
      const detail = await getThread(api, id);
      cacheThread(detail);
      setMessages(detail.messages);
      if (detail.messages.at(-1)?.status !== 'streaming') {
        await loadApprovals(id).catch(() => undefined);
        return;
      }
    }
  }

  async function decide(id: string, decision: Decision): Promise<void> {
    setDeciding(id);
    setError(null);
    try {
      const approval = await decideApproval(api, id, decision);
      setLive((current) => ({
        ...current,
        approvals: upsertApproval(current.approvals, {
          ...(current.approvals.find((item) => item.id === id) ?? viewOf(approval)),
          status: approval.status,
          decidedAt: approval.decidedAt,
        }),
      }));
      setStored((current) => current.map((item) => (item.id === id ? approval : item)));
      void reloadApprovals().catch(() => undefined);
      if (!streaming && threadId !== null) {
        void settleTurn(threadId).catch(() => undefined);
      }
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setDeciding(null);
    }
  }

  function settleApproval(id: string, status: ApprovalStatus): void {
    const decidedAt = new Date().toISOString();
    setLive((current) => {
      const known = current.approvals.find((item) => item.id === id);
      const stored = approvals.find((item) => item.id === id);
      const base = known ?? stored;
      return base === undefined
        ? current
        : { ...current, approvals: upsertApproval(current.approvals, { ...base, status, decidedAt }) };
    });
    setStored((current) =>
      current.map((item) => (item.id === id && item.status === 'pending' ? { ...item, status, decidedAt } : item)),
    );
    void reloadApprovals().catch(() => undefined);
    if (!streaming && threadId !== null) {
      void settleTurn(threadId).catch(() => undefined);
    }
  }

  async function saveBinding(binding: RunnerBinding): Promise<void> {
    if (threadId === null) {
      setDraftBinding(binding);
    } else {
      setThread(await setThreadRunner(api, threadId, binding));
    }
    setRunnerSheet(false);
  }

  function stop(): void {
    if (threadId !== null) {
      void cancelTurn(api, threadId).catch(() => undefined);
    }
  }

  async function pickModel(model: string | null): Promise<void> {
    setModelSheet(false);
    if (threadId === null) {
      setDraftModel(model);
      return;
    }
    try {
      setThread(await setThreadModel(api, threadId, model));
      setError(null);
    } catch (cause) {
      setError(errorText(cause));
    }
  }

  async function saveRename(): Promise<void> {
    const title = renameValue?.trim() ?? '';
    if (threadId === null || title.length === 0) {
      setRenameValue(null);
      return;
    }
    try {
      setThread(await renameThread(api, threadId, title));
      setRenameValue(null);
      void reloadThreads().catch(() => undefined);
    } catch (cause) {
      setError(errorText(cause));
    }
  }

  async function remove(): Promise<void> {
    if (threadId === null) {
      return;
    }
    try {
      await deleteThread(api, threadId);
      forgetThread(threadId);
      setConfirmDelete(false);
      void reloadThreads().catch(() => undefined);
      router.replace('/threads');
    } catch (cause) {
      setConfirmDelete(false);
      setError(errorText(cause));
    }
  }

  function suggest(text: string): void {
    setDraft(text);
    inputRef.current?.focus();
  }

  const runnerRefs = useMemo(
    () => runners.map((runner) => ({ id: runner.id, name: runner.name, kind: runner.kind })),
    [runners],
  );
  const approvals = useMemo(() => {
    let merged = approvalViews(stored, messages, runnerRefs);
    for (const view of live.approvals) {
      merged = upsertApproval(merged, view);
    }
    return merged;
  }, [stored, messages, runnerRefs, live.approvals]);
  const tools: TranscriptTools = {
    outputs: live.outputs,
    approvals,
    deciding,
    decide: (id, decision) => void decide(id, decision),
    settle: settleApproval,
  };
  const loose = approvals.filter((approval) => approval.callId === null && approval.status === 'pending');
  const binding: RunnerBinding =
    threadId === null ? draftBinding : { runnerId: thread?.runnerId ?? null, cwd: thread?.cwd ?? null };
  const boundRunner = runners.find((runner) => runner.id === binding.runnerId) ?? null;
  const threadParts = useMemo(
    () => [...messages.flatMap((message) => message.parts), ...(streamParts ?? [])],
    [messages, streamParts],
  );
  const browserUrl = lastBrowserUrl(threadParts);
  const canWatch = boundRunner?.capabilities.includes(BROWSER_CAPABILITY) === true && usedBrowser(threadParts);
  const liveApproval =
    liveTarget?.approvalId === null || liveTarget === null
      ? null
      : (approvals.find((approval) => approval.id === liveTarget.approvalId && approval.status === 'pending') ?? null);
  const browserChat: BrowserChat = {
    host: browserUrl === null ? null : hostOfUrl(browserUrl),
    openTakeover: (approval) => {
      const runner = approval.runner ?? boundRunner;
      if (runner !== null) {
        setLiveTarget({ runner: { id: runner.id, name: runner.name }, approvalId: approval.id });
      }
    },
  };

  async function finishTakeover(decision: Decision): Promise<void> {
    if (liveApproval !== null) {
      await decide(liveApproval.id, decision);
    }
    setLiveTarget(null);
  }
  const runnerName = binding.runnerId === null ? 'no runner' : (boundRunner?.name ?? 'unknown runner');
  const runnerOnline = binding.runnerId === null ? undefined : (boundRunner?.online ?? false);
  const selectedModel = threadId === null ? draftModel : (thread?.model ?? null);
  const modelName = selectedModel === null ? 'Default chain' : modelLabel(selectedModel, models).model;
  const empty = loaded && messages.length === 0 && streamParts === null && loose.length === 0;
  const gutter = wide ? space.xl : space.lg;
  const column = { width: '100%' as const, maxWidth: layout.readingWidth + gutter * 2, paddingHorizontal: gutter };

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      style={[styles.flex, { backgroundColor: c.bg, paddingTop: wide ? 0 : insets.top }]}
    >
      <ScreenHeader
        back={!wide}
        onBack={() => (router.canGoBack() ? router.back() : router.replace('/threads'))}
        left={
          <Text variant="bodyStrong" numberOfLines={1} style={[styles.flex, wide && { paddingLeft: space.sm }]}>
            {thread?.title ?? 'New chat'}
          </Text>
        }
        right={
          <View style={[styles.headerRight, { gap: space.xs }]}>
            {canWatch && boundRunner !== null ? (
              <Button
                label="Watch"
                size="sm"
                variant="secondary"
                accessibilityLabel={`Watch the browser on ${boundRunner.name}`}
                onPress={() =>
                  setLiveTarget({ runner: { id: boundRunner.id, name: boundRunner.name }, approvalId: null })
                }
                style={wide ? { marginRight: space.xs } : undefined}
              />
            ) : null}
            {wide ? (
              <>
                <HeaderSelector
                  kind="Runner"
                  label={runnerName}
                  online={runnerOnline}
                  onPress={() => setRunnerSheet(true)}
                  compact={false}
                />
                <HeaderSelector kind="Model" label={modelName} onPress={() => setModelSheet(true)} compact={false} />
              </>
            ) : null}
            {threadId !== null ? (
              <View ref={menuAnchor.ref} collapsable={false}>
                <IconButton
                  icon={MoreHorizontal}
                  accessibilityLabel="Chat actions"
                  onPress={() => menuAnchor.measure(() => setMenuOpen(true))}
                />
              </View>
            ) : null}
          </View>
        }
      />
      {wide ? null : (
        <ModelRow>
          <View style={styles.shrink}>
            <HeaderSelector kind="Model" label={modelName} onPress={() => setModelSheet(true)} compact />
          </View>
          <View style={[styles.divider, { backgroundColor: c.line }]} />
          <View style={styles.shrink}>
            <HeaderSelector
              kind="Runner"
              label={runnerName}
              online={runnerOnline}
              onPress={() => setRunnerSheet(true)}
              compact
            />
          </View>
        </ModelRow>
      )}
      <ScrollView
        ref={scrollRef}
        style={styles.flex}
        contentContainerStyle={[styles.scroll, empty && wide && styles.centered]}
        keyboardShouldPersistTaps="handled"
        onContentSizeChange={() => {
          if (!empty) {
            scrollRef.current?.scrollToEnd({ animated: streaming });
          }
        }}
      >
        <View
          style={[
            column,
            {
              gap: space.xxl,
              paddingTop: empty && !wide ? space.huge : space.xxl,
              paddingBottom: empty ? space.huge : space.xxl,
            },
          ]}
        >
          {!loaded ? <Ellipsis variant="meta" /> : null}
          {empty ? <NewChat name={me?.displayName ?? null} onSuggest={suggest} /> : null}
          <BrowserChatContext.Provider value={browserChat}>
            <TranscriptToolsContext.Provider value={tools}>
              {messages.map((message) => (
                <MessageBlock
                  key={message.id}
                  message={message}
                  models={models}
                  animate={message.id === 'pending-user'}
                />
              ))}
              {streamParts !== null ? <StreamingBlock parts={streamParts} model={streamModel} models={models} /> : null}
              {loose.map((approval) => {
                const secretRequest = secretRequestOf(approval);
                const installRequest = installRequestOf(approval);
                return installRequest !== null ? (
                  <InstallCard
                    key={approval.id}
                    request={installRequest}
                    status={approval.status}
                    decidedAt={approval.decidedAt}
                    cancelling={deciding === approval.id}
                    onCancel={() => void decide(approval.id, 'deny')}
                    onSettled={(status) => settleApproval(approval.id, status)}
                  />
                ) : secretRequest !== null ? (
                  <SecureCard
                    key={approval.id}
                    approvalId={approval.id}
                    request={secretRequest}
                    status={approval.status}
                    decidedAt={approval.decidedAt}
                    cancelling={deciding === approval.id}
                    onCancel={() => void decide(approval.id, 'deny')}
                    onSettled={(status) => settleApproval(approval.id, status)}
                  />
                ) : approval.kind === 'takeover' ? (
                  <TakeoverCard
                    key={approval.id}
                    reason={approval.reason}
                    host={browserChat.host}
                    runnerName={approval.runner?.name ?? boundRunner?.name ?? null}
                    busy={deciding === approval.id}
                    onTakeOver={() => browserChat.openTakeover(approval)}
                    onCancel={() => void decide(approval.id, 'deny')}
                  />
                ) : (
                  <ApprovalCard
                    key={approval.id}
                    approval={approval}
                    busy={deciding === approval.id}
                    onDecide={(decision) => void decide(approval.id, decision)}
                  />
                );
              })}
            </TranscriptToolsContext.Provider>
          </BrowserChatContext.Provider>
        </View>
      </ScrollView>
      {error !== null ? (
        <View style={[column, styles.errorRow, { paddingBottom: space.md }]}>
          <Text variant="meta" tone="danger" accessibilityRole="alert">
            {error}
          </Text>
        </View>
      ) : null}
      <View style={{ paddingBottom: wide ? 0 : insets.bottom, backgroundColor: c.bg }}>
        <Composer
          draft={draft}
          onChangeDraft={setDraft}
          files={pending.map((file) => ({ id: file.id, name: file.name, size: file.size }))}
          onRemoveFile={(id) => setPending((current) => current.filter((file) => file.id !== id))}
          onAttach={() => void attach()}
          onSend={() => void send()}
          onStop={stop}
          streaming={streaming}
          sending={sending}
          inputRef={inputRef}
        />
      </View>

      <BrowserLiveView
        visible={liveTarget !== null}
        runner={liveTarget?.runner ?? null}
        takeover={
          liveApproval === null
            ? null
            : { approvalId: liveApproval.id, reason: liveApproval.reason, host: browserChat.host }
        }
        busy={liveApproval !== null && deciding === liveApproval.id}
        onDone={() => void finishTakeover('approve')}
        onCancel={() => void finishTakeover('deny')}
        onClose={() => setLiveTarget(null)}
      />
      <RunnerSheet
        visible={runnerSheet}
        onDismiss={() => setRunnerSheet(false)}
        runners={runners}
        binding={binding}
        onSave={saveBinding}
      />
      <ModelSheet
        visible={modelSheet}
        onDismiss={() => setModelSheet(false)}
        models={models}
        selected={selectedModel}
        onSelect={(model) => void pickModel(model)}
      />
      <Menu
        visible={menuOpen}
        onDismiss={() => setMenuOpen(false)}
        title={thread?.title ?? 'Chat'}
        anchor={menuAnchor.anchor}
        actions={[
          { label: 'Rename', icon: Pencil, onPress: () => setRenameValue(thread?.title ?? '') },
          { label: 'Delete chat', icon: Trash2, tone: 'danger', onPress: () => setConfirmDelete(true) },
        ]}
      />
      <Sheet
        visible={renameValue !== null}
        onDismiss={() => setRenameValue(null)}
        title="Rename chat"
        footer={
          <>
            <Button label="Cancel" variant="ghost" onPress={() => setRenameValue(null)} />
            <Button label="Save" onPress={() => void saveRename()} />
          </>
        }
      >
        <TextField
          label="Title"
          value={renameValue ?? ''}
          onChangeText={setRenameValue}
          autoFocus
          onSubmitEditing={() => void saveRename()}
        />
      </Sheet>
      <Sheet
        visible={confirmDelete}
        onDismiss={() => setConfirmDelete(false)}
        title="Delete chat"
        footer={
          <>
            <Button label="Cancel" variant="ghost" onPress={() => setConfirmDelete(false)} />
            <Button label="Delete chat" variant="danger" onPress={() => void remove()} />
          </>
        }
      >
        <Text variant="body" tone="ink2">
          {`“${thread?.title ?? 'This chat'}” and its messages will be removed for good.`}
        </Text>
      </Sheet>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, minWidth: 0 },
  scroll: { flexGrow: 1, alignItems: 'center' },
  centered: { justifyContent: 'center' },
  headerRight: { flexDirection: 'row', alignItems: 'center' },
  selector: { flexDirection: 'row', alignItems: 'center', height: 34, maxWidth: 220 },
  selectorLabel: { flexShrink: 1 },
  modelRow: { flexDirection: 'row', alignItems: 'center' },
  shrink: { flexShrink: 1, minWidth: 0 },
  divider: { width: 1, height: 16 },
  dot: { width: 6, height: 6 },
  errorRow: { alignSelf: 'center' },
});

function viewOf(approval: Approval): ApprovalView {
  return {
    id: approval.id,
    kind: approval.kind,
    reason: approval.reason,
    tool: approval.tool,
    input: approval.input,
    payload: approval.payload,
    tier: approval.tier,
    tainted: approval.tainted,
    runner: null,
    status: approval.status,
    decidedAt: approval.decidedAt,
    callId: null,
    threadId: approval.threadId,
  };
}
