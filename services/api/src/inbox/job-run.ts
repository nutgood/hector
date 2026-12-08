import { HttpError } from '@hector/core';
import { eq, inboxItems, messages, threads, users, withUser } from '@hector/db';
import {
  buildChain,
  finalizeTurn,
  loadTurnTools,
  markTurnCrashed,
  runTurn,
  type TurnOutcome,
  usableChain,
} from '../chat/engine';
import { loadProviderConfigs } from '../chat/providers';
import type { Deps } from '../deps';
import type { UserContext } from '../http/env';
import { chainFromSettings } from '../routes/models';
import type { BackgroundTurn } from '../tools/registry';
import type { ClaimedJob } from './scheduler';

const FAILED_RUN_BODY = "This run didn't finish. Open the thread for details.";
const NO_MODEL_ERROR = 'No model configured';

interface JobThread {
  threadId: string;
  assistantId: string;
  settings: Record<string, unknown>;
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
    return { threadId: thread.id, assistantId: assistant.id, settings: userRows[0]?.settings ?? {} };
  });
}

async function runJobTurn(
  deps: Deps,
  user: UserContext,
  prompt: string,
  started: JobThread,
  background: BackgroundTurn,
): Promise<TurnOutcome> {
  const providers = await loadProviderConfigs(deps, user);
  const chain = usableChain(buildChain(null, chainFromSettings(started.settings)), providers);
  const args = { threadId: started.threadId, assistantId: started.assistantId, setTitle: null };
  if (chain.length === 0) {
    const outcome: TurnOutcome = { content: '', model: null, usage: null, status: 'error', error: NO_MODEL_ERROR };
    await finalizeTurn(deps, user, args, outcome);
    return outcome;
  }
  const tools = await loadTurnTools(deps, user, {
    runner: { runnerId: null, cwd: null },
    bypassApprovals: started.settings.bypassApprovals === true,
    background,
  });
  return runTurn({
    deps,
    auth: user,
    ...args,
    chain,
    providers,
    history: [{ role: 'user', content: prompt, attachments: [] }],
    query: prompt,
    signal: new AbortController().signal,
    emit: () => undefined,
    tools,
  });
}

function finalText(outcome: TurnOutcome): string {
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
  await withUser(deps.db.app, user, (tx) =>
    tx.insert(inboxItems).values({
      userId: user.userId,
      kind: 'job',
      title: completed ? job.title : `'${job.title}' failed`,
      body,
      priority: 'normal',
      jobId: job.id,
      threadId,
    }),
  );
}

export async function runCronJob(deps: Deps, job: ClaimedJob): Promise<void> {
  const user: UserContext = { userId: job.userId, role: job.role };
  const prompt = job.prompt ?? job.title;
  const started = await startJobThread(deps, user, job, prompt);
  const background: BackgroundTurn = { itemKind: 'job', jobId: job.id, posted: 0 };
  let outcome: TurnOutcome | null = null;
  try {
    outcome = await runJobTurn(deps, user, prompt, started, background);
  } catch (err) {
    await markTurnCrashed({ deps, auth: user, threadId: started.threadId, assistantId: started.assistantId, err });
  }
  await postJobResult(deps, user, job, started.threadId, outcome);
}
