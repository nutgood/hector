import type { ToolLoopStopReason } from '@hector/agent-core';
import { HttpError } from '@hector/core';
import { eq, messages, pursuits, threads, users, withUser } from '@hector/db';
import type { Role } from '@hector/protocol';
import { resolveChain } from '../chat/chain';
import {
  finalizeTurn,
  loadTurnTools,
  markTurnCrashed,
  runTurn,
  type TurnOutcome,
  type TurnTools,
} from '../chat/engine';
import { loadProviderConfigs } from '../chat/providers';
import type { Deps } from '../deps';
import type { UserContext } from '../http/env';
import { finalText } from '../inbox/job-run';
import { chainFromSettings } from '../routes/models';
import { readDefaultModelChain } from '../settings/instance';
import { jobTools } from '../tools/jobs';
import { findUsableRunner } from '../tools/runner-access';
import { FAILED_PURSUIT_TEXT, finishPursuit, type PursuitEnd } from './deliverable';
import {
  isOwnPersonalRunner,
  type PursuitInstanceSettings,
  pursuitSettingsFrom,
  readPursuitInstanceSettings,
} from './settings';
import { pursuitTools } from './tools';

export type ClaimedPursuit = typeof pursuits.$inferSelect & { role: Role };

export interface PursuitRunOptions {
  pollMs?: number;
}

const STOP_POLL_MS = 5000;
const MINUTE_MS = 60 * 1000;
const NO_MODEL_ERROR = 'No model configured';
const CRASHED_ERROR = 'Pursuit crashed';
const JOB_TOOL_NAMES = new Set(jobTools.map((tool) => tool.spec.name));

const WRAP_UP_PROMPT = [
  'This Pursuit has reached its limit and tools are now off.',
  'Write up what you have for the user: the first line is a one-line summary of what you did,',
  'then what you found and what is left undone.',
].join(' ');

function pursuitSystem(pursuit: ClaimedPursuit): string {
  return [
    '## Pursuit',
    'You are running a Pursuit: a background project you started on your own for this user, who is not watching.',
    'Work toward the goal with the tools you have and finish with something useful the user can look at.',
    'Prefer a small finished deliverable over sprawling exploration; stop once you have something worth handing over.',
    'Save the files you make in your workspace and attach the ones the user should get with pursuit_attach.',
    'End with a write-up for the user: its first line is a one-line summary of what you did,',
    'then what you found, with the details that matter.',
    `Title: ${pursuit.title}`,
    `Why you started it: ${pursuit.why}`,
  ].join('\n');
}

interface StartedPursuit {
  threadId: string;
  assistantId: string;
  settings: Record<string, unknown>;
  instance: PursuitInstanceSettings;
  instanceDefault: string[];
}

async function startPursuitThread(deps: Deps, user: UserContext, pursuit: ClaimedPursuit): Promise<StartedPursuit> {
  return withUser(deps.db.app, user, async (tx) => {
    const userRows = await tx
      .select({ settings: users.settings })
      .from(users)
      .where(eq(users.id, user.userId))
      .limit(1);
    const threadRows = await tx
      .insert(threads)
      .values({ userId: user.userId, title: pursuit.title })
      .returning({ id: threads.id });
    const thread = threadRows[0];
    if (thread === undefined) throw new HttpError(500, 'internal', 'Thread insert returned no row');
    await tx
      .insert(messages)
      .values({ threadId: thread.id, userId: user.userId, role: 'user', content: pursuit.goal, status: 'complete' });
    const assistantRows = await tx
      .insert(messages)
      .values({ threadId: thread.id, userId: user.userId, role: 'assistant', content: '', status: 'streaming' })
      .returning({ id: messages.id });
    const assistant = assistantRows[0];
    if (assistant === undefined) throw new HttpError(500, 'internal', 'Message insert returned no row');
    await tx.update(pursuits).set({ threadId: thread.id }).where(eq(pursuits.id, pursuit.id));
    return {
      threadId: thread.id,
      assistantId: assistant.id,
      settings: userRows[0]?.settings ?? {},
      instance: await readPursuitInstanceSettings(tx),
      instanceDefault: await readDefaultModelChain(tx),
    };
  });
}

interface BoundRunner {
  runnerId: string | null;
  sandbox: boolean;
}

async function chooseRunner(
  deps: Deps,
  user: UserContext,
  threadId: string,
  settings: Record<string, unknown>,
): Promise<BoundRunner> {
  const choice = pursuitSettingsFrom(settings).pursuitRunner;
  if (
    choice !== 'sandbox' &&
    (await withUser(deps.db.app, user, (tx) => isOwnPersonalRunner(tx, user.userId, choice)))
  ) {
    return { runnerId: choice, sandbox: false };
  }
  if (deps.sandbox === undefined) return { runnerId: null, sandbox: false };
  return { runnerId: await deps.sandbox.bind({ ownerId: user.userId, threadId }), sandbox: true };
}

async function bindRunner(
  deps: Deps,
  user: UserContext,
  pursuitId: string,
  threadId: string,
  settings: Record<string, unknown>,
): Promise<BoundRunner> {
  const bound = await chooseRunner(deps, user, threadId, settings);
  if (bound.runnerId !== null) {
    const runnerId = bound.runnerId;
    await withUser(deps.db.app, user, async (tx) => {
      await tx.update(threads).set({ runnerId }).where(eq(threads.id, threadId));
      await tx.update(pursuits).set({ runnerId }).where(eq(pursuits.id, pursuitId));
    });
  }
  return bound;
}

interface PursuitWatch {
  stop: AbortController;
  limit: AbortController;
  close(): void;
}

function watchPursuit(
  deps: Deps,
  user: UserContext,
  pursuitId: string,
  deadlineMs: number,
  pollMs: number,
): PursuitWatch {
  const stop = new AbortController();
  const limit = new AbortController();
  let checking = false;
  const check = async (): Promise<void> => {
    if (checking) return;
    checking = true;
    try {
      if (deps.clock.now().getTime() >= deadlineMs) limit.abort();
      const rows = await withUser(deps.db.app, user, (tx) =>
        tx
          .select({ status: pursuits.status, stopRequestedAt: pursuits.stopRequestedAt })
          .from(pursuits)
          .where(eq(pursuits.id, pursuitId))
          .limit(1),
      );
      const row = rows[0];
      if (row === undefined || row.status !== 'running' || row.stopRequestedAt !== null) stop.abort();
    } catch (err) {
      deps.logger.warn({ err, pursuitId }, 'pursuit stop check failed');
    } finally {
      checking = false;
    }
  };
  const timer = setInterval(() => void check(), pollMs);
  return { stop, limit, close: () => clearInterval(timer) };
}

async function loadPursuitTools(
  deps: Deps,
  user: UserContext,
  pursuit: ClaimedPursuit,
  started: StartedPursuit,
  runnerId: string | null,
): Promise<TurnTools> {
  const tools = await loadTurnTools(deps, user, {
    runner: { runnerId, cwd: null },
    bypassApprovals: started.settings.bypassApprovals === true,
    background: null,
    tainted: pursuit.createdTainted,
  });
  const runner = runnerId === null ? null : await findUsableRunner(deps, user, runnerId);
  return {
    ...tools,
    definitions: [
      ...tools.definitions.filter((tool) => !JOB_TOOL_NAMES.has(tool.spec.name)),
      ...pursuitTools({ pursuitId: pursuit.id, depth: pursuit.depth, runner }),
    ],
  };
}

function deadlineOf(deps: Deps, pursuit: ClaimedPursuit, instance: PursuitInstanceSettings): number {
  if (pursuit.deadlineAt !== null) return pursuit.deadlineAt.getTime();
  return (pursuit.startedAt ?? deps.clock.now()).getTime() + instance.maxMinutes * MINUTE_MS;
}

function endOf(outcome: TurnOutcome, watch: PursuitWatch): PursuitEnd {
  if (watch.stop.signal.aborted) return 'stopped';
  return outcome.status === 'complete' ? 'done' : 'failed';
}

async function runPursuitTurn(
  deps: Deps,
  user: UserContext,
  pursuit: ClaimedPursuit,
  started: StartedPursuit,
  runnerId: string | null,
  watch: PursuitWatch,
): Promise<TurnOutcome> {
  const providers = await loadProviderConfigs(deps, user);
  const chosen = pursuitSettingsFrom(started.settings).pursuitModel ?? chainFromSettings(started.settings);
  const chain = resolveChain(null, chosen, started.instanceDefault, providers);
  const args = { threadId: started.threadId, assistantId: started.assistantId, setTitle: null };
  if (chain.length === 0) {
    const outcome: TurnOutcome = { content: '', model: null, usage: null, status: 'error', error: NO_MODEL_ERROR };
    await finalizeTurn(deps, user, args, outcome);
    return outcome;
  }
  const wrapUpAfter = (stopReason: ToolLoopStopReason): AbortSignal | null => {
    if (watch.stop.signal.aborted) return null;
    const limited = stopReason === 'max-steps' || (stopReason === 'aborted' && watch.limit.signal.aborted);
    return limited ? watch.stop.signal : null;
  };
  return runTurn({
    deps,
    auth: user,
    ...args,
    chain,
    providers,
    history: [{ role: 'user', content: pursuit.goal, attachments: [] }],
    query: pursuit.goal,
    signal: AbortSignal.any([watch.stop.signal, watch.limit.signal]),
    emit: () => undefined,
    tools: await loadPursuitTools(deps, user, pursuit, started, runnerId),
    systemSuffix: pursuitSystem(pursuit),
    maxSteps: started.instance.maxSteps,
    wrapUp: { prompt: WRAP_UP_PROMPT, signalAfter: wrapUpAfter },
  });
}

export async function stopSandboxPod(deps: Deps, runnerId: string): Promise<void> {
  try {
    await deps.sandbox?.stopPod(runnerId);
  } catch (err) {
    deps.logger.warn({ err, runnerId }, 'pursuit sandbox pod could not be stopped; the reaper will retry');
  }
}

export function pursuitUser(pursuit: ClaimedPursuit): UserContext {
  return { userId: pursuit.userId, role: pursuit.role };
}

export async function runPursuit(deps: Deps, pursuit: ClaimedPursuit, options: PursuitRunOptions = {}): Promise<void> {
  const user = pursuitUser(pursuit);
  let started: StartedPursuit | null = null;
  let bound: BoundRunner = { runnerId: null, sandbox: false };
  let watch: PursuitWatch | null = null;
  try {
    started = await startPursuitThread(deps, user, pursuit);
    watch = watchPursuit(
      deps,
      user,
      pursuit.id,
      deadlineOf(deps, pursuit, started.instance),
      options.pollMs ?? STOP_POLL_MS,
    );
    bound = await bindRunner(deps, user, pursuit.id, started.threadId, started.settings);
    const outcome = await runPursuitTurn(deps, user, pursuit, started, bound.runnerId, watch);
    const end = endOf(outcome, watch);
    await finishPursuit(
      deps,
      user,
      { id: pursuit.id, title: pursuit.title, why: pursuit.why },
      {
        end,
        finalText: end === 'failed' ? FAILED_PURSUIT_TEXT : finalText(outcome),
        assistantId: started.assistantId,
        steps: outcome.steps ?? 0,
        usage: { inputTokens: outcome.spent?.inputTokens ?? 0, outputTokens: outcome.spent?.outputTokens ?? 0 },
        model: outcome.model,
        error: end === 'failed' ? (outcome.error ?? CRASHED_ERROR) : null,
      },
    );
  } catch (err) {
    deps.logger.error({ err, pursuitId: pursuit.id, userId: pursuit.userId }, 'pursuit run failed');
    if (started !== null) {
      await markTurnCrashed({ deps, auth: user, threadId: started.threadId, assistantId: started.assistantId, err });
    }
    await failPursuit(deps, pursuit, started?.assistantId ?? null);
  } finally {
    watch?.close();
    if (bound.sandbox && bound.runnerId !== null) await stopSandboxPod(deps, bound.runnerId);
  }
}

export async function failPursuit(deps: Deps, pursuit: ClaimedPursuit, assistantId: string | null): Promise<void> {
  try {
    await finishPursuit(
      deps,
      pursuitUser(pursuit),
      { id: pursuit.id, title: pursuit.title, why: pursuit.why },
      {
        end: 'failed',
        finalText: FAILED_PURSUIT_TEXT,
        assistantId,
        steps: pursuit.steps,
        usage: { inputTokens: pursuit.usage.inputTokens, outputTokens: pursuit.usage.outputTokens },
        model: pursuit.model,
        error: CRASHED_ERROR,
      },
    );
  } catch (err) {
    deps.logger.error({ err, pursuitId: pursuit.id }, 'pursuit failure write failed');
  }
}
