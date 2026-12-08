export interface ReconnectPolicy {
  minMs: number;
  maxMs: number;
}

export const DEFAULT_RECONNECT: ReconnectPolicy = { minMs: 1000, maxMs: 60_000 };

export function backoffDelay(attempt: number, policy: ReconnectPolicy, random: () => number): number {
  const base = Math.min(policy.maxMs, policy.minMs * 2 ** attempt);
  const jittered = base * (0.8 + 0.4 * random());
  return Math.round(Math.min(policy.maxMs, Math.max(policy.minMs, jittered)));
}

export function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve();
    const timer = setTimeout(done, ms);
    function done(): void {
      clearTimeout(timer);
      signal.removeEventListener('abort', done);
      resolve();
    }
    signal.addEventListener('abort', done, { once: true });
  });
}
