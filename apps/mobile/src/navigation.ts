import type { MemoryScope } from '@hector/protocol';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';

export type WorkspaceTab = 'chats' | 'inbox' | 'pursuits' | 'memory' | 'settings';

export type RootParamList = {
  SignIn: undefined;
  Home: { tab?: WorkspaceTab } | undefined;
  Thread: { threadId?: string };
  ModelPicker: { threadId?: string };
  RunnerPicker: { threadId?: string };
  Takeover: { runnerId: string; runnerName: string; approvalId?: string; reason?: string; host?: string };
  InboxItem: { itemId: string };
  Pursuit: { pursuitId: string };
  MemoryFile: { scope: MemoryScope; path: string; edit?: boolean };
  MemoryHistory: { scope: MemoryScope; path: string; version: number };
  NewMemoryFile: undefined;
  Account: undefined;
  Notifications: undefined;
  Models: undefined;
  AddModel: { target: 'default' | 'pursuits' };
  Runners: undefined;
  Runner: { runnerId: string };
  Secrets: undefined;
  Secret: { name: string };
  Integrations: undefined;
  Integration: { name: string };
  Jobs: undefined;
  NewJob: undefined;
  PursuitSettings: undefined;
  Licenses: undefined;
};

export type RootNavigation = NativeStackNavigationProp<RootParamList>;

export function useRootNavigation(): RootNavigation {
  return useNavigation<RootNavigation>();
}
