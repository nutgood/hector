import { thumbnailUri } from '@hector/client/browser-tools';
import { type ToolKind, toolVerb } from '@hector/client/chat-view';
import { type OutputChunk, type Source, terminalLines } from '@hector/client/live-tools';
import { prettyJson, type Segment, summarizeTool, toolErrorText } from '@hector/client/tool-parts';
import {
  BrainIcon,
  ChevronRightIcon,
  EyeIcon,
  FolderIcon,
  GlobeIcon,
  HammerIcon,
  type LucideIcon,
  MousePointerClickIcon,
  SearchIcon,
  SquarePenIcon,
  SquareTerminalIcon,
  XIcon,
} from 'lucide-react';
import { type KeyboardEvent, type ReactNode, useId, useLayoutEffect, useRef, useState } from 'react';
import { Dialog, DialogHeader, DialogPopup, DialogTitle } from '~/components/ui/dialog';
import { Spinner } from '~/components/ui/spinner';
import { cn } from '~/lib/utils';

type ToolSegment = Extract<Segment, { kind: 'tool' }>;

const TERMINAL_RENDER_LIMIT = 1000;
const FOLLOW_SLACK_PX = 8;

const TOOL_ICONS: Record<ToolKind, LucideIcon> = {
  terminal: SquareTerminalIcon,
  read: EyeIcon,
  write: SquarePenIcon,
  list: FolderIcon,
  search: SearchIcon,
  web: GlobeIcon,
  memory: BrainIcon,
  browser: MousePointerClickIcon,
  tool: HammerIcon,
};

export function ToolIcon({ kind, failed = false }: { kind: ToolKind; failed?: boolean }) {
  const Icon = TOOL_ICONS[kind];
  return (
    <span className={cn('flex size-4 items-center justify-center', failed ? 'text-destructive' : 'text-icon-muted')}>
      <Icon aria-hidden className="block size-4 shrink-0 stroke-2" />
    </span>
  );
}

export function WorkLogList({ children }: { children: ReactNode }) {
  return <div className="flex min-w-0 flex-col">{children}</div>;
}

export function WorkLogRow({
  icon,
  label,
  trailing,
  wrapLabel = false,
  expanded,
  onToggle,
  children,
  ...rest
}: {
  icon: ReactNode;
  label: ReactNode;
  trailing?: ReactNode;
  wrapLabel?: boolean;
  expanded?: boolean;
  onToggle?: () => void;
  children?: ReactNode;
  role?: string;
  'aria-label'?: string;
}) {
  const detailsId = useId();
  const toggleProps =
    onToggle === undefined
      ? {}
      : {
          role: 'button' as const,
          tabIndex: 0,
          'aria-expanded': expanded ?? false,
          'aria-controls': detailsId,
          onClick: onToggle,
          onKeyDown: (event: KeyboardEvent<HTMLDivElement>) => {
            if (event.target === event.currentTarget && (event.key === 'Enter' || event.key === ' ')) {
              event.preventDefault();
              onToggle();
            }
          },
        };
  return (
    <div {...rest} className="group/timeline-row relative w-full min-w-0 rounded-md px-0.5 py-0.5 text-left">
      <div
        {...toggleProps}
        className={cn(
          'flex min-h-6 min-w-0 select-none gap-1.5 text-sm leading-relaxed',
          wrapLabel ? 'items-start' : 'items-center',
          onToggle !== undefined &&
            'cursor-pointer rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/70 focus-visible:ring-inset',
        )}
      >
        <div className="flex min-w-0 flex-1 items-baseline gap-1.5">
          <span className="relative w-6 shrink-0 leading-0">
            <span className="inline-block size-6 overflow-hidden align-[calc(0.5cap_-_0.75rem)]">
              <span className="flex size-full items-center justify-center">{icon}</span>
            </span>
          </span>
          <div
            className={cn(
              'min-w-0 flex-1 text-secondary-label',
              wrapLabel ? 'wrap-anywhere' : 'truncate [&_*]:whitespace-nowrap',
            )}
          >
            {label}
          </div>
        </div>
        {trailing}
        {onToggle !== undefined ? (
          <span className="flex size-4 shrink-0 items-center justify-center" aria-hidden>
            <ChevronRightIcon
              className={cn(
                'size-3 shrink-0 text-icon-muted opacity-70 transition-transform duration-200',
                expanded === true && 'rotate-90',
              )}
            />
          </span>
        ) : null}
      </div>
      <div id={detailsId}>{children}</div>
    </div>
  );
}

function DetailBlock({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <span className="font-medium text-2xs text-muted-foreground uppercase tracking-wide">{label}</span>
      <pre className="max-h-64 cursor-text select-text overflow-auto whitespace-pre-wrap break-words font-mono text-2xs text-secondary-label leading-relaxed">
        {value}
      </pre>
    </div>
  );
}

export function BrowserThumbnail({ uri, label }: { uri: string; label: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={`Enlarge ${label}`}
        className="ms-7 mt-1 mb-1 block w-44 cursor-zoom-in overflow-hidden rounded-lg border border-border/70 bg-muted outline-none transition-colors hover:border-border focus-visible:ring-2 focus-visible:ring-ring"
      >
        <img src={uri} alt={label} className="aspect-video w-full object-cover" />
      </button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogPopup className="max-w-4xl">
          <DialogHeader>
            <DialogTitle className="text-base">{label}</DialogTitle>
          </DialogHeader>
          <div className="px-6 pb-6">
            <img src={uri} alt={label} className="w-full rounded-lg border border-border/70 bg-muted object-contain" />
          </div>
        </DialogPopup>
      </Dialog>
    </>
  );
}

export function toolLabel(
  segment: ToolSegment,
  running: boolean,
): { verb: string; subject: string | null; outcome: string | null } {
  const { call, result } = segment;
  const summary = summarizeTool(call.name, call.input, result);
  const subject = call.name === 'shell_run' ? (summary.subject?.replace(/^\$ /, '') ?? null) : summary.subject;
  return { verb: toolVerb(call.name, running).verb, subject, outcome: summary.outcome };
}

export function ToolRow({
  segment,
  pending,
  browserHost,
  footer,
}: {
  segment: ToolSegment;
  pending: boolean;
  browserHost: string | null;
  footer?: ReactNode;
}) {
  const [expanded, setExpanded] = useState(false);
  const { call, result } = segment;
  const running = pending && result === null;
  const failure = toolErrorText(result);
  const { verb, subject, outcome } = toolLabel(segment, running);
  const { kind } = toolVerb(call.name, running);
  const thumbnail = thumbnailUri(result);
  const unanswered = !pending && result === null;

  return (
    <WorkLogRow
      icon={
        running ? <Spinner className="size-3.5 text-icon-muted" /> : <ToolIcon kind={kind} failed={failure !== null} />
      }
      label={
        <span className="flex min-w-0 items-baseline gap-1.5">
          <span className={cn('shrink-0', failure !== null && 'text-destructive')}>{verb}</span>
          {subject !== null ? (
            <span className={cn('min-w-0 truncate text-foreground/80', kind === 'terminal' && 'font-mono text-xs')}>
              {subject}
            </span>
          ) : null}
          {outcome !== null ? <span className="shrink-0 text-muted-foreground/70">{outcome}</span> : null}
          {unanswered ? <span className="shrink-0 text-muted-foreground/70">no result</span> : null}
        </span>
      }
      trailing={
        failure !== null ? <XIcon aria-label="Tool call failed" className="size-3 shrink-0 text-destructive" /> : null
      }
      expanded={expanded}
      onToggle={() => setExpanded((current) => !current)}
      aria-label={`${call.name} tool call`}
    >
      {thumbnail !== null ? (
        <BrowserThumbnail uri={thumbnail} label={browserHost === null ? 'Screenshot' : `Screenshot · ${browserHost}`} />
      ) : null}
      {footer}
      {expanded ? (
        <div className="ms-7 flex max-h-96 cursor-auto flex-col gap-3 overflow-auto px-0.5 py-1">
          <DetailBlock label="Input" value={prettyJson(call.input)} />
          {result !== null ? <DetailBlock label="Output" value={prettyJson(result.output)} /> : null}
          {failure !== null ? <p className="text-destructive text-xs">{failure}</p> : null}
        </div>
      ) : null}
    </WorkLogRow>
  );
}

export function ToolGroup({
  segments,
  pending,
  browserHost,
}: {
  segments: ToolSegment[];
  pending: boolean;
  browserHost: string | null;
}) {
  return (
    <WorkLogList>
      {segments.map((segment) => (
        <ToolRow key={segment.key} segment={segment} pending={pending} browserHost={browserHost} />
      ))}
    </WorkLogList>
  );
}

export function SourceList({ sources }: { sources: Source[] }) {
  return (
    <ol className="ms-7 mt-0.5 mb-1 flex min-w-0 flex-col gap-0.5">
      {sources.map((source, index) => (
        <li key={source.url} className="flex min-w-0 items-baseline gap-2 text-xs">
          <span className="w-4 shrink-0 text-right text-muted-foreground/60 tabular-nums">{index + 1}</span>
          <a
            href={source.url}
            target="_blank"
            rel="noopener noreferrer"
            className="min-w-0 truncate text-info-foreground hover:underline"
          >
            {source.title}
          </a>
          <span className="shrink-0 text-muted-foreground/70">{source.host}</span>
        </li>
      ))}
    </ol>
  );
}

function terminalStatus(running: boolean, exitCode: number | null, failure: string | null): string {
  if (running) return 'Running';
  if (exitCode !== null) return `Exit ${exitCode}`;
  return failure ?? 'No exit code';
}

export function TerminalBlock({
  command,
  chunks,
  exitCode,
  running,
  failure,
  runnerName,
}: {
  command: string;
  chunks: OutputChunk[];
  exitCode: number | null;
  running: boolean;
  failure: string | null;
  runnerName: string | null;
}) {
  const [expanded, setExpanded] = useState(true);
  const scrollRef = useRef<HTMLDivElement>(null);
  const followRef = useRef(true);
  const lines = terminalLines(chunks);
  const hidden = Math.max(0, lines.length - TERMINAL_RENDER_LIMIT);
  const shown = lines.slice(hidden);
  const failed = !running && (failure !== null || (exitCode !== null && exitCode !== 0));

  useLayoutEffect(() => {
    const element = scrollRef.current;
    if (element !== null && followRef.current) element.scrollTop = element.scrollHeight;
  });

  return (
    <WorkLogRow
      icon={running ? <Spinner className="size-3.5 text-icon-muted" /> : <ToolIcon kind="terminal" failed={failed} />}
      wrapLabel
      label={
        <span className="flex min-w-0 flex-col">
          <span className="text-secondary-label">{running ? 'Running' : 'Ran'}</span>
          <span className="select-text! font-mono text-foreground/85 text-xs leading-relaxed">{command}</span>
        </span>
      }
      expanded={expanded}
      onToggle={() => setExpanded((current) => !current)}
      aria-label={`Terminal: ${command}`}
    >
      {expanded ? (
        <div className="ms-7 mt-1 mb-1.5 overflow-hidden rounded-lg border border-border/70 bg-secondary dark:border-transparent dark:bg-input/32">
          <div
            ref={scrollRef}
            onScroll={(event) => {
              const element = event.currentTarget;
              followRef.current = element.scrollHeight - element.scrollTop - element.clientHeight <= FOLLOW_SLACK_PX;
            }}
            className="max-h-80 cursor-text select-text overflow-auto px-3 py-2 font-mono text-2xs leading-relaxed"
          >
            {hidden > 0 ? (
              <div className="text-muted-foreground italic">{`${hidden} earlier lines not shown`}</div>
            ) : null}
            {shown.length === 0 ? (
              <div className="text-muted-foreground italic">{running ? 'Waiting for output…' : 'No output.'}</div>
            ) : (
              shown.map((line, index) => (
                <div
                  // biome-ignore lint/suspicious/noArrayIndexKey: terminal lines only append
                  key={index}
                  className={cn(
                    'whitespace-pre-wrap break-words',
                    line.stream === 'stderr' ? 'text-warning-foreground' : 'text-foreground/80',
                  )}
                >
                  {line.text.length === 0 ? ' ' : line.text}
                </div>
              ))
            )}
          </div>
          <div className="flex items-center gap-2 border-border/60 border-t px-3 py-1.5 text-2xs text-muted-foreground">
            <span className={cn('min-w-0 flex-1 truncate', failed && 'text-destructive')}>
              {terminalStatus(running, exitCode, failure)}
            </span>
            {runnerName !== null ? <span className="truncate">{runnerName}</span> : null}
            <span className="tabular-nums">{`${lines.length} ${lines.length === 1 ? 'line' : 'lines'}`}</span>
          </div>
        </div>
      ) : null}
    </WorkLogRow>
  );
}
