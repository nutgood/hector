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

test('parseLiveViewSearch keeps only bounded strings', () => {
  expect(parseLiveViewSearch({ takeover: 'a1', reason: 7, host: '', extra: 'x' })).toEqual({ takeover: 'a1' });
  expect(parseLiveViewSearch({ reason: 'r'.repeat(301), host: 'bank.example' })).toEqual({ host: 'bank.example' });
});
