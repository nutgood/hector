import { expect, test } from 'bun:test';
import { createNotificationTaps } from './notification-taps';
import type { NotificationTarget } from './notification-target';

const item: NotificationTarget = { kind: 'item', itemId: '2b1a1f2c-0d7e-4c43-a3e9-52f71d0f4f11' };

function navigator() {
  const opened: NotificationTarget[] = [];
  const state = { ready: false };
  const navigate = (target: NotificationTarget): boolean => {
    if (!state.ready) {
      return false;
    }
    opened.push(target);
    return true;
  };
  return { opened, state, navigate };
}

test('a cold-start tap waits for the navigator and opens once it is ready', () => {
  const nav = navigator();
  const taps = createNotificationTaps(nav.navigate);

  taps.receive('n1', item);
  expect(nav.opened).toEqual([]);

  nav.state.ready = true;
  taps.flush();
  expect(nav.opened).toEqual([item]);

  taps.flush();
  expect(nav.opened).toEqual([item]);
});

test('a tap that was opened is not opened again when the response is re-delivered', () => {
  const nav = navigator();
  nav.state.ready = true;
  const taps = createNotificationTaps(nav.navigate);

  taps.receive('n1', item);
  taps.receive('n1', item);
  expect(nav.opened).toEqual([item]);

  taps.receive('n2', { kind: 'inbox' });
  expect(nav.opened).toEqual([item, { kind: 'inbox' }]);
});

test('a newer tap replaces one still waiting for the navigator', () => {
  const nav = navigator();
  const taps = createNotificationTaps(nav.navigate);

  taps.receive('n1', item);
  taps.receive('n2', { kind: 'inbox' });
  nav.state.ready = true;
  taps.flush();
  expect(nav.opened).toEqual([{ kind: 'inbox' }]);
});
