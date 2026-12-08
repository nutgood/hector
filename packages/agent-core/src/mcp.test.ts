import { expect, test } from 'bun:test';
import { callRemoteMcpTool, type FetchLike, listRemoteMcpTools, McpTimeoutError, type RemoteMcpOptions } from './mcp';

const TIMEOUT_MS = 20;
const DEADLINE_MS = 50;

function stalledFetch(): { fetch: FetchLike; signals: AbortSignal[] } {
  const signals: AbortSignal[] = [];
  const fetch: FetchLike = (_input, init) => {
    if (init?.signal) signals.push(init.signal);
    return new Promise<Response>(() => undefined);
  };
  return { fetch, signals };
}

const cases: Record<string, (opts: RemoteMcpOptions) => Promise<unknown>> = {
  listRemoteMcpTools: (opts) => listRemoteMcpTools(opts),
  callRemoteMcpTool: (opts) => callRemoteMcpTool(opts, 'echo', {}),
};

for (const [name, run] of Object.entries(cases)) {
  test(`${name} rejects at the deadline when the server never answers the handshake`, async () => {
    const stalled = stalledFetch();
    const started = performance.now();
    const error = await run({ url: 'http://mcp.test/mcp', fetch: stalled.fetch, timeoutMs: TIMEOUT_MS }).catch(
      (err: unknown) => err,
    );
    expect(error).toBeInstanceOf(McpTimeoutError);
    expect(performance.now() - started).toBeLessThan(DEADLINE_MS);
    expect(stalled.signals.length).toBeGreaterThan(0);
    expect(stalled.signals.every((signal) => signal.aborted)).toBe(true);
  });
}
