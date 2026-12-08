import { downloadAttachment } from '@hector/client/chat-api';
import { type TranscriptBlock, transcriptBlocks } from '@hector/client/chat-view';
import { clockTime, errorText, fileSize, modelLabel } from '@hector/client/format';
import { installRequestOf } from '@hector/client/integrations-api';
import { commandOf, exitCodeOf, isWebTool, shellChunks, webSources } from '@hector/client/live-tools';
import { secretRequestOf } from '@hector/client/secrets-api';
import { awaitingNextStep, type Segment, segmentsOf, toolErrorText } from '@hector/client/tool-parts';
import type { AttachmentInfo, Message, MessagePart, Model } from '@hector/protocol';
import {
  CheckIcon,
  ChevronRightIcon,
  CircleAlertIcon,
  CircleStopIcon,
  CopyIcon,
  FileIcon,
  InfoIcon,
} from 'lucide-react';
import { type ReactNode, useEffect, useState } from 'react';
import { api } from '~/api';
import { Button, InlineButton } from '~/components/ui/button';
import { SharedTooltipTrigger } from '~/components/ui/shared-tooltip';
import { Spinner } from '~/components/ui/spinner';
import { toastManager } from '~/components/ui/toast';
import { useCopyToClipboard } from '~/hooks/useCopyToClipboard';
import { cn } from '~/lib/utils';
import { ActivityShimmerOverlay } from './ActivityShimmer';
import { ApprovalLine, ApprovalRow, InstallCard, SecureCard, TakeoverCard } from './Cards';
import { Markdown } from './Markdown';
import { approvalForCall, type TranscriptTools, useTranscriptTools } from './transcript-context';
import { SourceList, TerminalBlock, ToolGroup, ToolRow } from './WorkRows';

type ToolSegment = Extract<Segment, { kind: 'tool' }>;

function ownBlock(tools: TranscriptTools) {
  return (segment: ToolSegment) => {
    const name = segment.call.name;
    return name === 'shell_run' || isWebTool(name) || approvalForCall(tools, segment.call.id) !== undefined;
  };
}

function CopyButton({ text, label = 'Copy message' }: { text: string; label?: string }) {
  const { copyToClipboard, isCopied } = useCopyToClipboard();
  return (
    <SharedTooltipTrigger
      label={isCopied ? 'Copied' : label}
      render={
        <Button
          type="button"
          size="icon-xs"
          variant="ghost-muted"
          aria-label={isCopied ? 'Copied' : label}
          onClick={() => copyToClipboard(text)}
        />
      }
    >
      {isCopied ? <CheckIcon className="size-3.5" /> : <CopyIcon className="size-3.5" />}
    </SharedTooltipTrigger>
  );
}

function saveBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

function AttachmentCard({ attachment, tone }: { attachment: AttachmentInfo; tone: 'user' | 'assistant' }) {
  const [opening, setOpening] = useState(false);
  async function open(): Promise<void> {
    setOpening(true);
    try {
      const bytes = await downloadAttachment(api, attachment.id);
      saveBlob(new Blob([bytes], { type: attachment.mediaType }), attachment.name);
    } catch (cause) {
      toastManager.add({ type: 'error', title: 'Could not download file', description: errorText(cause) });
    } finally {
      setOpening(false);
    }
  }
  return (
    <button
      type="button"
      onClick={() => void open()}
      aria-label={`Download ${attachment.name}`}
      className={cn(
        'group/file flex w-64 max-w-full cursor-pointer items-center gap-3 rounded-2xl py-2 ps-2 pe-3 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring/70 focus-visible:ring-inset',
        tone === 'user' ? 'bg-message text-message-foreground' : 'border border-border/60 bg-card',
      )}
    >
      <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-background/60">
        {opening ? <Spinner size="sm" /> : <FileIcon className="size-4 text-muted-foreground" />}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate font-medium text-sm group-hover/file:underline">{attachment.name}</span>
        <span className="block text-muted-foreground text-xs tabular-nums">{fileSize(attachment.size)}</span>
      </span>
    </button>
  );
}

function UserMessageRow({ message }: { message: Message }) {
  const time = clockTime(message.createdAt);
  return (
    <div className="group flex flex-col items-end gap-1">
      <h3 className="sr-only">You</h3>
      {message.attachments.length > 0 ? (
        <div className="flex max-w-[80%] flex-col items-end gap-1">
          {message.attachments.map((attachment) => (
            <AttachmentCard key={attachment.id} attachment={attachment} tone="user" />
          ))}
        </div>
      ) : null}
      {message.content.length > 0 ? (
        <div className="relative min-w-0 max-w-[80%] select-text whitespace-pre-wrap rounded-2xl bg-message p-3 text-message-foreground text-sm leading-relaxed wrap-break-word">
          {message.content}
        </div>
      ) : null}
      <div className="flex items-center gap-2 pe-1 text-xs tabular-nums opacity-0 transition-opacity duration-200 focus-within:opacity-100 group-hover:opacity-100 pointer-coarse:opacity-100">
        <span className="text-muted-foreground">{time}</span>
        {message.content.length > 0 ? <CopyButton text={message.content} /> : null}
      </div>
    </div>
  );
}

function StepNote({ text }: { text: string }) {
  const { sendText } = useTranscriptTools();
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 rounded-lg border border-border/60 bg-muted/40 px-3 py-2 text-muted-foreground text-xs">
      <InfoIcon aria-hidden className="size-3.5 shrink-0" />
      <span className="min-w-0 flex-1">{text}</span>
      <InlineButton tone="default" className="font-medium" onClick={() => sendText('continue')}>
        Continue
      </InlineButton>
    </div>
  );
}

function CallBlock({ segment, pending }: { segment: ToolSegment; pending: boolean }) {
  const tools = useTranscriptTools();
  const { call, result } = segment;
  const approval = approvalForCall(tools, call.id);
  const waiting = approval?.status === 'pending';
  const refused = approval?.status === 'denied' || approval?.status === 'expired';
  const command = commandOf(call.input);
  const secretRequest = approval === undefined ? null : secretRequestOf(approval);
  const installRequest = approval === undefined ? null : installRequestOf(approval);

  if (approval !== undefined && secretRequest !== null) {
    return (
      <SecureCard
        approvalId={approval.id}
        request={secretRequest}
        status={approval.status}
        decidedAt={approval.decidedAt}
        cancelling={tools.deciding === approval.id}
        onCancel={() => tools.decide(approval.id, 'deny')}
        onSettled={(status) => tools.settle(approval.id, status)}
      />
    );
  }
  if (approval !== undefined && installRequest !== null) {
    return (
      <InstallCard
        request={installRequest}
        status={approval.status}
        decidedAt={approval.decidedAt}
        cancelling={tools.deciding === approval.id}
        onCancel={() => tools.decide(approval.id, 'deny')}
        onSettled={(status) => tools.settle(approval.id, status)}
      />
    );
  }
  if (approval !== undefined && waiting) {
    return approval.kind === 'takeover' ? (
      <TakeoverCard
        reason={approval.reason}
        host={tools.browserHost}
        runnerName={approval.runner?.name ?? null}
        busy={tools.deciding === approval.id}
        onTakeOver={() => tools.openTakeover(approval)}
        onCancel={() => tools.decide(approval.id, 'deny')}
      />
    ) : (
      <ApprovalRow
        approval={approval}
        busy={tools.deciding === approval.id}
        onDecide={(decision) => tools.decide(approval.id, decision)}
      />
    );
  }

  const line = approval === undefined ? null : <ApprovalLine approval={approval} />;
  if (call.name === 'shell_run' && command !== null && !refused) {
    const live = tools.outputs[call.id];
    const chunks = live !== undefined && live.length > 0 ? live : result === null ? [] : shellChunks(result.output);
    return (
      <div className="flex min-w-0 flex-col">
        <TerminalBlock
          command={command}
          chunks={chunks}
          exitCode={result === null ? null : exitCodeOf(result.output)}
          running={pending && result === null}
          failure={toolErrorText(result)}
          runnerName={approval?.runner?.name ?? null}
        />
        {line}
      </div>
    );
  }
  const sources =
    isWebTool(call.name) && result !== null && !result.isError ? webSources(call.name, result.output) : [];
  return (
    <ToolRow
      segment={segment}
      pending={pending}
      browserHost={tools.browserHost}
      footer={
        <>
          {line}
          {sources.length > 0 ? <SourceList sources={sources} /> : null}
        </>
      }
    />
  );
}

function hasPendingApproval(block: TranscriptBlock, tools: TranscriptTools): boolean {
  if (block.kind !== 'call') return false;
  return approvalForCall(tools, block.segment.call.id)?.status === 'pending';
}

function TranscriptBlockView({
  block,
  pending,
  streamingText,
}: {
  block: TranscriptBlock;
  pending: boolean;
  streamingText: boolean;
}) {
  const tools = useTranscriptTools();
  switch (block.kind) {
    case 'text':
      return <Markdown value={block.text} streaming={streamingText} />;
    case 'note':
      return <StepNote text={block.text} />;
    case 'call':
      return <CallBlock segment={block.segment} pending={pending} />;
    case 'tools':
      return <ToolGroup segments={block.segments} pending={pending} browserHost={tools.browserHost} />;
  }
}

function toolCount(blocks: TranscriptBlock[]): number {
  return blocks.reduce(
    (count, block) => count + (block.kind === 'tools' ? block.segments.length : block.kind === 'call' ? 1 : 0),
    0,
  );
}

function WorkHeader({
  children,
  expanded,
  onToggle,
}: {
  children: ReactNode;
  expanded?: boolean;
  onToggle?: () => void;
}) {
  const content = (
    <span className="flex h-6 min-w-0 items-baseline gap-2 px-1 text-muted-foreground text-sm leading-relaxed tabular-nums">
      {children}
      {onToggle !== undefined ? (
        <ChevronRightIcon
          aria-hidden
          className={cn(
            'size-3.5 shrink-0 self-center transition-transform duration-200',
            expanded === true && 'rotate-90',
          )}
        />
      ) : null}
    </span>
  );
  return (
    <div className="border-border/60 border-b pt-1 pb-2">
      {onToggle === undefined ? (
        content
      ) : (
        <button
          type="button"
          aria-expanded={expanded}
          onClick={onToggle}
          className="cursor-pointer rounded-md outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/70 focus-visible:ring-inset [&>span]:hover:text-foreground"
        >
          {content}
        </button>
      )}
    </div>
  );
}

function elapsedLabel(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  const minutes = Math.floor(seconds / 60);
  return minutes > 0 ? `${minutes}m ${seconds % 60}s` : `${seconds}s`;
}

function useElapsed(since: number): string {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  return elapsedLabel(now - since);
}

function WorkingHeader({ since }: { since: number }) {
  const elapsed = useElapsed(since);
  const label = `Working for ${elapsed}`;
  return (
    <WorkHeader>
      <span className="relative shrink-0 overflow-hidden whitespace-nowrap">
        {label}
        <ActivityShimmerOverlay>{label}</ActivityShimmerOverlay>
      </span>
    </WorkHeader>
  );
}

function AssistantMeta({ message, models }: { message: Message; models: Model[] }) {
  const label = message.model === null ? null : modelLabel(message.model, models).model;
  return (
    <div className="flex items-center gap-1 text-muted-foreground text-xs tabular-nums opacity-0 transition-opacity duration-200 focus-within:opacity-100 group-hover:opacity-100 pointer-coarse:opacity-100">
      {message.content.length > 0 ? <CopyButton text={message.content} /> : null}
      <span className="px-1">{clockTime(message.createdAt)}</span>
      {label !== null ? <span className="truncate text-muted-foreground/70">{label}</span> : null}
    </div>
  );
}

export function ErrorNote({ text }: { text: string }) {
  return (
    <div
      role="alert"
      className="flex min-w-0 items-start gap-2 rounded-lg border border-destructive/24 bg-destructive/6 px-3 py-2 text-destructive-foreground text-sm"
    >
      <CircleAlertIcon aria-hidden className="mt-0.5 size-4 shrink-0" />
      <span className="min-w-0 wrap-anywhere">{text}</span>
    </div>
  );
}

function AssistantMessageRow({ message, models }: { message: Message; models: Model[] }) {
  const tools = useTranscriptTools();
  const [expanded, setExpanded] = useState(false);
  const parts: MessagePart[] =
    message.parts.length > 0
      ? message.parts
      : message.content.length > 0
        ? [{ type: 'text', text: message.content }]
        : [];
  const blocks = transcriptBlocks(segmentsOf(parts), ownBlock(tools));
  const count = toolCount(blocks);
  const visible =
    expanded || count === 0
      ? blocks
      : blocks.filter((block) => block.kind === 'text' || block.kind === 'note' || hasPendingApproval(block, tools));
  const failedOrStopped = message.status === 'error' || message.status === 'cancelled';
  if (blocks.length === 0 && message.attachments.length === 0 && !failedOrStopped) {
    return null;
  }
  return (
    <div className="group flex min-w-0 flex-col gap-2">
      <h3 className="sr-only">Hector</h3>
      {count > 0 ? (
        <WorkHeader expanded={expanded} onToggle={() => setExpanded((current) => !current)}>
          <span className="shrink-0">{`Used ${count} ${count === 1 ? 'tool' : 'tools'}`}</span>
        </WorkHeader>
      ) : null}
      {visible.map((block) => (
        <TranscriptBlockView key={block.key} block={block} pending={false} streamingText={false} />
      ))}
      {message.attachments.length > 0 ? (
        <div className="flex flex-col gap-1">
          {message.attachments.map((attachment) => (
            <AttachmentCard key={attachment.id} attachment={attachment} tone="assistant" />
          ))}
        </div>
      ) : null}
      {message.status === 'error' ? <ErrorNote text={message.error ?? 'This reply failed.'} /> : null}
      {message.status === 'cancelled' ? (
        <div className="flex items-center gap-1.5 text-muted-foreground text-xs">
          <CircleStopIcon aria-hidden className="size-3.5" />
          Stopped
        </div>
      ) : null}
      <AssistantMeta message={message} models={models} />
    </div>
  );
}

export function MessageRow({ message, models }: { message: Message; models: Model[] }) {
  return message.role === 'user' ? (
    <UserMessageRow message={message} />
  ) : (
    <AssistantMessageRow message={message} models={models} />
  );
}

export function StreamingRow({ parts, since }: { parts: MessagePart[]; since: number }) {
  const tools = useTranscriptTools();
  const blocks = transcriptBlocks(segmentsOf(parts), ownBlock(tools));
  const lastPart = parts.at(-1);
  const waitingStep = awaitingNextStep(parts);
  return (
    <div className="flex min-w-0 flex-col gap-2" aria-live="polite" aria-busy="true">
      <h3 className="sr-only">Hector</h3>
      <WorkingHeader since={since} />
      {blocks.map((block, index) => (
        <TranscriptBlockView
          key={block.key}
          block={block}
          pending
          streamingText={index === blocks.length - 1 && lastPart?.type === 'text'}
        />
      ))}
      {waitingStep ? (
        <div className="flex items-center gap-2 px-1 text-muted-foreground text-sm">
          <Spinner size="sm" />
          Thinking
        </div>
      ) : null}
    </div>
  );
}
