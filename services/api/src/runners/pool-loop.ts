export const POOL_REFILL_TICK_MS = 10_000;
export const POOL_REFILL_DEBOUNCE_MS = 2_000;

export type PoolTimerScheduler = (fn: () => void, delayMs: number) => () => void;

export interface PacedRefillLoop {
  notify(): void;
  stop(): void;
}

export interface PacedRefillOptions {
  refill(): Promise<void>;
  onFail(err: unknown): void;
  tickMs?: number;
  debounceMs?: number;
  schedule?: PoolTimerScheduler;
}

const realTimer: PoolTimerScheduler = (fn, delayMs) => {
  const timer = setTimeout(fn, delayMs);
  return () => clearTimeout(timer);
};

export function startPacedRefillLoop(opts: PacedRefillOptions): PacedRefillLoop {
  const tickMs = opts.tickMs ?? POOL_REFILL_TICK_MS;
  const debounceMs = opts.debounceMs ?? POOL_REFILL_DEBOUNCE_MS;
  const schedule = opts.schedule ?? realTimer;
  let running = false;
  let stopped = false;
  let cancelDebounce: (() => void) | undefined;
  let cancelTick: (() => void) | undefined;
  const run = (): void => {
    if (stopped || running) return;
    running = true;
    void opts
      .refill()
      .catch(opts.onFail)
      .finally(() => {
        running = false;
      });
  };
  const tick = (): void => {
    if (stopped) return;
    if (cancelDebounce === undefined) run();
    cancelTick = schedule(tick, tickMs);
  };
  tick();
  return {
    notify() {
      if (stopped) return;
      cancelDebounce?.();
      cancelDebounce = schedule(() => {
        cancelDebounce = undefined;
        run();
      }, debounceMs);
    },
    stop() {
      stopped = true;
      cancelDebounce?.();
      cancelTick?.();
    },
  };
}
