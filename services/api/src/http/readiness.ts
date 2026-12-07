export interface Readiness {
  isDraining(): boolean;
  beginDrain(): void;
  check(): Promise<boolean>;
}

export function createReadiness(ping: () => Promise<boolean>): Readiness {
  let draining = false;
  return {
    isDraining: () => draining,
    beginDrain: () => {
      draining = true;
    },
    check: async () => {
      if (draining) {
        return false;
      }
      return await ping();
    },
  };
}
