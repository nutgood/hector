const TURN_LIMIT_PER_USER = 2;

const inFlight = new Map<string, AbortController>();
const counts = new Map<string, number>();

function turnKey(userId: string, threadId: string): string {
  return `${userId}|${threadId}`;
}

export interface TurnSlot {
  controller: AbortController;
  release(): void;
}

export function beginTurn(userId: string, threadId: string): TurnSlot | null {
  const count = counts.get(userId) ?? 0;
  if (count >= TURN_LIMIT_PER_USER) {
    return null;
  }
  counts.set(userId, count + 1);
  const controller = new AbortController();
  const key = turnKey(userId, threadId);
  inFlight.set(key, controller);
  let released = false;
  return {
    controller,
    release(): void {
      if (released) {
        return;
      }
      released = true;
      if (inFlight.get(key) === controller) {
        inFlight.delete(key);
      }
      const remaining = (counts.get(userId) ?? 1) - 1;
      if (remaining <= 0) {
        counts.delete(userId);
      } else {
        counts.set(userId, remaining);
      }
    },
  };
}

export function cancelTurn(userId: string, threadId: string): void {
  inFlight.get(turnKey(userId, threadId))?.abort();
}
