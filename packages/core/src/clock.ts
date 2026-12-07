export interface Clock {
  now(): Date;
}

export const systemClock: Clock = {
  now: () => new Date(),
};

const defaultStart = '2026-01-01T00:00:00.000Z';

export class FakeClock implements Clock {
  #time: number;

  constructor(start: Date | string = defaultStart) {
    this.#time = toTime(start);
  }

  now(): Date {
    return new Date(this.#time);
  }

  set(at: Date | string): void {
    this.#time = toTime(at);
  }

  advance(ms: number): void {
    if (!Number.isFinite(ms) || ms < 0) {
      throw new RangeError('advance requires a finite, non-negative number of milliseconds');
    }
    this.#time += ms;
  }
}

function toTime(value: Date | string): number {
  const time = value instanceof Date ? value.getTime() : Date.parse(value);
  if (Number.isNaN(time)) throw new RangeError(`invalid time: ${String(value)}`);
  return time;
}
