import { ApiError } from '@hector/client/api';
import {
  isTransientClose,
  LiveClose,
  type LiveFrame,
  liveSocketUrl,
  measuredFps,
  parseLiveMessage,
  recordFrame,
} from '@hector/client/browser-live';
import type { BrowserInputEvent } from '@hector/protocol';
import { useCallback, useEffect, useRef, useState } from 'react';
import { liveSocketTarget } from '../../app-context';

const RECONNECT_DELAY_MS = 600;
const FPS_TICK_MS = 1000;

// React Native's WebSocket takes request headers as a third argument, which the DOM typings don't declare.
type HeaderSocket = new (url: string, protocols: null, options: { headers: Record<string, string> }) => WebSocket;

export type LiveClosed = { code: number; reason: string };

export interface BrowserLiveState {
  phase: 'connecting' | 'live' | 'closed';
  frame: LiveFrame | null;
  fps: number | null;
  closed: LiveClosed | null;
  inputError: string | null;
}

const INITIAL: BrowserLiveState = { phase: 'connecting', frame: null, fps: null, closed: null, inputError: null };

function openSocket(url: string, headers: Record<string, string> | null): WebSocket {
  if (headers === null) {
    return new WebSocket(url);
  }
  const Native = WebSocket as unknown as HeaderSocket;
  return new Native(url, null, { headers });
}

function failureOf(error: unknown): LiveClosed {
  if (error instanceof ApiError && error.status === 401) {
    return { code: LiveClose.sessionExpired, reason: 'session_expired' };
  }
  return { code: 1006, reason: 'unreachable' };
}

export interface BrowserLive {
  state: BrowserLiveState;
  send: (event: BrowserInputEvent) => void;
  reconnect: () => void;
}

export function useBrowserLive(runnerId: string | null): BrowserLive {
  const [state, setState] = useState<BrowserLiveState>(INITIAL);
  const [attempt, setAttempt] = useState(0);
  const socketRef = useRef<WebSocket | null>(null);
  const timesRef = useRef<number[]>([]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: a new attempt re-runs the effect to reconnect.
  useEffect(() => {
    if (runnerId === null) {
      return;
    }
    let stopped = false;
    let retried = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    timesRef.current = [];
    setState(INITIAL);

    const close = (closed: LiveClosed): void => {
      setState((current) => ({ ...current, phase: 'closed', closed }));
    };

    const connect = (): void => {
      setState((current) => ({ ...current, phase: 'connecting', closed: null }));
      liveSocketTarget().then(
        (target) => {
          if (stopped) {
            return;
          }
          const socket = openSocket(liveSocketUrl(target.base, runnerId), target.headers);
          socketRef.current = socket;
          socket.onmessage = (event: MessageEvent) => {
            const message = parseLiveMessage(event.data);
            if (message === null || stopped) {
              return;
            }
            if (message.type === 'input-error') {
              setState((current) => ({ ...current, inputError: message.code }));
              return;
            }
            retried = false;
            const now = Date.now();
            timesRef.current = recordFrame(timesRef.current, now);
            const fps = measuredFps(timesRef.current, now);
            setState((current) => ({ ...current, phase: 'live', frame: message, fps, closed: null }));
          };
          socket.onclose = (event: CloseEvent) => {
            if (stopped || socketRef.current !== socket) {
              return;
            }
            socketRef.current = null;
            if (!retried && isTransientClose(event.code, event.reason)) {
              retried = true;
              timer = setTimeout(connect, RECONNECT_DELAY_MS);
              return;
            }
            close({ code: event.code, reason: event.reason });
          };
        },
        (error: unknown) => {
          if (!stopped) {
            close(failureOf(error));
          }
        },
      );
    };

    connect();
    const tick = setInterval(() => {
      const fps = measuredFps(timesRef.current, Date.now());
      setState((current) => (current.fps === fps ? current : { ...current, fps }));
    }, FPS_TICK_MS);

    return () => {
      stopped = true;
      clearTimeout(timer);
      clearInterval(tick);
      const socket = socketRef.current;
      socketRef.current = null;
      socket?.close(1000, 'done');
    };
  }, [runnerId, attempt]);

  const send = useCallback((event: BrowserInputEvent): void => {
    const socket = socketRef.current;
    if (socket !== null && socket.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify({ type: 'input', event }));
    }
  }, []);

  const reconnect = useCallback((): void => setAttempt((current) => current + 1), []);

  return { state, send, reconnect };
}
