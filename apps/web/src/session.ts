import type { User } from '@hector/protocol';
import { create } from 'zustand';

type SessionState = {
  user: User | null;
  signedOut: boolean;
  signIn: (user: User) => void;
  markSignedOut: () => void;
};

export const useSession = create<SessionState>((set) => ({
  user: null,
  signedOut: false,
  signIn: (user) => set({ user, signedOut: false }),
  markSignedOut: () => set({ user: null, signedOut: true }),
}));
