import { expect, test } from 'bun:test';
import {
  type Decision,
  decideDelivery,
  isQuietTime,
  latestDigestTime,
  localDayKey,
  type NotificationSettings,
  nextDigestTime,
  quietEnds,
} from './delivery';

const TORONTO = 'America/Toronto';

function settings(overrides: Partial<NotificationSettings> = {}): NotificationSettings {
  return {
    timezone: TORONTO,
    quietHours: { start: '22:00', end: '07:00' },
    digestTimes: ['08:00', '18:00'],
    pushBudget: 3,
    heartbeatHours: 6,
    ...overrides,
  };
}

const quietTimeCases: Record<string, { settings: NotificationSettings; now: Date; expected: boolean }> = {
  '23:00 EST, inside wrapped quiet hours': {
    settings: settings(),
    now: new Date('2026-12-07T04:00:00.000Z'),
    expected: true,
  },
  '21:59 EST, just before quiet hours start': {
    settings: settings(),
    now: new Date('2026-12-08T02:59:00.000Z'),
    expected: false,
  },
  '22:00 EST, the moment quiet hours start': {
    settings: settings(),
    now: new Date('2026-12-08T03:00:00.000Z'),
    expected: true,
  },
  '06:59 EST, just before quiet hours end': {
    settings: settings(),
    now: new Date('2026-12-07T11:59:00.000Z'),
    expected: true,
  },
  '07:00 EST, the moment quiet hours end': {
    settings: settings(),
    now: new Date('2026-12-07T12:00:00.000Z'),
    expected: false,
  },
  'noon EST, outside quiet hours': {
    settings: settings(),
    now: new Date('2026-12-07T17:00:00.000Z'),
    expected: false,
  },
  'non-wrapping quiet hours at 03:00 EST': {
    settings: settings({ quietHours: { start: '01:00', end: '05:00' } }),
    now: new Date('2026-12-08T08:00:00.000Z'),
    expected: true,
  },
  'no quiet hours at midnight': {
    settings: settings({ quietHours: null }),
    now: new Date('2026-12-08T05:00:00.000Z'),
    expected: false,
  },
  'spring-forward day, 06:59 EDT is quiet': {
    settings: settings(),
    now: new Date('2026-03-08T10:59:00.000Z'),
    expected: true,
  },
  'spring-forward day, 07:00 EDT is not quiet': {
    settings: settings(),
    now: new Date('2026-03-08T11:00:00.000Z'),
    expected: false,
  },
  'fall-back day, 01:30 on the first pass is quiet': {
    settings: settings(),
    now: new Date('2026-11-01T05:30:00.000Z'),
    expected: true,
  },
  'fall-back day, 01:30 on the repeated pass is quiet': {
    settings: settings(),
    now: new Date('2026-11-01T06:30:00.000Z'),
    expected: true,
  },
  'fall-back day, 07:00 EST is not quiet': {
    settings: settings(),
    now: new Date('2026-11-01T12:00:00.000Z'),
    expected: false,
  },
};

for (const [name, tc] of Object.entries(quietTimeCases)) {
  test(`isQuietTime ${name}`, () => {
    expect(isQuietTime(tc.settings, tc.now)).toBe(tc.expected);
  });
}

const quietEndsCases: Record<string, { settings: NotificationSettings; now: Date; expected: Date }> = {
  'quiet at 23:00 EST ends at 07:00 EST the next morning': {
    settings: settings(),
    now: new Date('2026-12-07T04:00:00.000Z'),
    expected: new Date('2026-12-07T12:00:00.000Z'),
  },
  'quiet at 06:59 EST ends one minute later': {
    settings: settings(),
    now: new Date('2026-12-07T11:59:00.000Z'),
    expected: new Date('2026-12-07T12:00:00.000Z'),
  },
  'spring-forward day, quiet ends at 07:00 EDT': {
    settings: settings(),
    now: new Date('2026-03-08T10:59:00.000Z'),
    expected: new Date('2026-03-08T11:00:00.000Z'),
  },
  'fall-back day, quiet ends at 07:00 EST': {
    settings: settings(),
    now: new Date('2026-11-01T05:30:00.000Z'),
    expected: new Date('2026-11-01T12:00:00.000Z'),
  },
  'without quiet hours, quiet ends now': {
    settings: settings({ quietHours: null }),
    now: new Date('2026-12-07T04:00:00.000Z'),
    expected: new Date('2026-12-07T04:00:00.000Z'),
  },
};

for (const [name, tc] of Object.entries(quietEndsCases)) {
  test(`quietEnds ${name}`, () => {
    expect(quietEnds(tc.settings, tc.now)).toEqual(tc.expected);
  });
}

const deliveryCases: Record<
  string,
  {
    priority: 'blocker' | 'timely' | 'normal';
    settings: NotificationSettings;
    pushes: number;
    now: Date;
    expected: Decision;
  }
> = {
  'blocker during quiet hours is held until quiet ends': {
    priority: 'blocker',
    settings: settings(),
    pushes: 0,
    now: new Date('2026-12-07T04:00:00.000Z'),
    expected: { kind: 'hold', until: new Date('2026-12-07T12:00:00.000Z') },
  },
  'blocker at 07:00 pushes now': {
    priority: 'blocker',
    settings: settings(),
    pushes: 0,
    now: new Date('2026-12-07T12:00:00.000Z'),
    expected: { kind: 'push-now' },
  },
  'blocker ignores an exhausted budget': {
    priority: 'blocker',
    settings: settings({ quietHours: null }),
    pushes: 99,
    now: new Date('2026-12-07T17:00:00.000Z'),
    expected: { kind: 'push-now' },
  },
  'blocker during quiet hours is held even with budget left': {
    priority: 'blocker',
    settings: settings(),
    pushes: 0,
    now: new Date('2026-12-08T03:30:00.000Z'),
    expected: { kind: 'hold', until: new Date('2026-12-08T12:00:00.000Z') },
  },
  'timely outside quiet hours with budget left pushes now': {
    priority: 'timely',
    settings: settings(),
    pushes: 2,
    now: new Date('2026-12-07T17:00:00.000Z'),
    expected: { kind: 'push-now' },
  },
  'timely with the budget exhausted goes to the digest': {
    priority: 'timely',
    settings: settings(),
    pushes: 3,
    now: new Date('2026-12-07T17:00:00.000Z'),
    expected: { kind: 'digest' },
  },
  'during quiet hours timely goes to the digest even with budget left': {
    priority: 'timely',
    settings: settings(),
    pushes: 0,
    now: new Date('2026-12-07T04:00:00.000Z'),
    expected: { kind: 'digest' },
  },
  'a zero budget sends timely to the digest': {
    priority: 'timely',
    settings: settings({ quietHours: null, pushBudget: 0 }),
    pushes: 0,
    now: new Date('2026-12-07T17:00:00.000Z'),
    expected: { kind: 'digest' },
  },
  'normal outside quiet hours goes to the digest': {
    priority: 'normal',
    settings: settings(),
    pushes: 0,
    now: new Date('2026-12-07T17:00:00.000Z'),
    expected: { kind: 'digest' },
  },
  'normal during quiet hours goes to the digest': {
    priority: 'normal',
    settings: settings(),
    pushes: 0,
    now: new Date('2026-12-07T04:00:00.000Z'),
    expected: { kind: 'digest' },
  },
  'blocker on the spring-forward day waits for 07:00 EDT': {
    priority: 'blocker',
    settings: settings(),
    pushes: 0,
    now: new Date('2026-03-08T10:59:00.000Z'),
    expected: { kind: 'hold', until: new Date('2026-03-08T11:00:00.000Z') },
  },
  'blocker on the fall-back day waits for 07:00 EST': {
    priority: 'blocker',
    settings: settings(),
    pushes: 0,
    now: new Date('2026-11-01T05:30:00.000Z'),
    expected: { kind: 'hold', until: new Date('2026-11-01T12:00:00.000Z') },
  },
  'timely on the fall-back day pushes after quiet hours': {
    priority: 'timely',
    settings: settings(),
    pushes: 0,
    now: new Date('2026-11-01T12:30:00.000Z'),
    expected: { kind: 'push-now' },
  },
};

for (const [name, tc] of Object.entries(deliveryCases)) {
  test(`decideDelivery: ${name}`, () => {
    expect(
      decideDelivery({ priority: tc.priority }, tc.settings, { unpromptedPushesToday: tc.pushes }, tc.now),
    ).toEqual(tc.expected);
  });
}

test('a held blocker waits until the next quiet-hours end in the user zone', () => {
  const now = new Date('2026-12-07T04:00:00.000Z');
  const userSettings = settings();
  const decision = decideDelivery({ priority: 'blocker' }, userSettings, { unpromptedPushesToday: 1 }, now);
  expect(decision).toEqual({ kind: 'hold', until: quietEnds(userSettings, now) });
  expect(decision).toEqual({ kind: 'hold', until: new Date('2026-12-07T12:00:00.000Z') });
});

const dayKeyCases: Record<string, { timezone: string; now: Date; expected: string }> = {
  '23:59 EST still belongs to yesterday': {
    timezone: TORONTO,
    now: new Date('2026-12-07T04:59:00.000Z'),
    expected: '2026-12-06',
  },
  'midnight EST starts the next local day': {
    timezone: TORONTO,
    now: new Date('2026-12-07T05:00:00.000Z'),
    expected: '2026-12-07',
  },
  '23:59 EDT still belongs to yesterday': {
    timezone: TORONTO,
    now: new Date('2026-06-15T03:59:00.000Z'),
    expected: '2026-06-14',
  },
  'UTC midnight is the UTC day': {
    timezone: 'UTC',
    now: new Date('2026-12-07T00:00:00.000Z'),
    expected: '2026-12-07',
  },
};

for (const [name, tc] of Object.entries(dayKeyCases)) {
  test(`localDayKey ${name}`, () => {
    expect(localDayKey(tc.timezone, tc.now)).toBe(tc.expected);
  });
}

const digestTimeCases: Record<string, { settings: NotificationSettings; now: Date; expected: Date | 'future' }> = {
  'before both times returns the morning time': {
    settings: settings(),
    now: new Date('2026-12-07T10:00:00.000Z'),
    expected: new Date('2026-12-07T13:00:00.000Z'),
  },
  'between the times returns the evening time': {
    settings: settings(),
    now: new Date('2026-12-07T14:00:00.000Z'),
    expected: new Date('2026-12-07T23:00:00.000Z'),
  },
  'after both times returns tomorrow morning': {
    settings: settings(),
    now: new Date('2026-12-08T00:30:00.000Z'),
    expected: new Date('2026-12-08T13:00:00.000Z'),
  },
  'exactly at a time returns the following time': {
    settings: settings(),
    now: new Date('2026-12-07T13:00:00.000Z'),
    expected: new Date('2026-12-07T23:00:00.000Z'),
  },
  'digest times follow the summer offset': {
    settings: settings(),
    now: new Date('2026-06-15T10:00:00.000Z'),
    expected: new Date('2026-06-15T12:00:00.000Z'),
  },
  'digest times follow the spring-forward offset': {
    settings: settings(),
    now: new Date('2026-03-08T10:00:00.000Z'),
    expected: new Date('2026-03-08T12:00:00.000Z'),
  },
  'without digest times the next one is still in the future': {
    settings: settings({ digestTimes: [] }),
    now: new Date('2026-12-07T10:00:00.000Z'),
    expected: 'future',
  },
};

for (const [name, tc] of Object.entries(digestTimeCases)) {
  test(`nextDigestTime ${name}`, () => {
    const next = nextDigestTime(tc.settings, tc.now);
    if (tc.expected === 'future') {
      expect(Number.isNaN(next.getTime())).toBe(false);
      expect(next.getTime()).toBeGreaterThan(tc.now.getTime());
    } else {
      expect(next).toEqual(tc.expected);
    }
  });
}

const latestDigestCases: Record<string, { settings: NotificationSettings; now: Date; expected: Date | null }> = {
  'before the morning time returns last evening': {
    settings: settings(),
    now: new Date('2026-12-07T10:00:00.000Z'),
    expected: new Date('2026-12-06T23:00:00.000Z'),
  },
  'exactly at a time returns that time': {
    settings: settings(),
    now: new Date('2026-12-07T13:00:00.000Z'),
    expected: new Date('2026-12-07T13:00:00.000Z'),
  },
  'between the times returns the morning time': {
    settings: settings(),
    now: new Date('2026-12-07T14:00:00.000Z'),
    expected: new Date('2026-12-07T13:00:00.000Z'),
  },
  'follows the spring-forward offset': {
    settings: settings(),
    now: new Date('2026-03-08T12:30:00.000Z'),
    expected: new Date('2026-03-08T12:00:00.000Z'),
  },
  'without digest times there is none': {
    settings: settings({ digestTimes: [] }),
    now: new Date('2026-12-07T10:00:00.000Z'),
    expected: null,
  },
};

for (const [name, tc] of Object.entries(latestDigestCases)) {
  test(`latestDigestTime ${name}`, () => {
    expect(latestDigestTime(tc.settings, tc.now)).toEqual(tc.expected);
  });
}
