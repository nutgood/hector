import { expect, test } from 'bun:test';
import { type DigestItem, renderDigest } from './digest';

const TORONTO = 'America/Toronto';

const items: DigestItem[] = [
  { id: 'w-2', title: 'VPS disk warning', kind: 'watch', createdAt: new Date('2026-12-08T16:40:00.000Z') },
  { id: 'j-1', title: 'Morning brief', kind: 'job', createdAt: new Date('2026-12-08T12:30:00.000Z') },
  { id: 'w-1', title: 'Airbnb price drop', kind: 'watch', createdAt: new Date('2026-12-08T14:15:00.000Z') },
];

test('renderDigest groups items by kind with local times', () => {
  expect(renderDigest(items, TORONTO, new Date('2026-12-08T23:00:00.000Z'))).toEqual({
    title: 'Digest · Tue Dec 8, 18:00',
    body: [
      '**Jobs**',
      '',
      '- [Morning brief](/inbox/j-1) · `07:30`',
      '',
      '**Watches**',
      '',
      '- [Airbnb price drop](/inbox/w-1) · `09:15`',
      '- [VPS disk warning](/inbox/w-2) · `11:40`',
    ].join('\n'),
  });
});

test('renderDigest is deterministic regardless of input order', () => {
  const forward = renderDigest(items, TORONTO, new Date('2026-12-08T23:00:00.000Z')).body;
  const backward = renderDigest([...items].reverse(), TORONTO, new Date('2026-12-08T23:00:00.000Z')).body;
  expect(backward).toBe(forward);
});

test('renderDigest shows no items as an empty body', () => {
  expect(renderDigest([], TORONTO, new Date('2026-12-08T23:00:00.000Z'))).toEqual({
    title: 'Digest · Tue Dec 8, 18:00',
    body: '',
  });
});

test('renderDigest uses the summer offset for item times', () => {
  const summer: DigestItem[] = [
    { id: 'h-1', title: 'Weekly review', kind: 'heartbeat', createdAt: new Date('2026-07-09T16:40:00.000Z') },
  ];
  expect(renderDigest(summer, TORONTO, new Date('2026-07-09T22:00:00.000Z'))).toEqual({
    title: 'Digest · Thu Jul 9, 18:00',
    body: ['**Heartbeats**', '', '- [Weekly review](/inbox/h-1) · `12:40`'].join('\n'),
  });
});
