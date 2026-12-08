import { expect, test } from 'bun:test';
import { LIVE_VIEW_ROUTE, liveViewLink, parseLiveViewSearch } from './live-view';

test('liveViewLink watches without a takeover and carries one when given', () => {
  expect(liveViewLink('r1')).toEqual({ to: LIVE_VIEW_ROUTE, params: { id: 'r1' }, search: {} });
  expect(liveViewLink('r1', { approvalId: 'a1', reason: 'login', host: null })).toEqual({
    to: LIVE_VIEW_ROUTE,
    params: { id: 'r1' },
    search: { takeover: 'a1', reason: 'login' },
  });
});

const approvalId = '2b1a1f2c-0d7e-4c43-a3e9-52f71d0f4f11';

test('parseLiveViewSearch keeps only bounded strings', () => {
  expect(parseLiveViewSearch({ takeover: approvalId, reason: 7, host: '', extra: 'x' })).toEqual({
    takeover: approvalId,
  });
  expect(parseLiveViewSearch({ reason: 'r'.repeat(301), host: 'bank.example' })).toEqual({ host: 'bank.example' });
});

test('parseLiveViewSearch drops a takeover that is not an approval id', () => {
  for (const takeover of ['../admin/signout-all', 'a1', `${approvalId}/../x`, 7]) {
    expect(parseLiveViewSearch({ takeover, reason: 'login' })).toEqual({ reason: 'login' });
  }
});
