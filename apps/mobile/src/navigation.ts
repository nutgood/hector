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
  Licenses: undefined;
};

export type RootNavigation = NativeStackNavigationProp<RootParamList>;

export function useRootNavigation(): RootNavigation {
  return useNavigation<RootNavigation>();
}
