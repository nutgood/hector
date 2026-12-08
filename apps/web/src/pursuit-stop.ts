import { errorText } from '@hector/client/format';
import { stopPursuit } from '@hector/client/pursuits-api';
import type { Pursuit } from '@hector/protocol';
import { create } from 'zustand';
import { api } from './api';
import { toastManager } from './components/ui/toast';

type PursuitStopState = {
  confirming: Pursuit | null;
  stoppingId: string | null;
  revision: number;
  request: (pursuit: Pursuit) => void;
  cancel: () => void;
  stop: (pursuit: Pursuit) => Promise<void>;
};

export const usePursuitStop = create<PursuitStopState>((set, get) => ({
  confirming: null,
  stoppingId: null,
  revision: 0,
  request: (pursuit) => {
    if (pursuit.status === 'running') {
      set({ confirming: pursuit });
    } else {
      void get().stop(pursuit);
    }
  },
  cancel: () => set({ confirming: null }),
  stop: async (pursuit) => {
    set({ stoppingId: pursuit.id });
    try {
      const stopped = await stopPursuit(api, pursuit.id);
      toastManager.add({
        type: 'success',
        title: stopped.status === 'stopped' ? 'Pursuit stopped' : 'Stopping pursuit',
        description: pursuit.title,
      });
    } catch (cause) {
      toastManager.add({ type: 'error', title: 'Could not stop the pursuit', description: errorText(cause) });
    } finally {
      set((state) => ({ stoppingId: null, confirming: null, revision: state.revision + 1 }));
    }
  },
}));
