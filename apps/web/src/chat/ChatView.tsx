import { decideApproval, listApprovals } from '@hector/client/approvals-api';
import { BROWSER_CAPABILITY, hostOfUrl, lastBrowserUrl, usedBrowser } from '@hector/client/browser-tools';
import {
  cancelTurn,
  createThread,
  getThread,
  sendMessage,
  setThreadModel,
  uploadAttachment,
} from '@hector/client/chat-api';
import { approvalViewOf, optimisticUserMessage } from '@hector/client/chat-view';
import { errorText, greeting } from '@hector/client/format';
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
import { useNavigate, useRouter } from '@tanstack/react-router';
import { EllipsisIcon, MonitorPlayIcon, PencilIcon, Trash2Icon } from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { api } from '~/api';
import { useAppData } from '~/app-data';
import { Button } from '~/components/ui/button';
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from '~/components/ui/menu';
import { SharedTooltipTrigger } from '~/components/ui/shared-tooltip';
import { SidebarInset } from '~/components/ui/sidebar';
import { Spinner } from '~/components/ui/spinner';
import { WorkspacePageHeader } from '~/components/WorkspacePageHeader';
import { liveViewLink } from '~/live-view';
import { useSession } from '~/session';
import { ApprovalRow, InstallCard, SecureCard, TakeoverCard } from './Cards';
import { Composer, type PendingFile } from './Composer';
import { cachedThread, cacheThread, useChatData } from './chat-data';
import { ModelPicker, type RunnerBinding, RunnerPicker } from './Pickers';
import { useThreadActions } from './ThreadActionDialogs';
import { ErrorNote, MessageRow, StreamingRow } from './Timeline';
import { type Decision, type TranscriptTools, TranscriptToolsContext } from './transcript-context';

const SETTLE_POLL_MS = 2000;
const SETTLE_POLL_TRIES = 45;
const STICK_TO_BOTTOM_PX = 80;
const NO_BINDING: RunnerBinding = { runnerId: null, cwd: null };

type Pending = PendingFile & { file: File };

function ignore(): void {}

let pickSeq = 0;

function useStickToBottom() {
  const scrollRef = useRef<HTMLDivElement>(null);
  const stuck = useRef(true);
  useLayoutEffect(() => {
    const element = scrollRef.current;
    if (element !== null && stuck.current) {
      element.scrollTop = element.scrollHeight;
    }
  });
  const onScroll = () => {
    const element = scrollRef.current;
    if (element !== null) {
      stuck.current = element.scrollHeight - element.scrollTop - element.clientHeight <= STICK_TO_BOTTOM_PX;
    }
  };
  const stick = () => {
    stuck.current = true;
  };
  return { scrollRef, onScroll, stick };
}

function ThreadHeaderMenu({ thread }: { thread: Thread }) {
  const requestRename = useThreadActions((state) => state.requestRename);
  const requestDelete = useThreadActions((state) => state.requestDelete);
  return (
    <Menu>
      <MenuTrigger render={<Button size="icon-sm" variant="ghost-muted" aria-label="Chat actions" />}>
        <EllipsisIcon />
      </MenuTrigger>
      <MenuPopup align="end" className="min-w-48">
        <MenuItem onClick={() => requestRename(thread)}>
          <PencilIcon />
          Rename chat
        </MenuItem>
        <MenuSeparator />
        <MenuItem variant="destructive" onClick={() => requestDelete(thread)}>
          <Trash2Icon />
          Delete
        </MenuItem>
      </MenuPopup>
    </Menu>
  );
}

function DraftHero({ name }: { name: string | null }) {
  return (
    <div className="flex flex-col items-center gap-1.5 pb-5 text-center">
      <h1 className="text-balance font-medium text-2xl text-foreground tracking-tight sm:text-3xl">
        {greeting(new Date(), name)}
      </h1>
      <p className="text-muted-foreground text-sm">What can Hector do for you?</p>
    </div>
  );
}

export function ChatView({ threadId: routeId }: { threadId: string | null }) {
  const navigate = useNavigate();
  const router = useRouter();
  const user = useSession((state) => state.user);
  const models = useChatData((state) => state.models);
  const runners = useChatData((state) => state.runners);
  const storeThread = useChatData((state) => state.threads.find((item) => item.id === routeId) ?? null);
  const initial = routeId === null ? undefined : cachedThread(routeId);
  const [threadId, setThreadId] = useState<string | null>(routeId);
  const [thread, setThread] = useState<Thread | null>(initial?.thread ?? null);
  const [messages, setMessages] = useState<Message[]>(initial?.messages ?? []);
  const [loaded, setLoaded] = useState(routeId === null || initial !== undefined);
  const [draftModel, setDraftModel] = useState<string | null>(null);
  const [draftBinding, setDraftBinding] = useState<RunnerBinding>(NO_BINDING);
  const [draft, setDraft] = useState('');
  const [pending, setPending] = useState<Pending[]>([]);
  const [streamParts, setStreamParts] = useState<MessagePart[] | null>(null);
  const [streamSince, setStreamSince] = useState(0);
  const [sending, setSending] = useState(false);
  const [streaming, setStreaming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [live, setLive] = useState<LiveTools>(EMPTY_LIVE);
  const [stored, setStored] = useState<Approval[]>([]);
  const [deciding, setDeciding] = useState<string | null>(null);
  const partsRef = useRef<MessagePart[]>([]);
  const activeThread = useRef<string | null>(routeId);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const { scrollRef, onScroll, stick } = useStickToBottom();

  const shownThread = thread ?? storeThread;

  const reloadSidebar = useCallback(() => {
    const { reloadThreads, reloadPending } = useChatData.getState();
    reloadThreads().catch(ignore);
    reloadPending().catch(ignore);
    useAppData.getState().reloadApprovals().catch(ignore);
  }, []);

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
        if (activeThread.current !== id) return;
        setThread(detail.thread);
        setMessages(detail.messages);
        await loadApprovals(id).catch(ignore);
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

  useEffect(() => {
    textareaRef.current?.focus();
  }, []);

  async function settleTurn(id: string): Promise<void> {
    for (let attempt = 0; attempt < SETTLE_POLL_TRIES; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, SETTLE_POLL_MS));
      if (activeThread.current !== id) return;
      const detail = await getThread(api, id);
      cacheThread(detail);
      setMessages(detail.messages);
      if (detail.messages.at(-1)?.status !== 'streaming') {
        await loadApprovals(id).catch(ignore);
        reloadSidebar();
        return;
      }
    }
  }

  async function finishTurn(id: string, isNew: boolean): Promise<void> {
    try {
      const detail = await getThread(api, id);
      cacheThread(detail);
      if (isNew) {
        void navigate({ to: '/threads/$id', params: { id }, replace: true });
        return;
      }
      if (activeThread.current !== id) return;
      setThread(detail.thread);
      setMessages(detail.messages);
      await loadApprovals(id).catch(ignore);
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setStreamParts(null);
    }
  }

  async function send(override?: string): Promise<void> {
    const content = (override ?? draft).trim();
    const files = override === undefined ? pending : [];
    if (sending || streaming || (content.length === 0 && files.length === 0)) return;
    const isNew = threadId === null;
    let id = threadId;
    setSending(true);
    setError(null);
    stick();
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
        useChatData.getState().upsertThread(created);
      }
      const uploaded: AttachmentInfo[] = [];
      for (const item of files) {
        uploaded.push(
          await uploadAttachment(api, {
            name: item.name,
            mediaType: item.file.type.length > 0 ? item.file.type : 'application/octet-stream',
            data: new Uint8Array(await item.file.arrayBuffer()),
          }),
        );
      }
      if (override === undefined) {
        setPending([]);
        setDraft('');
      }
      setMessages((current) => [...current, optimisticUserMessage(content, uploaded, new Date().toISOString())]);
      partsRef.current = [];
      setStreamParts([]);
      setStreamSince(Date.now());
      setSending(false);
      setStreaming(true);
      useChatData.getState().setStreamingThread(id);
      await sendMessage(api, id, { content, attachmentIds: uploaded.map((file) => file.id) }, (event) => {
        const parts = appendStreamEvent(partsRef.current, event);
        partsRef.current = parts;
        setStreamParts(parts);
        setLive((current) => applyLiveEvent(current, parts, event, new Date().toISOString()));
        if (event.type === 'approval-request' || event.type === 'approval-resolved') {
          reloadSidebar();
        } else if (event.type === 'error') {
          setError(event.message);
        }
      });
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setSending(false);
      setStreaming(false);
      useChatData.getState().setStreamingThread(null);
      if (id !== null) {
        await finishTurn(id, isNew);
      }
      reloadSidebar();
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
          ...(current.approvals.find((item) => item.id === id) ?? approvalViewOf(approval)),
          status: approval.status,
          decidedAt: approval.decidedAt,
        }),
      }));
      setStored((current) => current.map((item) => (item.id === id ? approval : item)));
      reloadSidebar();
      if (!streaming && threadId !== null) {
        void settleTurn(threadId).catch(ignore);
      }
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setDeciding(null);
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
    reloadSidebar();
    if (!streaming && threadId !== null) {
      void settleTurn(threadId).catch(ignore);
    }
  }

  const binding: RunnerBinding =
    threadId === null ? draftBinding : { runnerId: shownThread?.runnerId ?? null, cwd: shownThread?.cwd ?? null };
  const boundRunner = runners.find((runner) => runner.id === binding.runnerId) ?? null;
  const threadParts = useMemo(
    () => [...messages.flatMap((message) => message.parts), ...(streamParts ?? [])],
    [messages, streamParts],
  );
  const browserUrl = lastBrowserUrl(threadParts);
  const browserHost = browserUrl === null ? null : hostOfUrl(browserUrl);
  const canWatch = boundRunner?.capabilities.includes(BROWSER_CAPABILITY) === true && usedBrowser(threadParts);

  function openLive(runnerId: string, takeover?: ApprovalView): void {
    void router.navigate(
      liveViewLink(
        runnerId,
        takeover === undefined
          ? undefined
          : { approvalId: takeover.id, reason: takeover.reason ?? null, host: browserHost },
      ),
    );
  }

  const tools: TranscriptTools = {
    outputs: live.outputs,
    approvals,
    deciding,
    browserHost,
    decide: (id, decision) => void decide(id, decision),
    settle: settleApproval,
    openTakeover: (approval: ApprovalView) => {
      const runnerId = approval.runner?.id ?? boundRunner?.id ?? null;
      if (runnerId !== null) openLive(runnerId, approval);
    },
    sendText: (text) => void send(text),
  };

  async function saveBinding(next: RunnerBinding): Promise<void> {
    if (threadId === null) {
      setDraftBinding(next);
      return;
    }
    const updated = await setThreadRunner(api, threadId, next);
    setThread(updated);
    useChatData.getState().upsertThread(updated);
  }

  async function pickModel(model: string | null): Promise<void> {
    if (threadId === null) {
      setDraftModel(model);
      return;
    }
    try {
      const updated = await setThreadModel(api, threadId, model);
      setThread(updated);
      useChatData.getState().upsertThread(updated);
    } catch (cause) {
      setError(errorText(cause));
    }
  }

  function addFiles(files: File[]): void {
    setPending((current) => [
      ...current,
      ...files.map((file) => {
        pickSeq += 1;
        return { id: `${file.name}#${pickSeq}`, name: file.name, size: file.size, file };
      }),
    ]);
    textareaRef.current?.focus();
  }

  const loose = approvals.filter((approval) => approval.callId === null && approval.status === 'pending');
  const selectedModel = threadId === null ? draftModel : (shownThread?.model ?? null);
  const empty = loaded && messages.length === 0 && streamParts === null && loose.length === 0;
  const hero = routeId === null && empty;
  const title = shownThread?.title ?? (routeId === null ? 'New chat' : '');

  const composer = (
    <Composer
      draft={draft}
      onDraftChange={setDraft}
      files={pending}
      onRemoveFile={(id) => setPending((current) => current.filter((file) => file.id !== id))}
      onAddFiles={addFiles}
      onSend={() => void send()}
      onStop={() => {
        if (threadId !== null) void cancelTurn(api, threadId).catch(ignore);
      }}
      streaming={streaming}
      sending={sending}
      placeholder={hero ? 'Ask anything...' : 'Reply to Hector...'}
      textareaRef={textareaRef}
      modelControl={
        <ModelPicker models={models} selected={selectedModel} onSelect={(model) => void pickModel(model)} />
      }
      contextStrip={<RunnerPicker runners={runners} binding={binding} onSave={saveBinding} />}
    />
  );

  return (
    <SidebarInset className="h-dvh min-h-0 overflow-hidden overscroll-y-none">
      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-x-hidden bg-background">
        <WorkspacePageHeader>
          <h1 className="min-w-0 flex-1 truncate font-medium text-foreground text-sm">{title}</h1>
          <div className="flex shrink-0 items-center gap-1">
            {canWatch && boundRunner !== null ? (
              <SharedTooltipTrigger
                label={`Watch the browser on ${boundRunner.name}`}
                render={<Button size="sm" variant="outline" onClick={() => openLive(boundRunner.id)} />}
              >
                <MonitorPlayIcon />
                Watch
              </SharedTooltipTrigger>
            ) : null}
            {shownThread !== null && threadId !== null ? <ThreadHeaderMenu thread={shownThread} /> : null}
          </div>
        </WorkspacePageHeader>
        <TranscriptToolsContext.Provider value={tools}>
          {hero ? (
            <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-3 pb-6 before:block before:shrink-0 before:basis-[max(0px,calc(50%-9rem))] sm:px-5">
              <div className="mx-auto w-full max-w-(--chat-content-max-width)">
                <DraftHero name={user?.displayName ?? null} />
                {composer}
                {error !== null ? (
                  <div className="pt-3">
                    <ErrorNote text={error} />
                  </div>
                ) : null}
              </div>
            </div>
          ) : (
            <>
              <div ref={scrollRef} onScroll={onScroll} className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
                <div className="mx-auto flex w-full min-w-0 max-w-(--chat-content-max-width) flex-col gap-6 px-4 pt-6 pb-8 sm:px-6">
                  {!loaded ? (
                    <div className="flex justify-center py-10 text-muted-foreground">
                      <Spinner size="md" />
                    </div>
                  ) : null}
                  {messages.map((message) => (
                    <MessageRow key={message.id} message={message} models={models} />
                  ))}
                  {streamParts !== null ? <StreamingRow parts={streamParts} since={streamSince} /> : null}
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
                          onTakeOver={() => tools.openTakeover(approval)}
                          onCancel={() => void decide(approval.id, 'deny')}
                        />
                      );
                    }
                    return (
                      <ApprovalRow
                        key={approval.id}
                        approval={approval}
                        busy={deciding === approval.id}
                        onDecide={(decision) => void decide(approval.id, decision)}
                      />
                    );
                  })}
                  {error !== null ? <ErrorNote text={error} /> : null}
                </div>
              </div>
              <div className="shrink-0 px-3 pb-3 sm:px-5 sm:pb-4">{composer}</div>
            </>
          )}
        </TranscriptToolsContext.Provider>
      </div>
    </SidebarInset>
  );
}
