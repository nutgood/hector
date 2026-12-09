import { decideApproval, listApprovals } from '@hector/client/approvals-api';
import { BROWSER_CAPABILITY, hostOfUrl, lastBrowserUrl, usedBrowser } from '@hector/client/browser-tools';
import type { PickedFile } from '@hector/client/chat-api';
import {
  cancelTurn,
  createThread,
  decodeBase64,
  getThread,
  sendMessage,
  uploadAttachment,
} from '@hector/client/chat-api';
import { errorText, greeting, modelLabel } from '@hector/client/format';
import { installRequestOf } from '@hector/client/integrations-api';
import {
  type ApprovalView,
  applyLiveEvent,
  approvalViews,
  EMPTY_LIVE,
  type LiveTools,
  upsertApproval,
} from '@hector/client/live-tools';
import { runnerBindingLabel, SANDBOX_PICKER_ID } from '@hector/client/runner-format';
import { setThreadRunner } from '@hector/client/runners-api';
import { secretRequestOf } from '@hector/client/secrets-api';
import { appendStreamEvent } from '@hector/client/tool-parts';
import type { Approval, ApprovalStatus, AttachmentInfo, Message, MessagePart, Thread } from '@hector/protocol';
import { useHeaderHeight } from '@react-navigation/elements';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import * as DocumentPicker from 'expo-document-picker';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Keyboard,
  ScrollView,
  type ScrollViewInstance,
  StyleSheet,
  type TextInputInstance,
  View,
} from 'react-native';
import { KeyboardChatScrollView, KeyboardStickyView, useKeyboardState } from 'react-native-keyboard-controller';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { api } from '../../app-context';
import { AppText } from '../../components/ui/AppText';
import { HeaderButton } from '../../components/ui/HeaderButton';
import { ListRow } from '../../components/ui/ListRow';
import { ListSection } from '../../components/ui/ListSection';
import { Notice } from '../../components/ui/Notice';
import { useTheme } from '../../lib/theme';
import type { RootParamList } from '../../navigation';
import { useAppData } from '../../state/app-data';
import { cachedThread, cacheThread, forgetThread } from '../../state/thread-cache';
import {
  resetDraft,
  threadBinding,
  useDecisions,
  useDraftSettings,
  useThreadOverride,
} from '../../state/thread-settings';
import { ApprovalCard } from './ApprovalCard';
import { Composer } from './Composer';
import { InstallCard } from './InstallCard';
import { MessageRow, StreamingRow } from './MessageRow';
import { SecureCard } from './SecureCard';
import { TakeoverCard } from './TakeoverCard';
import { showThreadActions } from './thread-actions';
import { type Decision, type TranscriptTools, TranscriptToolsContext } from './transcript-tools';

const SETTLE_POLL_MS = 2000;
const SETTLE_POLL_TRIES = 45;

export const SUGGESTIONS = [
  'Plan dinners for the week',
  'Draft a note to the school about Friday',
  'Summarize a document I attach',
  'Make a packing list for a weekend away',
];

type Pending = PickedFile & { id: string; size?: number };
type Props = NativeStackScreenProps<RootParamList, 'Thread'>;

async function pickedFileOf(asset: DocumentPicker.DocumentPickerAsset): Promise<PickedFile> {
  const mediaType = asset.mimeType ?? 'application/octet-stream';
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

// Below this the greeting can't sit above the composer, so only the suggestions remain.
const SHORT_VIEWPORT_HEIGHT = 380;

function NewChat({
  name,
  top,
  bottom,
  onSuggest,
}: {
  name: string | null;
  top: number;
  bottom: number;
  onSuggest: (text: string) => void;
}) {
  const [height, setHeight] = useState(0);
  const short = height > 0 && height < SHORT_VIEWPORT_HEIGHT;
  return (
    <View
      pointerEvents="box-none"
      style={[styles.newChat, { top, bottom }]}
      onLayout={(event) => setHeight(event.nativeEvent.layout.height)}
    >
      <ScrollView
        alwaysBounceVertical={false}
        contentInsetAdjustmentBehavior="never"
        keyboardDismissMode="interactive"
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        contentContainerStyle={[styles.newChatContent, short ? styles.newChatShort : null]}
      >
        {short ? null : <View style={styles.grow} />}
        {short ? null : (
          <View style={styles.hero}>
            <AppText textRole="largeTitle" weight="medium" accessibilityRole="header" style={styles.heroTitle}>
              {greeting(new Date(), name)}
            </AppText>
            <AppText tone="foregroundMuted" style={styles.heroDetail}>
              What can Hector do for you?
            </AppText>
          </View>
        )}
        <ListSection title="Try">
          {SUGGESTIONS.map((text) => (
            <ListRow key={text} label={text} onPress={() => onSuggest(text)} />
          ))}
        </ListSection>
        {short ? null : <View style={styles.growMore} />}
      </ScrollView>
    </View>
  );
}

export function ThreadScreen({ navigation, route }: Props) {
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  const headerHeight = useHeaderHeight();
  const keyboardHeight = useKeyboardState((state) => state.height);
  const [composerHeight, setComposerHeight] = useState(120);
  const routeId = route.params?.threadId ?? null;
  const { me, models, runners, reloadThreads, reloadRunners, reloadApprovals } = useAppData();
  const initial = routeId === null ? undefined : cachedThread(routeId);
  const [threadId, setThreadId] = useState<string | null>(routeId);
  const [thread, setThread] = useState<Thread | null>(initial?.thread ?? null);
  const [messages, setMessages] = useState<Message[]>(initial?.messages ?? []);
  const [loaded, setLoaded] = useState(routeId === null || initial !== undefined);
  const [draft, setDraft] = useState('');
  const [pending, setPending] = useState<Pending[]>([]);
  const [streamParts, setStreamParts] = useState<MessagePart[] | null>(null);
  const [sending, setSending] = useState(false);
  const [streaming, setStreaming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [live, setLive] = useState<LiveTools>(EMPTY_LIVE);
  const [stored, setStored] = useState<Approval[]>([]);
  const [deciding, setDeciding] = useState<string | null>(null);
  const partsRef = useRef<MessagePart[]>([]);
  const activeThread = useRef<string | null>(routeId);
  const pickSeq = useRef(0);
  const createdHere = useRef<string | null>(null);
  const scrollRef = useRef<ScrollViewInstance>(null);
  const inputRef = useRef<TextInputInstance>(null);
  const draftSettings = useDraftSettings();
  const override = useThreadOverride(threadId);
  const decisions = useDecisions();
  const seenDecisions = useRef(new Set<string>());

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
    if (routeId !== null && routeId === createdHere.current) {
      return;
    }
    if (routeId !== null && routeId !== activeThread.current) {
      activeThread.current = routeId;
      setThreadId(routeId);
    }
    if (routeId !== null) {
      void load(routeId);
    }
  }, [routeId, load]);

  useEffect(() => {
    if (override !== null) {
      setThread(override);
    }
  }, [override]);

  const settleTurn = useCallback(
    async (id: string): Promise<void> => {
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
    },
    [loadApprovals],
  );

  const applyDecision = useCallback((approval: Approval): void => {
    setLive((current) => ({
      ...current,
      approvals: upsertApproval(current.approvals, {
        ...(current.approvals.find((item) => item.id === approval.id) ?? viewOf(approval)),
        status: approval.status,
        decidedAt: approval.decidedAt,
      }),
    }));
    setStored((current) => current.map((item) => (item.id === approval.id ? approval : item)));
  }, []);

  useEffect(() => {
    for (const approval of Object.values(decisions)) {
      if (approval.threadId !== threadId || seenDecisions.current.has(approval.id)) {
        continue;
      }
      seenDecisions.current.add(approval.id);
      applyDecision(approval);
      void reloadApprovals().catch(() => undefined);
      if (!streaming && threadId !== null) {
        void settleTurn(threadId).catch(() => undefined);
      }
    }
  }, [decisions, threadId, streaming, applyDecision, reloadApprovals, settleTurn]);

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

  async function finishTurn(id: string): Promise<void> {
    try {
      const detail = await getThread(api, id);
      cacheThread(detail);
      setThread(detail.thread);
      setMessages(detail.messages);
      await loadApprovals(id).catch(() => undefined);
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setStreamParts(null);
    }
  }

  async function send(): Promise<void> {
    const content = draft.trim();
    if (sending || streaming || (content.length === 0 && pending.length === 0)) {
      return;
    }
    let id = threadId;
    setSending(true);
    setError(null);
    try {
      if (id === null) {
        let created = await createThread(api, draftSettings.model === null ? {} : { model: draftSettings.model });
        if (draftSettings.binding.runnerId !== null) {
          created = await setThreadRunner(api, created.id, draftSettings.binding);
          if (draftSettings.binding.runnerId === SANDBOX_PICKER_ID) {
            void reloadRunners().catch(() => undefined);
          }
        }
        id = created.id;
        createdHere.current = created.id;
        activeThread.current = created.id;
        setThreadId(created.id);
        setThread(created);
        resetDraft();
        navigation.setParams({ threadId: created.id });
      }
      const uploaded: AttachmentInfo[] = [];
      for (const file of pending) {
        uploaded.push(await uploadAttachment(api, file));
      }
      setPending([]);
      setDraft('');
      inputRef.current?.clear();
      Keyboard.dismiss();
      setMessages((current) => [...current, optimisticUserMessage(content, uploaded)]);
      partsRef.current = [];
      setStreamParts([]);
      setSending(false);
      setStreaming(true);
      await sendMessage(api, id, { content, attachmentIds: uploaded.map((file) => file.id) }, (event) => {
        const parts = appendStreamEvent(partsRef.current, event);
        partsRef.current = parts;
        setStreamParts(parts);
        setLive((current) => applyLiveEvent(current, parts, event, new Date().toISOString()));
        if (event.type === 'approval-request' || event.type === 'approval-resolved') {
          void reloadApprovals().catch(() => undefined);
        }
        if (event.type === 'error') {
          setError(event.message);
        }
      });
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setSending(false);
      setStreaming(false);
      if (id !== null) {
        await finishTurn(id);
      }
      void reloadThreads().catch(() => undefined);
    }
  }

  async function decide(id: string, decision: Decision): Promise<void> {
    setDeciding(id);
    setError(null);
    try {
      const approval = await decideApproval(api, id, decision);
      seenDecisions.current.add(approval.id);
      applyDecision(approval);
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
      const base = current.approvals.find((item) => item.id === id) ?? approvals.find((item) => item.id === id);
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
  const binding = threadId === null ? draftSettings.binding : threadBinding(thread);
  const boundRunner = runners.find((runner) => runner.id === binding.runnerId) ?? null;
  const threadParts = useMemo(
    () => [...messages.flatMap((message) => message.parts), ...(streamParts ?? [])],
    [messages, streamParts],
  );
  const browserUrl = lastBrowserUrl(threadParts);
  const browserHost = browserUrl === null ? null : hostOfUrl(browserUrl);
  const canWatch = boundRunner?.capabilities.includes(BROWSER_CAPABILITY) === true && usedBrowser(threadParts);

  function openTakeover(approval: ApprovalView): void {
    const runner = approval.runner ?? boundRunner;
    if (runner !== null) {
      navigation.navigate('Takeover', {
        runnerId: runner.id,
        runnerName: runner.name,
        approvalId: approval.id,
        ...(approval.reason === null ? {} : { reason: approval.reason }),
        ...(browserHost === null ? {} : { host: browserHost }),
      });
    }
  }

  const tools: TranscriptTools = {
    outputs: live.outputs,
    approvals,
    deciding,
    browserHost,
    decide: (id, decision) => void decide(id, decision),
    settle: settleApproval,
    openTakeover,
  };
  const loose = approvals.filter((approval) => approval.callId === null && approval.status === 'pending');
  const selectedModel = threadId === null ? draftSettings.model : (thread?.model ?? null);
  const modelName = selectedModel === null ? 'Default chain' : modelLabel(selectedModel, models).model;
  const runnerName = runnerBindingLabel(runners, binding.runnerId);
  const runnerOnline =
    binding.runnerId === null || (binding.runnerId === SANDBOX_PICKER_ID && boundRunner === null)
      ? undefined
      : (boundRunner?.online ?? false);
  const empty = loaded && messages.length === 0 && streamParts === null && loose.length === 0;
  const title = thread?.title ?? 'New chat';
  const keyboardOffset = Math.max(insets.bottom, 12) - 8;

  useLayoutEffect(() => {
    const watchRunner = canWatch ? boundRunner : null;
    navigation.setOptions({
      title,
      headerRight:
        thread === null && watchRunner === null
          ? undefined
          : () => (
              <View style={styles.headerRight}>
                {watchRunner !== null ? (
                  <HeaderButton
                    icon="eye"
                    accessibilityLabel={`Watch the browser on ${watchRunner.name}`}
                    onPress={() =>
                      navigation.navigate('Takeover', { runnerId: watchRunner.id, runnerName: watchRunner.name })
                    }
                  />
                ) : null}
                {thread !== null ? (
                  <HeaderButton
                    icon="ellipsis"
                    accessibilityLabel="Chat actions"
                    onPress={() =>
                      showThreadActions(thread, {
                        onChanged: () => void reloadThreads().catch(() => undefined),
                        onDeleted: () => {
                          forgetThread(thread.id);
                          navigation.goBack();
                        },
                      })
                    }
                  />
                ) : null}
              </View>
            ),
    });
  }, [navigation, title, thread, canWatch, boundRunner, reloadThreads]);

  return (
    <>
      <KeyboardChatScrollView
        ref={scrollRef}
        style={[styles.flex, { backgroundColor: c.screen }]}
        contentInsetAdjustmentBehavior="automatic"
        keyboardDismissMode="interactive"
        keyboardShouldPersistTaps="handled"
        keyboardLiftBehavior="whenAtEnd"
        offset={keyboardOffset}
        contentContainerStyle={[styles.scroll, { paddingBottom: composerHeight + 24 }]}
        onContentSizeChange={() => {
          if (!empty) {
            scrollRef.current?.scrollToEnd({ animated: streaming });
          }
        }}
      >
        {!loaded ? <ActivityIndicator style={styles.loading} color={c.foregroundMuted} /> : null}
        <TranscriptToolsContext.Provider value={tools}>
          {messages.map((message) => (
            <MessageRow key={message.id} message={message} models={models} />
          ))}
          {streamParts !== null ? <StreamingRow parts={streamParts} /> : null}
          {loose.map((approval) => {
            const secretRequest = secretRequestOf(approval);
            const installRequest = installRequestOf(approval);
            if (installRequest !== null) {
              return (
                <InstallCard
                  key={approval.id}
                  request={installRequest}
                  status={approval.status}
                  decidedAt={approval.decidedAt}
                  cancelling={deciding === approval.id}
                  onCancel={() => void decide(approval.id, 'deny')}
                  onSettled={(status) => settleApproval(approval.id, status)}
                />
              );
            }
            if (secretRequest !== null) {
              return (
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
              );
            }
            if (approval.kind === 'takeover') {
              return (
                <TakeoverCard
                  key={approval.id}
                  reason={approval.reason}
                  host={browserHost}
                  runnerName={approval.runner?.name ?? boundRunner?.name ?? null}
                  busy={deciding === approval.id}
                  onTakeOver={() => openTakeover(approval)}
                  onCancel={() => void decide(approval.id, 'deny')}
                />
              );
            }
            return (
              <ApprovalCard
                key={approval.id}
                approval={approval}
                busy={deciding === approval.id}
                onDecide={(decision) => void decide(approval.id, decision)}
              />
            );
          })}
        </TranscriptToolsContext.Provider>
        {error !== null ? <Notice message={error} /> : null}
      </KeyboardChatScrollView>
      {empty ? (
        <NewChat
          name={me?.displayName ?? null}
          top={headerHeight}
          bottom={composerHeight + Math.max(0, keyboardHeight - keyboardOffset)}
          onSuggest={(text) => {
            setDraft(text);
            inputRef.current?.focus();
          }}
        />
      ) : null}
      <KeyboardStickyView
        offset={{ closed: 0, opened: keyboardOffset }}
        style={styles.composerDock}
        onLayout={(event) => setComposerHeight(event.nativeEvent.layout.height)}
      >
        <View style={[styles.composer, { paddingBottom: Math.max(insets.bottom, 12) }]}>
          <Composer
            draft={draft}
            onChangeDraft={setDraft}
            files={pending.map((file) => ({ id: file.id, name: file.name, size: file.size }))}
            onRemoveFile={(id) => setPending((current) => current.filter((file) => file.id !== id))}
            onAttach={() => void attach()}
            onSend={() => void send()}
            onStop={() => {
              if (threadId !== null) {
                void cancelTurn(api, threadId).catch(() => undefined);
              }
            }}
            streaming={streaming}
            sending={sending}
            modelName={modelName}
            onPickModel={() => navigation.navigate('ModelPicker', threadId === null ? {} : { threadId })}
            runnerName={runnerName}
            runnerOnline={runnerOnline}
            onPickRunner={() => navigation.navigate('RunnerPicker', threadId === null ? {} : { threadId })}
            inputRef={inputRef}
          />
        </View>
      </KeyboardStickyView>
    </>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  scroll: { flexGrow: 1, paddingHorizontal: 18, paddingTop: 16, gap: 22 },
  loading: { marginTop: 32 },
  newChat: { position: 'absolute', left: 0, right: 0, overflow: 'hidden' },
  newChatContent: { flexGrow: 1, paddingHorizontal: 18, paddingVertical: 24, gap: 28 },
  newChatShort: { paddingVertical: 12 },
  grow: { flexGrow: 1 },
  growMore: { flexGrow: 2 },
  hero: { alignItems: 'center', gap: 8, paddingHorizontal: 24 },
  heroTitle: { textAlign: 'center', letterSpacing: -0.5 },
  heroDetail: { textAlign: 'center' },
  headerRight: { flexDirection: 'row', alignItems: 'center', gap: 2 },
  composerDock: { position: 'absolute', left: 0, right: 0, bottom: 0 },
  composer: { paddingHorizontal: 10, paddingTop: 6 },
});
