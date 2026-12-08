import {
  and,
  asc,
  desc,
  eq,
  gte,
  inArray,
  inboxItems,
  isNull,
  memoryFiles,
  messages,
  type Tx,
  threads,
  withUser,
} from '@hector/db';
import { alwaysLoadedFiles } from '../chat/recall';
import type { Deps } from '../deps';
import type { BackgroundTurn } from '../tools/registry';
import { discardThread, jobUser, runBackgroundTurn, scopedTools } from './job-run';
import type { ClaimedJob } from './scheduler';

const HEARTBEAT_TOOLS = ['inbox_post', 'memory_read', 'memory_search', 'memory_write', 'pursuit_start'];
const INTERESTS_PATH = 'interests.md';
const INTERESTS_MAX_CHARS = 2000;
const LOOKBACK_MS = 24 * 60 * 60 * 1000;
const THREAD_LIMIT = 10;
const REPLY_MAX_CHARS = 500;
const MEMORY_FILE_LIMIT = 5;
const MEMORY_MAX_CHARS = 1000;
const INBOX_LIMIT = 20;

const INSTRUCTIONS = [
  'This is your periodic heartbeat. Nobody is waiting for a reply and your final text is not shown to anyone.',
  'Review the context below and decide whether anything deserves the user attention now: a follow-up, a reminder, a',
  'deadline, a connection between things. Use inbox_post for each one, at most 3. Post nothing rather than noise;',
  'most heartbeats should post nothing. Never repeat an open inbox item. Steer by the "More like" and "Less like"',
  'lines in personal/preferences.md.',
  'Also maintain personal/interests.md: a short markdown list of topics the user keeps returning to or said they are',
  'curious about, drawn from the threads below. Edit it with memory_write and keep it short.',
  'You may start a Pursuit with pursuit_start, at most one per heartbeat, only for something concretely useful to this',
  'user that is grounded in personal/interests.md, recent threads or household memory. Prefer doing nothing. Never',
  'start a Pursuit that needs external actions taken without the user.',
].join(' ');

function clip(text: string, max: number): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max)}…` : flat;
}

function section(heading: string, lines: string[]): string {
  return [`## ${heading}`, ...(lines.length === 0 ? ['(none)'] : lines)].join('\n');
}

const shownElsewhere = [...alwaysLoadedFiles, { scope: 'personal' as const, path: INTERESTS_PATH }];

async function interestsContent(tx: Tx, userId: string): Promise<string[]> {
  const rows = await tx
    .select({ content: memoryFiles.content })
    .from(memoryFiles)
    .where(
      and(eq(memoryFiles.scope, 'personal'), eq(memoryFiles.ownerId, userId), eq(memoryFiles.path, INTERESTS_PATH)),
    )
    .limit(1);
  const content = rows[0]?.content.trim() ?? '';
  return content === '' ? [] : [content.slice(0, INTERESTS_MAX_CHARS)];
}

async function recentMemory(tx: Tx, since: Date): Promise<string[]> {
  const rows = await tx
    .select({ scope: memoryFiles.scope, path: memoryFiles.path, content: memoryFiles.content })
    .from(memoryFiles)
    .where(gte(memoryFiles.updatedAt, since))
    .orderBy(desc(memoryFiles.updatedAt))
    .limit(MEMORY_FILE_LIMIT + shownElsewhere.length);
  return rows
    .filter((row) => !shownElsewhere.some((loc) => loc.scope === row.scope && loc.path === row.path))
    .slice(0, MEMORY_FILE_LIMIT)
    .map((row) => `[${row.scope}/${row.path}]\n${clip(row.content, MEMORY_MAX_CHARS)}`);
}

async function recentThreads(tx: Tx, since: Date): Promise<string[]> {
  const rows = await tx
    .select({ id: threads.id, title: threads.title })
    .from(threads)
    .where(gte(threads.updatedAt, since))
    .orderBy(desc(threads.updatedAt))
    .limit(THREAD_LIMIT);
  if (rows.length === 0) return [];
  const replies = await tx
    .selectDistinctOn([messages.threadId], { threadId: messages.threadId, content: messages.content })
    .from(messages)
    .where(
      and(
        inArray(
          messages.threadId,
          rows.map((row) => row.id),
        ),
        eq(messages.role, 'assistant'),
        eq(messages.status, 'complete'),
      ),
    )
    .orderBy(asc(messages.threadId), desc(messages.createdAt));
  return rows.map((row) => {
    const reply = replies.find((item) => item.threadId === row.id)?.content ?? '';
    return `- ${row.title}\n  Last reply: ${clip(reply, REPLY_MAX_CHARS) || '(none)'}`;
  });
}

async function openInboxItems(tx: Tx): Promise<string[]> {
  const rows = await tx
    .select({ title: inboxItems.title, priority: inboxItems.priority, kind: inboxItems.kind })
    .from(inboxItems)
    .where(isNull(inboxItems.archivedAt))
    .orderBy(desc(inboxItems.createdAt))
    .limit(INBOX_LIMIT);
  return rows.map((row) => `- [${row.kind}, ${row.priority}] ${row.title}`);
}

export async function heartbeatPrompt(tx: Tx, userId: string, now: Date): Promise<string> {
  const since = new Date(now.getTime() - LOOKBACK_MS);
  return [
    INSTRUCTIONS,
    `Now: ${now.toISOString()}`,
    section('Current personal/interests.md', await interestsContent(tx, userId)),
    section('Memory changed in the last 24 hours', await recentMemory(tx, since)),
    section('Threads in the last 24 hours', await recentThreads(tx, since)),
    section('Open inbox items', await openInboxItems(tx)),
  ].join('\n\n');
}

export async function runHeartbeatJob(deps: Deps, job: ClaimedJob): Promise<void> {
  const user = jobUser(job);
  const prompt = await withUser(deps.db.app, user, (tx) => heartbeatPrompt(tx, user.userId, deps.clock.now()));
  const background: BackgroundTurn = { itemKind: 'heartbeat', jobId: job.id, posted: 0 };
  const { threadId, outcome } = await runBackgroundTurn(deps, job, {
    prompt,
    query: '',
    loadTools: () => scopedTools(deps, user, HEARTBEAT_TOOLS, background),
  });
  if (outcome?.status !== 'complete') {
    deps.logger.warn({ jobId: job.id, userId: job.userId }, 'heartbeat turn failed');
  }
  if (background.posted === 0) await discardThread(deps, user, threadId);
}
