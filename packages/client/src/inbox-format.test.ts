import { describe, expect, test } from 'bun:test';
import type { InboxItem } from '@hector/protocol';
import { relativeAge } from './format';
import {
  acceptsFeedback,
  attachmentMeta,
  bodyWithoutAttachmentList,
  emptyBody,
  feedbackNote,
  feedbackToast,
  inboxHref,
  isTakeover,
  itemMeta,
  kindLabel,
  mergeItems,
  needsYou,
  replaceItem,
  searchableInboxItems,
  splitInbox,
  unreadLabel,
} from './inbox-format';

const item: InboxItem = {
  id: '3f1c2b4a-6d5e-4f70-8a9b-0c1d2e3f4a50',
  kind: 'job',
  title: 'Morning brief',
  body: 'Rain after 3pm.',
  threadId: null,
  jobId: null,
  approvalId: null,
  approvalKind: null,
  priority: 'normal',
  createdAt: new Date(2026, 11, 7, 9, 5).toISOString(),
  readAt: null,
  archivedAt: null,
  feedback: null,
  attachments: [],
};

const approval: InboxItem = {
  ...item,
  id: 'a',
  kind: 'approval',
  title: 'Approve shell_run',
  approvalId: 'ap-1',
  approvalKind: 'tool',
  priority: 'blocker',
};
const takeover: InboxItem = {
  ...approval,
  id: 't',
  title: 'Needs you: sign in to the bank',
  approvalId: 'ap-2',
  approvalKind: 'takeover',
};

describe('kindLabel', () => {
  const cases: Record<string, { item: InboxItem; expected: string }> = {
    'a job keeps its kind': { item, expected: 'job' },
    'a digest keeps its kind': { item: { ...item, kind: 'digest' }, expected: 'digest' },
    'a tool approval': { item: { ...approval, approvalKind: 'tool' }, expected: 'approval' },
    'a takeover from the item approval kind': { item: takeover, expected: 'takeover' },
    'an install from the item approval kind': { item: { ...approval, approvalKind: 'install' }, expected: 'install' },
    'a credential request from the item approval kind': {
      item: { ...approval, approvalKind: 'secret' },
      expected: 'credential',
    },
    'an approval without a kind': {
      item: { ...approval, approvalId: 'ap-3', approvalKind: null },
      expected: 'approval',
    },
    'a title alone is not a takeover': {
      item: { ...approval, title: 'Needs you: sign in', approvalKind: null, approvalId: 'ap-9' },
      expected: 'approval',
    },
  };
  for (const [name, tc] of Object.entries(cases)) {
    test(name, () => expect(kindLabel(tc.item)).toBe(tc.expected));
  }
  test('only approvals can be takeovers', () => {
    expect(isTakeover({ ...item, approvalKind: 'takeover' })).toBe(false);
  });
});

describe('needsYou', () => {
  const cases: Record<string, { item: InboxItem; expected: boolean }> = {
    'an unread pending blocker': { item: approval, expected: true },
    'a read pending blocker': { item: { ...approval, readAt: item.createdAt }, expected: true },
    'a resolved blocker': { item: { ...approval, archivedAt: item.createdAt }, expected: false },
    'an unread normal item': { item, expected: false },
    'an unread timely item': { item: { ...item, priority: 'timely' }, expected: false },
  };
  for (const [name, tc] of Object.entries(cases)) {
    test(name, () => expect(needsYou(tc.item)).toBe(tc.expected));
  }
});

test('splitInbox pins pending blockers whatever their read state', () => {
  const readBlocker = { ...approval, id: 'r', readAt: item.createdAt };
  const resolved = { ...approval, id: 'x', archivedAt: item.createdAt };
  const { blockers, rest } = splitInbox([item, approval, readBlocker, takeover, resolved]);
  expect(blockers.map((entry) => entry.id)).toEqual(['a', 'r', 't']);
  expect(rest.map((entry) => entry.id)).toEqual([item.id, 'x']);
});

test('marking everything read keeps pending blockers pinned', () => {
  const readAt = item.createdAt;
  const { blockers } = splitInbox([item, approval, takeover].map((entry) => ({ ...entry, readAt })));
  expect(blockers.map((entry) => entry.id)).toEqual(['a', 't']);
});

test('mergeItems appends a page without duplicates', () => {
  const second = { ...item, id: 'b' };
  expect(mergeItems([item], [item, second]).map((entry) => entry.id)).toEqual([item.id, 'b']);
});

test('replaceItem swaps in the updated item', () => {
  const read = { ...item, readAt: item.createdAt };
  expect(replaceItem([approval, item], read)).toEqual([approval, read]);
});

test('itemMeta reads kind, time and state', () => {
  expect(itemMeta(item, 'job')).toBe('job · Dec 7 09:05');
  expect(itemMeta(takeover, 'takeover')).toBe('takeover · Dec 7 09:05 · needs you');
  expect(itemMeta({ ...item, priority: 'timely' }, 'watch')).toBe('watch · Dec 7 09:05 · timely');
  expect(itemMeta({ ...item, archivedAt: item.createdAt }, 'job')).toBe('job · Dec 7 09:05 · archived');
});

describe('relative time for rows', () => {
  const now = new Date(2026, 11, 7, 12, 0);
  const cases: Record<string, { minutesAgo: number; expected: string }> = {
    'just now': { minutesAgo: 0, expected: 'now' },
    minutes: { minutesAgo: 12, expected: '12m' },
    hours: { minutesAgo: 180, expected: '3h' },
    days: { minutesAgo: 60 * 24 * 2, expected: '2d' },
  };
  for (const [name, tc] of Object.entries(cases)) {
    test(name, () => {
      const iso = new Date(now.getTime() - tc.minutesAgo * 60_000).toISOString();
      expect(relativeAge(iso, now)).toBe(tc.expected);
    });
  }
});

test('unreadLabel caps at 99+', () => {
  expect(unreadLabel(4)).toBe('4');
  expect(unreadLabel(120)).toBe('99+');
});

test('inboxHref accepts only inbox item paths', () => {
  expect(inboxHref('/inbox/3f1c2b4a-6d5e-4f70-8a9b-0c1d2e3f4a50')).toBe('/inbox/3f1c2b4a-6d5e-4f70-8a9b-0c1d2e3f4a50');
  expect(inboxHref('/inbox/nope')).toBeNull();
  expect(inboxHref('https://evil.test/inbox/3f1c2b4a-6d5e-4f70-8a9b-0c1d2e3f4a50')).toBeNull();
});

test('emptyBody explains blockers', () => {
  expect(emptyBody(takeover, 'takeover')).toContain('take over');
  expect(emptyBody(approval, 'approval')).toContain('waiting for your decision');
  expect(emptyBody(approval, 'credential')).toContain('already answered');
  expect(emptyBody(approval, 'install')).toContain('install an integration');
  expect(emptyBody(item, 'job')).toBe('Nothing more to show.');
});

const crumb = { id: '5b1d2c3e-4f50-4a61-8b72-93a4b5c6d7e8', name: 'crumb.png', mediaType: 'image/png', size: 2048 };
const notes = { id: '6c2e3d4f-5a61-4b72-9c83-a4b5c6d7e8f9', name: 'notes.txt', mediaType: 'text/plain', size: 12 };

test('attachmentMeta shows the media subtype and size', () => {
  expect(attachmentMeta(crumb)).toBe('png · 2 KB');
  expect(attachmentMeta(notes)).toBe('text · 12 B');
});

describe('bodyWithoutAttachmentList', () => {
  const cases: Record<string, { body: string; attachments: (typeof crumb)[]; expected: string }> = {
    'drops the trailing list that names the attachments': {
      body: 'Noticed → did → here it is\n\nThe 75% loaf wins.\n\n**Attachments**\n- crumb.png\n- notes.txt',
      attachments: [crumb, notes],
      expected: 'Noticed → did → here it is\n\nThe 75% loaf wins.',
    },
    'keeps a body whose list does not match': {
      body: 'Text\n\n**Attachments**\n- other.png',
      attachments: [crumb],
      expected: 'Text\n\n**Attachments**\n- other.png',
    },
    'keeps the body when there are no attachments': {
      body: 'Text\n\n**Attachments**\n- crumb.png',
      attachments: [],
      expected: 'Text\n\n**Attachments**\n- crumb.png',
    },
  };
  for (const [name, tc] of Object.entries(cases)) {
    test(name, () => expect(bodyWithoutAttachmentList(tc.body, tc.attachments)).toBe(tc.expected));
  }
});

describe('feedback', () => {
  const kinds: Record<string, [InboxItem['kind'], boolean]> = {
    job: ['job', true],
    pursuit: ['pursuit', true],
    approval: ['approval', false],
    digest: ['digest', false],
  };
  for (const [name, [kind, expected]] of Object.entries(kinds)) {
    test(`${name} ${expected ? 'takes' : 'skips'} feedback`, () => expect(acceptsFeedback({ kind })).toBe(expected));
  }

  test('pursuit feedback goes to interests', () => {
    expect(feedbackNote({ kind: 'pursuit' })).toContain('interests.md');
    expect(feedbackNote({ kind: 'heartbeat' })).toContain('preferences.md');
  });

  test('toast copy', () => {
    expect(feedbackToast('up')).toBe('Noted: more like this');
    expect(feedbackToast('down')).toBe('Noted: less like this');
    expect(feedbackToast(null)).toBe('Feedback cleared');
  });
});

describe('searchableInboxItems', () => {
  test('puts unread blockers first, drops archived, caps the count', () => {
    const blocker = { ...item, id: 'b', priority: 'blocker' as const };
    const archived = { ...item, id: 'z', archivedAt: item.createdAt };
    const result = searchableInboxItems([item, archived, blocker, { ...item, id: 'c' }], 2);
    expect(result.map((entry) => entry.id)).toEqual(['b', item.id]);
  });
});
