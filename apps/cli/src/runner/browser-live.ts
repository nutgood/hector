import type { BrowserFrameMeta, BrowserInputEvent, BrowserKey } from '@hector/protocol';
import { z } from 'zod';
import type { BrowserHost } from './browser';
import { failure, type Outcome, success } from './outcome';

export const LIVE_FRAME_INTERVAL_MS = 500;
export const MAX_FRAME_DATA_BYTES = 1024 * 1024 - 8 * 1024;
const CDP_TIMEOUT_MS = 10_000;
const TARGET_RETRY_MS = 500;
const MAX_URL_LENGTH = 2048;
const SCREENCAST = { format: 'jpeg', quality: 60, maxWidth: 1280, maxHeight: 1280, everyNthFrame: 1 };

const CdpTarget = z.object({ id: z.string().regex(/^[A-Za-z0-9-]{1,128}$/), type: z.string(), url: z.string() });
const CdpReply = z.object({
  id: z.number().optional(),
  method: z.string().optional(),
  params: z.unknown().optional(),
  result: z.unknown().optional(),
  error: z.object({ message: z.string() }).optional(),
});
const ScreencastFrame = z.object({
  data: z.string(),
  sessionId: z.number(),
  metadata: z.object({ deviceWidth: z.number(), deviceHeight: z.number() }),
});
const FrameNavigated = z.object({ frame: z.object({ url: z.string(), parentId: z.string().optional() }) });

const KEYS: Record<BrowserKey, { code: string; keyCode: number; text?: string }> = {
  Enter: { code: 'Enter', keyCode: 13, text: '\r' },
  Tab: { code: 'Tab', keyCode: 9 },
  Backspace: { code: 'Backspace', keyCode: 8 },
  Delete: { code: 'Delete', keyCode: 46 },
  Escape: { code: 'Escape', keyCode: 27 },
  ArrowUp: { code: 'ArrowUp', keyCode: 38 },
  ArrowDown: { code: 'ArrowDown', keyCode: 40 },
  ArrowLeft: { code: 'ArrowLeft', keyCode: 37 },
  ArrowRight: { code: 'ArrowRight', keyCode: 39 },
  Home: { code: 'Home', keyCode: 36 },
  End: { code: 'End', keyCode: 35 },
  PageUp: { code: 'PageUp', keyCode: 33 },
  PageDown: { code: 'PageDown', keyCode: 34 },
};

export interface FrameThrottle<T> {
  offer(item: T): void;
  stop(): void;
}

export interface ThrottleOptions<T> {
  intervalMs: number;
  now: () => number;
  schedule: (run: () => void, ms: number) => () => void;
  emit: (item: T) => void;
}

export function createFrameThrottle<T>(opts: ThrottleOptions<T>): FrameThrottle<T> {
  let lastAt: number | undefined;
  let pending: { item: T } | undefined;
  let cancel: (() => void) | undefined;
  const emit = (item: T): void => {
    lastAt = opts.now();
    opts.emit(item);
  };
  const flush = (): void => {
    cancel = undefined;
    const next = pending;
    pending = undefined;
    if (next !== undefined) emit(next.item);
  };
  return {
    offer(item) {
      const at = opts.now();
      if (lastAt === undefined || at - lastAt >= opts.intervalMs) {
        emit(item);
        return;
      }
      pending = { item };
      cancel ??= opts.schedule(flush, lastAt + opts.intervalMs - at);
    },
    stop() {
      cancel?.();
      cancel = undefined;
      pending = undefined;
    },
  };
}

interface CdpSession {
  send(method: string, params?: Record<string, unknown>): Promise<unknown>;
  closed: Promise<void>;
  close(): void;
}

function connectCdp(url: string, onEvent: (method: string, params: unknown) => void): Promise<CdpSession> {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(url);
    const waiting = new Map<number, { resolve(value: unknown): void; reject(err: Error): void }>();
    let nextId = 1;
    const opening = setTimeout(() => {
      reject(new Error('cdp connect timed out'));
      socket.close();
    }, CDP_TIMEOUT_MS);
    const closed = new Promise<void>((done) => {
      socket.addEventListener('close', () => {
        clearTimeout(opening);
        for (const call of waiting.values()) call.reject(new Error('cdp socket closed'));
        waiting.clear();
        reject(new Error('cdp socket closed'));
        done();
      });
    });
    socket.addEventListener('message', (event) => {
      let reply: z.infer<typeof CdpReply>;
      try {
        reply = CdpReply.parse(JSON.parse(String(event.data)));
      } catch {
        return;
      }
      if (reply.id === undefined) {
        if (reply.method !== undefined) onEvent(reply.method, reply.params);
        return;
      }
      const call = waiting.get(reply.id);
      waiting.delete(reply.id);
      if (reply.error === undefined) call?.resolve(reply.result);
      else call?.reject(new Error(reply.error.message));
    });
    socket.addEventListener('open', () => {
      clearTimeout(opening);
      resolve({
        send(method, params = {}) {
          const id = nextId++;
          return new Promise((done, fail) => {
            const timer = setTimeout(() => {
              waiting.delete(id);
              fail(new Error(`cdp ${method} timed out`));
            }, CDP_TIMEOUT_MS);
            waiting.set(id, {
              resolve: (value) => {
                clearTimeout(timer);
                done(value);
              },
              reject: (err) => {
                clearTimeout(timer);
                fail(err);
              },
            });
            socket.send(JSON.stringify({ id, method, params }));
          });
        },
        closed,
        close: () => socket.close(),
      });
    });
  });
}

async function activePage(cdpPort: number): Promise<z.infer<typeof CdpTarget> | undefined> {
  const res = await fetch(`http://127.0.0.1:${cdpPort}/json/list`, { signal: AbortSignal.timeout(CDP_TIMEOUT_MS) });
  const targets = z.array(z.unknown()).parse(await res.json());
  for (const target of targets) {
    const parsed = CdpTarget.safeParse(target);
    if (parsed.success && parsed.data.type === 'page') return parsed.data;
  }
  return undefined;
}

const watchedTargets = new WeakMap<BrowserHost, Map<string, string>>();

function watchedBy(host: BrowserHost): Map<string, string> {
  let watched = watchedTargets.get(host);
  if (watched === undefined) {
    watched = new Map();
    watchedTargets.set(host, watched);
  }
  return watched;
}

function pageSocketUrl(cdpPort: number, targetId: string): string {
  return `ws://127.0.0.1:${cdpPort}/devtools/page/${targetId}`;
}

function cdpPortOf(host: BrowserHost, userId: string): number | undefined {
  return host.instances().find((instance) => instance.userId === userId)?.cdpPort;
}

function notRunning(): Outcome {
  return failure('browser_not_running', 'Browser is not running for this user');
}

function aborted(signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.resolve();
  return new Promise((resolve) => signal.addEventListener('abort', () => resolve(), { once: true }));
}

function pause(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener(
      'abort',
      () => {
        clearTimeout(timer);
        resolve();
      },
      { once: true },
    );
  });
}

export interface LiveOptions {
  host: BrowserHost;
  userId: string;
  signal: AbortSignal;
  sendFrame(data: string, meta: BrowserFrameMeta): void;
  now?: () => number;
  intervalMs?: number;
}

interface Frame {
  data: string;
  meta: BrowserFrameMeta;
}

function frameMeta(frame: z.infer<typeof ScreencastFrame>, url: string): BrowserFrameMeta {
  return {
    w: Math.max(1, Math.round(frame.metadata.deviceWidth)),
    h: Math.max(1, Math.round(frame.metadata.deviceHeight)),
    ...(url.length > 0 && url.length <= MAX_URL_LENGTH ? { url } : {}),
  };
}

async function watchTarget(
  cdpPort: number,
  target: z.infer<typeof CdpTarget>,
  throttle: FrameThrottle<Frame>,
  signal: AbortSignal,
): Promise<void> {
  let url = target.url;
  let session: CdpSession | undefined;
  session = await connectCdp(pageSocketUrl(cdpPort, target.id), (method, params) => {
    if (method === 'Page.frameNavigated') {
      const navigated = FrameNavigated.safeParse(params);
      if (navigated.success && navigated.data.frame.parentId === undefined) url = navigated.data.frame.url;
      return;
    }
    if (method !== 'Page.screencastFrame') return;
    const frame = ScreencastFrame.safeParse(params);
    if (!frame.success) return;
    session?.send('Page.screencastFrameAck', { sessionId: frame.data.sessionId }).catch(() => undefined);
    if (frame.data.data.length > MAX_FRAME_DATA_BYTES) return;
    throttle.offer({ data: frame.data.data, meta: frameMeta(frame.data, url) });
  });
  try {
    await session.send('Page.enable');
    await session.send('Page.startScreencast', SCREENCAST);
    await Promise.race([session.closed, aborted(signal)]);
    if (signal.aborted) await session.send('Page.stopScreencast').catch(() => undefined);
  } finally {
    session.close();
  }
}

export async function runLive(opts: LiveOptions): Promise<Outcome> {
  const { host, userId, signal } = opts;
  const release = host.retain(userId);
  if (release === undefined) return notRunning();
  const throttle = createFrameThrottle<Frame>({
    intervalMs: opts.intervalMs ?? LIVE_FRAME_INTERVAL_MS,
    now: opts.now ?? Date.now,
    schedule: (run, ms) => {
      const timer = setTimeout(run, ms);
      return () => clearTimeout(timer);
    },
    emit: (frame) => {
      if (!signal.aborted) opts.sendFrame(frame.data, frame.meta);
    },
  });
  const watched = watchedBy(host);
  let watching: string | undefined;
  try {
    while (!signal.aborted) {
      const cdpPort = cdpPortOf(host, userId);
      if (cdpPort === undefined) return notRunning();
      const target = await activePage(cdpPort).catch(() => undefined);
      if (target === undefined) {
        await pause(TARGET_RETRY_MS, signal);
        continue;
      }
      watching = target.id;
      watched.set(userId, target.id);
      await watchTarget(cdpPort, target, throttle, signal).catch(() => pause(TARGET_RETRY_MS, signal));
    }
    return success(null);
  } finally {
    if (watching !== undefined && watched.get(userId) === watching) watched.delete(userId);
    throttle.stop();
    release();
  }
}

async function dispatchInput(session: CdpSession, event: BrowserInputEvent): Promise<void> {
  switch (event.type) {
    case 'click': {
      const at = { x: event.x, y: event.y };
      await session.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...at });
      await session.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...at, button: 'left', clickCount: 1 });
      await session.send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...at, button: 'left', clickCount: 1 });
      return;
    }
    case 'scroll':
      await session.send('Input.dispatchMouseEvent', {
        type: 'mouseWheel',
        x: event.x ?? 0,
        y: event.y ?? 0,
        deltaX: event.dx,
        deltaY: event.dy,
      });
      return;
    case 'key': {
      const { text, ...key } = KEYS[event.key];
      const common = { key: event.key, code: key.code, windowsVirtualKeyCode: key.keyCode };
      await session.send('Input.dispatchKeyEvent', {
        type: 'keyDown',
        ...common,
        ...(text === undefined ? {} : { text }),
      });
      await session.send('Input.dispatchKeyEvent', { type: 'keyUp', ...common });
      return;
    }
    case 'text':
      await session.send('Input.insertText', { text: event.text });
      return;
  }
}

export async function sendInput(host: BrowserHost, userId: string, event: BrowserInputEvent): Promise<Outcome> {
  const release = host.retain(userId);
  if (release === undefined) return notRunning();
  try {
    const cdpPort = cdpPortOf(host, userId);
    if (cdpPort === undefined) return notRunning();
    const targetId = watchedBy(host).get(userId) ?? (await activePage(cdpPort).catch(() => undefined))?.id;
    if (targetId === undefined) return notRunning();
    const session = await connectCdp(pageSocketUrl(cdpPort, targetId), () => undefined);
    try {
      await dispatchInput(session, event);
    } finally {
      session.close();
    }
    return success(null);
  } catch {
    return failure('browser_input_failed', 'Browser input could not be delivered');
  } finally {
    release();
  }
}
