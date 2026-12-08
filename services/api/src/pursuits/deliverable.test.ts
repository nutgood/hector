import { expect, test } from 'bun:test';
import { type DeliverableInput, deliverableBody, FAILED_PURSUIT_TEXT } from './deliverable';

const base: DeliverableInput = {
  why: 'You keep asking about sourdough hydration',
  end: 'done',
  finalText: 'Compared five hydration levels.\nThe 75% loaf had the best crumb.',
  attachmentNames: [],
};

const cases: Record<string, { input: Partial<DeliverableInput>; body: string }> = {
  'done: the first line is the summary, the rest follows': {
    input: {},
    body: [
      '**Noticed** You keep asking about sourdough hydration → **did** Compared five hydration levels. → **here it is**',
      'The 75% loaf had the best crumb.',
    ].join('\n\n'),
  },
  'done: a markdown heading as the first line is flattened': {
    input: { finalText: '## **Five loaves** compared\n\nDetails.' },
    body: [
      '**Noticed** You keep asking about sourdough hydration → **did** Five loaves compared → **here it is**',
      'Details.',
    ].join('\n\n'),
  },
  'done: a single line is only the summary': {
    input: { finalText: 'Booked nothing, all sold out.' },
    body: '**Noticed** You keep asking about sourdough hydration → **did** Booked nothing, all sold out. → **here it is**',
  },
  'done: no text at all': {
    input: { finalText: '  ' },
    body: '**Noticed** You keep asking about sourdough hydration → **did** finished without a write-up → **here it is**',
  },
  'stopped: says so and keeps the partial text': {
    input: { end: 'stopped', finalText: 'Got through two loaves.' },
    body: [
      '**Noticed** You keep asking about sourdough hydration → **did** was stopped before finishing → **here it is**',
      'Got through two loaves.',
    ].join('\n\n'),
  },
  'failed: a fixed failure text': {
    input: { end: 'failed', finalText: 'ignored' },
    body: [
      "**Noticed** You keep asking about sourdough hydration → **did** couldn't finish → **here it is**",
      FAILED_PURSUIT_TEXT,
    ].join('\n\n'),
  },
  'attachments are listed last': {
    input: { finalText: 'Charted it.', attachmentNames: ['crumb.png', 'notes.md'] },
    body: [
      '**Noticed** You keep asking about sourdough hydration → **did** Charted it. → **here it is**',
      '**Attachments**\n- crumb.png\n- notes.md',
    ].join('\n\n'),
  },
  'a multi-line why stays on one line': {
    input: { why: 'You said\n  you wanted   this', finalText: 'Done.' },
    body: '**Noticed** You said you wanted this → **did** Done. → **here it is**',
  },
};

for (const [name, tc] of Object.entries(cases)) {
  test(`deliverableBody: ${name}`, () => {
    expect(deliverableBody({ ...base, ...tc.input })).toBe(tc.body);
  });
}

test('deliverableBody: a long summary line is clipped', () => {
  const body = deliverableBody({ ...base, finalText: 'x'.repeat(500) });
  expect(body).toContain(`**did** ${'x'.repeat(200)}… →`);
});
