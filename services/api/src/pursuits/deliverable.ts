import { and, attachments, eq, inArray, inboxItems, messages, pursuits, type Tx, withUser } from '@hector/db';
import type { PursuitUsage } from '@hector/protocol';
import type { Deps } from '../deps';
import type { UserContext } from '../http/env';
import { deliverNewItem } from '../inbox/dispatch';

export type PursuitEnd = 'done' | 'stopped' | 'failed';

export const FAILED_PURSUIT_TEXT = "This Pursuit didn't finish. Open the thread for details.";

const SUMMARY_MAX_CHARS = 200;

export interface DeliverableInput {
  why: string;
  end: PursuitEnd;
  finalText: string;
  attachmentNames: string[];
}

function oneLine(text: string): string {
  const flat = text
    .replace(/^[#>*\-\s]+/, '')
    .replace(/\*\*/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return flat.length > SUMMARY_MAX_CHARS ? `${flat.slice(0, SUMMARY_MAX_CHARS)}…` : flat;
}

function splitSummary(text: string): { summary: string; rest: string } {
  const trimmed = text.trim();
  const newline = trimmed.indexOf('\n');
  if (newline === -1) return { summary: oneLine(trimmed), rest: '' };
  return { summary: oneLine(trimmed.slice(0, newline)), rest: trimmed.slice(newline + 1).trim() };
}

function summaryAndText(input: DeliverableInput): { summary: string; text: string } {
  if (input.end === 'failed') return { summary: "couldn't finish", text: FAILED_PURSUIT_TEXT };
  if (input.end === 'stopped') {
    return { summary: 'was stopped before finishing', text: input.finalText.trim() };
  }
  const { summary, rest } = splitSummary(input.finalText);
  if (summary === '') return { summary: 'finished without a write-up', text: '' };
  return { summary, text: rest };
}

export function deliverableBody(input: DeliverableInput): string {
  const { summary, text } = summaryAndText(input);
  const sections = [`**Noticed** ${oneLine(input.why)} → **did** ${summary} → **here it is**`];
  if (text !== '') sections.push(text);
  if (input.attachmentNames.length > 0) {
    sections.push(['**Attachments**', ...input.attachmentNames.map((name) => `- ${name}`)].join('\n'));
  }
  return sections.join('\n\n');
}

export interface PursuitFinish {
  end: PursuitEnd;
  finalText: string;
  assistantId: string | null;
  steps: number;
  usage: PursuitUsage;
  model: string | null;
  error: string | null;
}

export interface FinishingPursuit {
  id: string;
  title: string;
  why: string;
}

interface NamedAttachment {
  id: string;
  name: string;
}

async function messageAttachments(tx: Tx, assistantId: string | null): Promise<NamedAttachment[]> {
  if (assistantId === null) return [];
  const rows = await tx
    .select({ ids: messages.attachmentIds })
    .from(messages)
    .where(eq(messages.id, assistantId))
    .limit(1);
  const ids = rows[0]?.ids ?? [];
  if (ids.length === 0) return [];
  const named = await tx
    .select({ id: attachments.id, name: attachments.name })
    .from(attachments)
    .where(inArray(attachments.id, ids));
  return ids.flatMap((id) => named.find((row) => row.id === id) ?? []);
}

export async function finishPursuit(
  deps: Deps,
  user: UserContext,
  pursuit: FinishingPursuit,
  finish: PursuitFinish,
): Promise<string | null> {
  const now = deps.clock.now();
  const itemId = await withUser(deps.db.app, user, async (tx) => {
    const ended = await tx
      .update(pursuits)
      .set({
        status: finish.end,
        finishedAt: now,
        steps: finish.steps,
        usage: finish.usage,
        model: finish.model,
        error: finish.error,
      })
      .where(and(eq(pursuits.id, pursuit.id), eq(pursuits.status, 'running')))
      .returning({ threadId: pursuits.threadId });
    const endedRow = ended[0];
    if (endedRow === undefined) return null;
    const attached = await messageAttachments(tx, finish.assistantId);
    const body = deliverableBody({
      why: pursuit.why,
      end: finish.end,
      finalText: finish.finalText,
      attachmentNames: attached.map((attachment) => attachment.name),
    });
    const items = await tx
      .insert(inboxItems)
      .values({
        userId: user.userId,
        kind: 'pursuit',
        title: pursuit.title,
        body,
        priority: 'normal',
        threadId: endedRow.threadId,
        attachmentIds: attached.length === 0 ? null : attached.map((attachment) => attachment.id),
      })
      .returning({ id: inboxItems.id });
    const item = items[0];
    if (item === undefined) return null;
    await tx.update(pursuits).set({ deliverableItemId: item.id }).where(eq(pursuits.id, pursuit.id));
    return item.id;
  });
  if (itemId !== null) await deliverNewItem(deps, user, itemId);
  return itemId;
}
