import { type BrowserInputEvent, BrowserKey, BrowserLiveServerMessage } from '@hector/protocol';
import { isSignedOutError } from './api';

export const LiveClose = { ended: 1000, badMessage: 4400, sessionExpired: 4401, failed: 4502 } as const;

const TRANSIENT_CODES = new Set([1001, 1006, 1011, 1012, 1013]);
const FINAL_FAILURES = new Set(['browser_not_running', 'not_found', 'forbidden']);
const MAX_DELTA = 10_000;
const FPS_WINDOW_MS = 4000;

export type LiveFrame = Extract<BrowserLiveServerMessage, { type: 'frame' }>;
export type Size = { width: number; height: number };
export type Point = { x: number; y: number };
export type Letterbox = { x: number; y: number; width: number; height: number; scale: number };
export type FrameSize = { w: number; h: number };

const NO_PAN: Point = { x: 0, y: 0 };

export function liveSocketUrl(base: string, runnerId: string): string {
  const root = base.endsWith('/') ? base.slice(0, -1) : base;
  const ws = root.replace(/^http(s?):\/\//i, (_match, secure: string) => `ws${secure.toLowerCase()}://`);
  return `${ws}/api/v1/runners/${encodeURIComponent(runnerId)}/browser/live`;
}

export type LiveSessionCheck = 'open' | 'cancelled' | { code: number; reason: string };

export async function checkLiveSession(
  ensureSession: () => Promise<unknown>,
  isCancelled: () => boolean,
): Promise<LiveSessionCheck> {
  try {
    await ensureSession();
  } catch (error) {
    if (isCancelled()) {
      return 'cancelled';
    }
    return isSignedOutError(error)
      ? { code: LiveClose.sessionExpired, reason: 'session_expired' }
      : { code: LiveClose.failed, reason: 'session_check_failed' };
  }
  return isCancelled() ? 'cancelled' : 'open';
}

export function parseLiveMessage(data: unknown): BrowserLiveServerMessage | null {
  if (typeof data !== 'string') {
    return null;
  }
  try {
    const parsed = BrowserLiveServerMessage.safeParse(JSON.parse(data));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export function isTransientClose(code: number, reason: string): boolean {
  if (TRANSIENT_CODES.has(code)) {
    return true;
  }
  return code === LiveClose.failed && !FINAL_FAILURES.has(reason);
}

export type CloseKind = 'ended' | 'idle' | 'expired' | 'failed';

export function closeKind(code: number, reason: string): CloseKind {
  if (code === LiveClose.ended) {
    return 'ended';
  }
  if (code === LiveClose.failed && reason === 'browser_not_running') {
    return 'idle';
  }
  if (code === LiveClose.sessionExpired) {
    return 'expired';
  }
  return 'failed';
}

export function closeText(code: number, reason: string, watching: boolean): string {
  const kind = closeKind(code, reason);
  if (kind === 'ended') {
    return 'ended';
  }
  if (kind === 'idle') {
    return watching ? 'browser idle' : 'browser not running';
  }
  if (kind === 'expired') {
    return 'session expired';
  }
  const detail = reason.length > 0 ? reason.replace(/_/g, ' ') : 'disconnected';
  return `${detail} · ${code}`;
}

export function letterbox(view: Size, frame: FrameSize): Letterbox {
  if (view.width <= 0 || view.height <= 0 || frame.w <= 0 || frame.h <= 0) {
    return { x: 0, y: 0, width: 0, height: 0, scale: 0 };
  }
  const scale = Math.min(view.width / frame.w, view.height / frame.h);
  const width = frame.w * scale;
  const height = frame.h * scale;
  return { x: (view.width - width) / 2, y: (view.height - height) / 2, width, height, scale };
}

export function actualZoom(view: Size, frame: FrameSize): number {
  const fit = letterbox(view, frame).scale;
  return fit === 0 ? 1 : Math.max(1, 1 / fit);
}

function clampAxis(view: number, content: number, pan: number): number {
  const limit = Math.max(0, (content - view) / 2);
  return Math.max(-limit, Math.min(limit, pan));
}

export function clampPan(view: Size, frame: FrameSize, zoom: number, pan: Point): Point {
  const scale = letterbox(view, frame).scale * Math.max(1, zoom);
  return {
    x: clampAxis(view.width, frame.w * scale, pan.x),
    y: clampAxis(view.height, frame.h * scale, pan.y),
  };
}

export function frameBox(view: Size, frame: FrameSize, zoom = 1, pan: Point = NO_PAN): Letterbox {
  const fit = letterbox(view, frame);
  if (fit.scale === 0) {
    return fit;
  }
  const scale = fit.scale * Math.max(1, zoom);
  const width = frame.w * scale;
  const height = frame.h * scale;
  const offset = clampPan(view, frame, zoom, pan);
  return {
    x: (view.width - width) / 2 + offset.x,
    y: (view.height - height) / 2 + offset.y,
    width,
    height,
    scale,
  };
}

export function toPagePoint(point: Point, view: Size, frame: FrameSize, zoom = 1, pan: Point = NO_PAN): Point | null {
  const box = frameBox(view, frame, zoom, pan);
  if (box.scale === 0) {
    return null;
  }
  const x = (point.x - box.x) / box.scale;
  const y = (point.y - box.y) / box.scale;
  if (x < 0 || y < 0 || x > frame.w || y > frame.h) {
    return null;
  }
  return { x: Math.min(Math.round(x), frame.w - 1), y: Math.min(Math.round(y), frame.h - 1) };
}

function clampDelta(value: number): number {
  return Math.max(-MAX_DELTA, Math.min(MAX_DELTA, Math.round(value)));
}

export function scrollEvent(dx: number, dy: number, at: Point | null): BrowserInputEvent | null {
  const event = { type: 'scroll' as const, dx: clampDelta(dx), dy: clampDelta(dy) };
  if (event.dx === 0 && event.dy === 0) {
    return null;
  }
  return at === null ? event : { ...event, x: at.x, y: at.y };
}

const KEY_ALIASES: Record<string, BrowserKey> = {
  Esc: 'Escape',
  Up: 'ArrowUp',
  Down: 'ArrowDown',
  Left: 'ArrowLeft',
  Right: 'ArrowRight',
};

function isControl(char: string): boolean {
  const code = char.codePointAt(0) ?? 0;
  return code < 0x20 || code === 0x7f;
}

export function keyEvent(key: string, modified: boolean): BrowserInputEvent | null {
  const named = BrowserKey.safeParse(KEY_ALIASES[key] ?? key);
  if (named.success) {
    return { type: 'key', key: named.data };
  }
  if (!modified && [...key].length === 1 && !isControl(key)) {
    return { type: 'text', text: key };
  }
  return null;
}

export function textEvent(text: string): BrowserInputEvent | null {
  return text.length === 0 ? null : { type: 'text', text: text.slice(0, 1000) };
}

export function recordFrame(times: number[], now: number): number[] {
  return [...times.filter((time) => now - time <= FPS_WINDOW_MS), now];
}

export function measuredFps(times: number[], now: number): number | null {
  const recent = times.filter((time) => now - time <= FPS_WINDOW_MS);
  const first = recent[0];
  if (recent.length < 2 || first === undefined || now <= first) {
    return null;
  }
  return ((recent.length - 1) * 1000) / (now - first);
}

export function fpsLabel(fps: number | null): string {
  if (fps === null) {
    return '– fps';
  }
  return fps >= 1 ? `${Math.round(fps)} fps` : `${fps.toFixed(1)} fps`;
}

export interface StatusParts {
  runnerName: string;
  frame: { w: number; h: number } | null;
  fps: number | null;
}

export function liveStatus({ runnerName, frame, fps }: StatusParts): string {
  const parts = ['live', runnerName];
  if (frame !== null) {
    parts.push(`${frame.w}×${frame.h}`, fps === null ? 'still' : fpsLabel(fps));
  }
  return parts.join(' · ');
}

export function frameUri(frame: LiveFrame): string {
  return `data:image/jpeg;base64,${frame.data}`;
}
