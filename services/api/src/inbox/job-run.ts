import { HttpError } from '@hector/core';
import { eq, inboxItems, messages, threads, users, withUser } from '@hector/db';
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
import { chainFromSettings } from '../routes/models';
import { loadToolSettings, readDefaultModelChain } from '../settings/instance';
import { backgroundTools } from '../tools/jobs';
import { memoryTools } from '../tools/memory';
import { pursuitToolsFor } from '../tools/pursuits';
import type { BackgroundTurn } from '../tools/registry';
import { deliverNewItem } from './dispatch';
import type { ClaimedJob } from './scheduler';

const FAILED_RUN_BODY = "This run didn't finish. Open the thread for details.";
const NO_MODEL_ERROR = 'No model configured';

interface JobThread {
  threadId: string;
  assistantId: string;
  settings: Record<string, unknown>;
  instanceDefault: string[];
}

async function startJobThread(deps: Deps, user: UserContext, job: ClaimedJob, prompt: string): Promise<JobThread> {
  return withUser(deps.db.app, user, async (tx) => {
    const userRows = await tx
      .select({ settings: users.settings })
      .from(users)
      .where(eq(users.id, user.userId))
      .limit(1);
    const threadRows = await tx
      .insert(threads)
      .values({ userId: user.userId, title: job.title })
      .returning({ id: threads.id });
    const thread = threadRows[0];
    if (thread === undefined) throw new HttpError(500, 'internal', 'Thread insert returned no row');
    await tx
      .insert(messages)
      .values({ threadId: thread.id, userId: user.userId, role: 'user', content: prompt, status: 'complete' });
    const assistantRows = await tx
      .insert(messages)
      .values({ threadId: thread.id, userId: user.userId, role: 'assistant', content: '', status: 'streaming' })
      .returning({ id: messages.id });
    const assistant = assistantRows[0];
    if (assistant === undefined) throw new HttpError(500, 'internal', 'Message insert returned no row');
    return {
      threadId: thread.id,
      assistantId: assistant.id,
      settings: userRows[0]?.settings ?? {},
      instanceDefault: await readDefaultModelChain(tx),
    };
  });
}

export interface JobTurn {
  prompt: string;
  query: string;
  loadTools(settings: Record<string, unknown>): Promise<TurnTools>;
}

export interface JobTurnResult {
  threadId: string;
  outcome: TurnOutcome | null;
}

export function jobUser(job: ClaimedJob): UserContext {
  return { userId: job.userId, role: job.role };
}

export async function scopedTools(
  deps: Deps,
  user: UserContext,
  names: string[],
  background: BackgroundTurn | null,
): Promise<TurnTools> {
  const { toolPolicy } = await loadToolSettings(deps, user);
  const definitions = [...memoryTools, ...backgroundTools, ...pursuitToolsFor(background)].filter((tool) =>
    names.includes(tool.spec.name),
  );
  return { definitions, toolPolicy, bypassApprovals: false, background, tainted: false };
}

async function runJobTurn(deps: Deps, user: UserContext, started: JobThread, turn: JobTurn): Promise<TurnOutcome> {
  const providers = await loadProviderConfigs(deps, user);
  const chain = resolveChain(null, chainFromSettings(started.settings), started.instanceDefault, providers);
  const args = { threadId: started.threadId, assistantId: started.assistantId, setTitle: null };
  if (chain.length === 0) {
    const outcome: TurnOutcome = { content: '', model: null, usage: null, status: 'error', error: NO_MODEL_ERROR };
    await finalizeTurn(deps, user, args, outcome);
    return outcome;
  }
  return runTurn({
    deps,
    auth: user,
    ...args,
    chain,
    providers,
    history: [{ role: 'user', content: turn.prompt, attachments: [] }],
    query: turn.query,
    signal: new AbortController().signal,
    emit: () => undefined,
    tools: await turn.loadTools(started.settings),
  });
}

export async function runBackgroundTurn(deps: Deps, job: ClaimedJob, turn: JobTurn): Promise<JobTurnResult> {
  const user = jobUser(job);
  const started = await startJobThread(deps, user, job, turn.prompt);
  try {
    return { threadId: started.threadId, outcome: await runJobTurn(deps, user, started, turn) };
  } catch (err) {
    await markTurnCrashed({ deps, auth: user, threadId: started.threadId, assistantId: started.assistantId, err });
    return { threadId: started.threadId, outcome: null };
  }
}

export async function discardThread(deps: Deps, user: UserContext, threadId: string): Promise<void> {
  await withUser(deps.db.app, user, (tx) => tx.delete(threads).where(eq(threads.id, threadId)));
}

export function finalText(outcome: TurnOutcome): string {
  const parts = outcome.parts ?? [];
  let tail = '';
  for (const part of parts) {
    tail = part.type === 'text' ? tail + part.text : '';
  }
  return (tail.trim() === '' ? outcome.content : tail).trim();
}

async function postJobResult(
  deps: Deps,
  user: UserContext,
  job: ClaimedJob,
  threadId: string,
  outcome: TurnOutcome | null,
): Promise<void> {
  const completed = outcome?.status === 'complete';
  if (completed && job.silent) return;
  const body = completed && outcome !== null ? finalText(outcome) : FAILED_RUN_BODY;
  const rows = await withUser(deps.db.app, user, (tx) =>
    tx
      .insert(inboxItems)
      .values({
        userId: user.userId,
        kind: 'job',
        title: completed ? job.title : `'${job.title}' failed`,
        body,
        priority: 'normal',
        jobId: job.id,
        threadId,
      })
      .returning({ id: inboxItems.id }),
  );
  for (const row of rows) await deliverNewItem(deps, user, row.id);
}

export async function runCronJob(deps: Deps, job: ClaimedJob): Promise<void> {
  const user = jobUser(job);
  const prompt = job.prompt ?? job.title;
  const background: BackgroundTurn = { itemKind: 'job', jobId: job.id, posted: 0 };
  const { threadId, outcome } = await runBackgroundTurn(deps, job, {
    prompt,
    query: prompt,
    loadTools: (settings) =>
      loadTurnTools(deps, user, {
        runner: { runnerId: null, cwd: null },
        bypassApprovals: settings.bypassApprovals === true,
        background,
        tainted: job.createdTainted,
      }),
  });
  await postJobResult(deps, user, job, threadId, outcome);
}
