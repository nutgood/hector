import { sql, type Tx } from '@hector/db';
import type { InboxFeedback } from '@hector/protocol';
import { getFile, type MemoryFileRow, writeAgentFile } from '../memory/store';

const PREFERENCES_PATH = 'preferences.md';
const FEEDBACK_LABELS: Record<InboxFeedback, string> = { up: 'More like', down: 'Less like' };

export function feedbackLine(feedback: InboxFeedback, title: string): string {
  return `- ${FEEDBACK_LABELS[feedback]}: ${title.replace(/\s+/g, ' ').trim()}`;
}

export async function appendFeedbackPreference(
  tx: Tx,
  input: { userId: string; feedback: InboxFeedback; title: string; now: Date },
): Promise<MemoryFileRow> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`inbox-feedback:${input.userId}`}, 0))`);
  const locator = { scope: 'personal' as const, path: PREFERENCES_PATH, userId: input.userId };
  const current = await getFile(tx, locator, input.now);
  const separator = current.content === '' || current.content.endsWith('\n') ? '' : '\n';
  return writeAgentFile(tx, {
    ...locator,
    content: `${separator}${feedbackLine(input.feedback, input.title)}\n`,
    mode: 'append',
    now: input.now,
  });
}
