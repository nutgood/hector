import {
  actualZoom,
  clampPan,
  closeKind,
  closeText,
  frameBox,
  frameUri,
  keyEvent,
  liveStatus,
  type Point,
  type Size,
  scrollEvent,
  textEvent,
  toPagePoint,
} from '@hector/client/browser-live';
import { takeoverTitle } from '@hector/client/browser-tools';
import type { BrowserInputEvent } from '@hector/protocol';
import { GlobeIcon, LockIcon, MonitorIcon, RefreshCwIcon, SendHorizontalIcon } from 'lucide-react';
import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import type { BrowserLiveState } from '~/hooks/useBrowserLive';
import { useMediaQuery } from '~/hooks/useMediaQuery';
import { cn } from '~/lib/utils';
import { AppRouteModalClose } from '../AppRouteModal';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { SharedTooltipTrigger } from '../ui/shared-tooltip';
import { Spinner } from '../ui/spinner';
import { ToggleGroup, ToggleGroupItem } from '../ui/toggle-group';

const TEXT_FLUSH_MS = 60;
const SCROLL_FLUSH_MS = 90;
const TAP_SLOP = 8;
const NO_PAN: Point = { x: 0, y: 0 };

function LiveTitle({ title }: { title: string }) {
  const [expanded, setExpanded] = useState(false);
  return (
    <SharedTooltipTrigger
      label={title}
      side="bottom"
      disabled={expanded}
      render={
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded((current) => !current)}
          className={cn(
            'min-w-0 cursor-default rounded-sm text-start outline-none focus-visible:ring-2 focus-visible:ring-ring',
            expanded ? 'line-clamp-3' : 'truncate',
          )}
        />
      }
    >
      {title}
    </SharedTooltipTrigger>
  );
}

export type LiveTakeover = { approvalId: string; reason: string | null; host: string | null };

type Send = (event: BrowserInputEvent) => void;

function useInputQueue(send: Send) {
  const text = useRef('');
  const scroll = useRef<{ dx: number; dy: number; at: Point | null }>({ dx: 0, dy: 0, at: null });
  const textTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const scrollTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const flushText = useCallback(() => {
    clearTimeout(textTimer.current);
    textTimer.current = undefined;
    const event = textEvent(text.current);
    text.current = '';
    if (event !== null) send(event);
  }, [send]);

  const flushScroll = useCallback(() => {
    clearTimeout(scrollTimer.current);
    scrollTimer.current = undefined;
    const { dx, dy, at } = scroll.current;
    scroll.current = { dx: 0, dy: 0, at: null };
    const event = scrollEvent(dx, dy, at);
    if (event !== null) send(event);
  }, [send]);

  useEffect(
    () => () => {
      clearTimeout(textTimer.current);
      clearTimeout(scrollTimer.current);
    },
    [],
  );

  return {
    event(event: BrowserInputEvent) {
      flushScroll();
      if (event.type === 'text') {
        text.current += event.text;
        if (textTimer.current === undefined) textTimer.current = setTimeout(flushText, TEXT_FLUSH_MS);
        return;
      }
      flushText();
      send(event);
    },
    scroll(dx: number, dy: number, at: Point | null) {
      flushText();
      scroll.current = { dx: scroll.current.dx + dx, dy: scroll.current.dy + dy, at: scroll.current.at ?? at };
      if (scrollTimer.current === undefined) scrollTimer.current = setTimeout(flushScroll, SCROLL_FLUSH_MS);
    },
  };
}

type InputQueue = ReturnType<typeof useInputQueue>;

function wheelPixels(event: WheelEvent, pageHeight: number): { dx: number; dy: number } {
  const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? pageHeight : 1;
  return { dx: event.deltaX * unit, dy: event.deltaY * unit };
}

function FrameMessage({
  state,
  watching,
  onReconnect,
}: {
  state: BrowserLiveState;
  watching: boolean;
  onReconnect: () => void;
}) {
  if (state.phase === 'connecting') {
    return (
      <div className="flex items-center gap-2 rounded-lg bg-black/70 px-3 py-2 text-xs text-white/85 backdrop-blur-sm">
        <Spinner size="sm" />
        Connecting to the browser…
      </div>
    );
  }
  const closed = state.closed ?? { code: 1000, reason: 'ended' };
  const kind = closeKind(closed.code, closed.reason);
  const detail =
    kind === 'idle'
      ? 'The browser starts when Hector next uses it.'
      : kind === 'ended'
        ? 'The stream ended.'
        : kind === 'expired'
          ? 'Sign in again to watch.'
          : 'The live view closed.';
  return (
    <div className="flex max-w-xs flex-col items-center gap-2 rounded-xl bg-black/75 px-4 py-3 text-center text-white backdrop-blur-sm">
      <span className="text-sm font-medium first-letter:uppercase">
        {closeText(closed.code, closed.reason, watching)}
      </span>
      <span className="text-xs text-white/70">{detail}</span>
      {kind === 'expired' ? null : (
        <Button size="xs" variant="overlay" className="text-white/90" onClick={onReconnect}>
          <RefreshCwIcon />
          Reconnect
        </Button>
      )}
    </div>
  );
}

function FrameSurface({
  state,
  queue,
  watching,
  zoomed,
  onReconnect,
}: {
  state: BrowserLiveState;
  queue: InputQueue;
  watching: boolean;
  zoomed: boolean;
  onReconnect: () => void;
}) {
  const nodeRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<Size>({ width: 0, height: 0 });
  const [pan, setPanState] = useState<Point>(NO_PAN);
  const [focused, setFocused] = useState(false);
  const zoom = zoomed && state.frame !== null ? actualZoom(size, state.frame) : 1;
  const latest = useRef({ size, frame: state.frame, queue, zoom, pan });
  latest.current = { ...latest.current, size, frame: state.frame, queue, zoom };
  const drag = useRef<{ origin: Point; last: Point; moved: boolean; touch: boolean } | null>(null);
  const suppressClick = useRef(false);
  const interactive = state.phase === 'live' && state.frame !== null;

  const setPan = useCallback((next: Point) => {
    latest.current.pan = next;
    setPanState(next);
  }, []);

  // biome-ignore lint/correctness/useExhaustiveDependencies: toggling zoom recentres the page.
  useEffect(() => setPan(NO_PAN), [zoomed, setPan]);

  useEffect(() => {
    const node = nodeRef.current;
    if (node === null) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry !== undefined) setSize({ width: entry.contentRect.width, height: entry.contentRect.height });
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const node = nodeRef.current;
    if (node === null) return;
    const local = (event: MouseEvent): Point => {
      const rect = node.getBoundingClientRect();
      return { x: event.clientX - rect.left, y: event.clientY - rect.top };
    };
    const pagePoint = (point: Point): Point | null => {
      const { size: view, frame, zoom: level, pan: offset } = latest.current;
      return frame === null ? null : toPagePoint(point, view, frame, level, offset);
    };
    const onPointerDown = (event: PointerEvent) => {
      if (latest.current.frame === null || !event.isPrimary) return;
      const point = local(event);
      drag.current = { origin: point, last: point, moved: false, touch: event.pointerType !== 'mouse' };
    };
    const onPointerMove = (event: PointerEvent) => {
      const current = drag.current;
      const { size: view, frame, queue: input, zoom: level, pan: offset } = latest.current;
      if (current === null || frame === null || !event.isPrimary) return;
      const point = local(event);
      if (!current.moved && Math.hypot(point.x - current.origin.x, point.y - current.origin.y) < TAP_SLOP) return;
      const dx = point.x - current.last.x;
      const dy = point.y - current.last.y;
      drag.current = { ...current, last: point, moved: true };
      if (level > 1) {
        setPan(clampPan(view, frame, level, { x: offset.x + dx, y: offset.y + dy }));
      } else if (current.touch) {
        const scale = frameBox(view, frame).scale || 1;
        input.scroll(-dx / scale, -dy / scale, pagePoint(current.origin));
      }
    };
    const onPointerUp = () => {
      suppressClick.current = drag.current?.moved === true;
      drag.current = null;
    };
    const onClick = (event: MouseEvent) => {
      if (suppressClick.current) {
        suppressClick.current = false;
        return;
      }
      if (latest.current.frame === null) return;
      node.focus();
      const point = pagePoint(local(event));
      if (point !== null) latest.current.queue.event({ type: 'click', x: point.x, y: point.y });
    };
    const onWheel = (event: WheelEvent) => {
      const { frame, queue: input } = latest.current;
      if (frame === null) return;
      event.preventDefault();
      const { dx, dy } = wheelPixels(event, frame.h);
      input.scroll(dx, dy, pagePoint(local(event)));
    };
    const onKey = (event: KeyboardEvent) => {
      if (latest.current.frame === null) return;
      const input = keyEvent(event.key, event.ctrlKey || event.metaKey || event.altKey);
      if (input !== null) {
        event.preventDefault();
        event.stopPropagation();
        latest.current.queue.event(input);
      }
    };
    node.addEventListener('pointerdown', onPointerDown);
    node.addEventListener('pointermove', onPointerMove);
    node.addEventListener('pointerup', onPointerUp);
    node.addEventListener('pointercancel', onPointerUp);
    node.addEventListener('click', onClick);
    node.addEventListener('wheel', onWheel, { passive: false });
    node.addEventListener('keydown', onKey);
    return () => {
      node.removeEventListener('pointerdown', onPointerDown);
      node.removeEventListener('pointermove', onPointerMove);
      node.removeEventListener('pointerup', onPointerUp);
      node.removeEventListener('pointercancel', onPointerUp);
      node.removeEventListener('click', onClick);
      node.removeEventListener('wheel', onWheel);
      node.removeEventListener('keydown', onKey);
    };
  }, [setPan]);

  const box = state.frame === null ? null : frameBox(size, state.frame, zoom, pan);

  return (
    <div
      ref={nodeRef}
      // biome-ignore lint/a11y/noNoninteractiveTabindex: the frame takes keyboard input while it has focus.
      tabIndex={0}
      role="application"
      aria-label="Live browser view"
      data-focused={focused || undefined}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      className={cn(
        'relative min-h-0 flex-1 touch-none overflow-hidden rounded-xl bg-neutral-100 outline-none ring-ring/70 ring-offset-0 select-none focus-visible:ring-2 dark:bg-neutral-950',
        interactive ? (zoom > 1 ? 'cursor-grab' : 'cursor-crosshair') : 'cursor-default',
      )}
      style={{
        backgroundImage:
          'repeating-linear-gradient(135deg, color-mix(in srgb, currentColor 4%, transparent) 0 1px, transparent 1px 9px)',
      }}
    >
      {state.frame !== null && box !== null ? (
        <img
          alt=""
          draggable={false}
          src={frameUri(state.frame)}
          className="pointer-events-none absolute max-w-none rounded-[3px] shadow-lg ring-1 ring-black/10 dark:ring-white/10"
          style={{ left: box.x, top: box.y, width: box.width, height: box.height }}
        />
      ) : state.phase === 'live' ? null : (
        <div className="absolute inset-0 flex items-center justify-center">
          <MonitorIcon className="size-10 text-muted-foreground/30" />
        </div>
      )}
      {state.phase === 'live' ? null : (
        <div className="pointer-events-auto absolute inset-0 flex items-center justify-center p-6">
          <FrameMessage state={state} watching={watching} onReconnect={onReconnect} />
        </div>
      )}
    </div>
  );
}

function StatusLine({
  state,
  runnerName,
  watching,
}: {
  state: BrowserLiveState;
  runnerName: string;
  watching: boolean;
}) {
  const closed = state.closed;
  const tone =
    state.phase === 'live'
      ? 'bg-success'
      : state.phase === 'connecting'
        ? 'bg-primary animate-pulse'
        : closed !== null && closeKind(closed.code, closed.reason) === 'failed'
          ? 'bg-destructive'
          : 'bg-muted-foreground/50';
  const label =
    state.phase === 'live'
      ? liveStatus({ runnerName, frame: state.frame, fps: state.fps })
      : state.phase === 'connecting'
        ? `connecting · ${runnerName}`
        : `${closed === null ? 'ended' : closeText(closed.code, closed.reason, watching)} · ${runnerName}`;
  return (
    <div className="flex min-w-0 items-center gap-2" aria-live="polite">
      <span aria-hidden className={cn('size-1.5 shrink-0 rounded-full', tone)} />
      <span className="truncate font-mono text-xs text-muted-foreground">{label}</span>
      {state.inputError === null ? null : (
        <span className="shrink-0 text-xs text-destructive-foreground">
          input · {state.inputError.replace(/_/g, ' ')}
        </span>
      )}
    </div>
  );
}

function UrlBar({ url, trailing }: { url: string | null; trailing?: ReactNode }) {
  const secure = url?.startsWith('https://') === true;
  const Icon = secure ? LockIcon : GlobeIcon;
  return (
    <div className="flex items-center gap-2">
      <div className="flex h-8 min-w-0 flex-1 items-center gap-2 rounded-lg border border-border/70 bg-muted/40 px-2.5 dark:bg-input/24">
        <Icon className="size-3.5 shrink-0 text-muted-foreground" />
        <span
          className={cn(
            'min-w-0 flex-1 truncate font-mono text-xs select-text',
            url === null ? 'text-muted-foreground' : 'text-foreground/85',
          )}
        >
          {url ?? 'Waiting for the first frame'}
        </span>
      </div>
      {trailing}
    </div>
  );
}

const PHONE_KEYS: { label: string; key: 'Enter' | 'Backspace' | 'Tab' | 'Escape' }[] = [
  { label: 'Enter', key: 'Enter' },
  { label: 'Delete', key: 'Backspace' },
  { label: 'Tab', key: 'Tab' },
  { label: 'Esc', key: 'Escape' },
];

function KeyboardRow({ queue, disabled }: { queue: InputQueue; disabled: boolean }) {
  const [value, setValue] = useState('');
  const submit = () => {
    const event = textEvent(value);
    if (event !== null && !disabled) {
      queue.event(event);
      setValue('');
    }
  };
  return (
    <div className="space-y-2">
      <form
        className="flex items-center gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <Input
          value={value}
          autoCapitalize="none"
          autoCorrect="off"
          placeholder="Type into the page"
          aria-label="Text to type into the page"
          className="min-w-0 flex-1 font-mono"
          onChange={(event) => setValue(event.currentTarget.value)}
        />
        <Button type="submit" size="icon" aria-label="Send text" disabled={disabled || value.length === 0}>
          <SendHorizontalIcon />
        </Button>
      </form>
      <div className="grid grid-cols-4 gap-1.5">
        {PHONE_KEYS.map((item) => (
          <Button
            key={item.key}
            size="sm"
            variant="outline"
            disabled={disabled}
            aria-label={`Press ${item.key}`}
            onClick={() => queue.event({ type: 'key', key: item.key })}
          >
            {item.label}
          </Button>
        ))}
      </div>
    </div>
  );
}

export function BrowserLiveView({
  state,
  send,
  onReconnect,
  runnerName,
  takeover,
  busy,
  onDone,
  onCancel,
}: {
  state: BrowserLiveState;
  send: Send;
  onReconnect: () => void;
  runnerName: string;
  takeover: LiveTakeover | null;
  busy: boolean;
  onDone: () => void;
  onCancel: () => void;
}) {
  const queue = useInputQueue(send);
  const compact = useMediaQuery('(max-width: 767px)');
  const [zoom, setZoom] = useState<'fit' | 'actual'>('fit');
  const watching = takeover === null;
  const disabled = state.phase !== 'live';

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header className="flex min-h-12 shrink-0 items-center gap-3 border-b py-1.5 ps-5 pe-2">
        <nav aria-label="Live view breadcrumb" className="min-w-0 flex-1">
          <ol className="m-0 flex min-w-0 list-none items-center gap-2 p-0 text-sm sm:gap-3">
            <li className="flex min-w-0 max-w-[40%] shrink-0 items-center font-medium text-muted-foreground">
              <span className="truncate">{runnerName}</span>
            </li>
            <li aria-hidden className="flex shrink-0 items-center text-icon-muted">
              /
            </li>
            <li aria-current="page" className="flex min-w-0 flex-1 items-center font-medium text-foreground">
              <LiveTitle
                title={takeover === null ? 'Live view' : `Take over · ${takeoverTitle(takeover.reason, takeover.host)}`}
              />
            </li>
          </ol>
        </nav>
        <AppRouteModalClose label="Close live view" />
      </header>
      {takeover === null ? null : (
        <div className="border-b bg-primary/6 px-5 py-2 text-xs text-foreground/80 dark:bg-primary/10">
          Hector is waiting for you. Finish in the page below, then press Done to hand the browser back.
        </div>
      )}
      <div className="flex min-h-0 flex-1 flex-col gap-3 p-3 sm:p-4">
        <UrlBar
          url={state.frame?.url ?? null}
          trailing={
            compact ? (
              <ToggleGroup
                value={[zoom]}
                onValueChange={(value) => {
                  const next = value[0];
                  if (next === 'fit' || next === 'actual') setZoom(next);
                }}
                aria-label="Zoom"
              >
                <ToggleGroupItem value="fit">Fit</ToggleGroupItem>
                <ToggleGroupItem value="actual">1:1</ToggleGroupItem>
              </ToggleGroup>
            ) : null
          }
        />
        <FrameSurface
          state={state}
          queue={queue}
          watching={watching}
          zoomed={compact && zoom === 'actual'}
          onReconnect={onReconnect}
        />
        {compact ? <KeyboardRow queue={queue} disabled={disabled} /> : null}
      </div>
      <footer className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-2 border-t px-4 py-3 sm:px-5">
        <div className="min-w-0 flex-1">
          <StatusLine state={state} runnerName={runnerName} watching={watching} />
          <p className="mt-0.5 truncate text-2xs text-muted-foreground/80">
            {compact
              ? zoom === 'actual'
                ? 'Tap to click · drag to pan'
                : 'Tap to click · drag to scroll'
              : 'Click to use the page · keys go to it while it has focus'}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2 max-sm:w-full max-sm:*:flex-1">
          {takeover === null ? (
            <Button variant="outline" onClick={onCancel}>
              Close
            </Button>
          ) : (
            <>
              <Button variant="outline" disabled={busy} onClick={onCancel}>
                Cancel
              </Button>
              <Button disabled={busy} onClick={onDone}>
                {busy ? <Spinner size="sm" /> : null}
                Done
              </Button>
            </>
          )}
        </div>
      </footer>
    </div>
  );
}
