import { useRouter } from 'expo-router';
import { BookText, Settings, SquarePen } from 'lucide-react-native';
import { ScrollView, StyleSheet, View } from 'react-native';
import { InboxIconButton } from '../inbox-ui/unread-mark';
import { PursuitsIconButton } from '../pursuits-ui/pursuit-marks';
import { Button, EmptyState, IconButton, Screen, useTheme, Wordmark } from '../ui';
import { useAppData } from './app-data';
import { ApprovalsBadge } from './approvals-badge';
import { ThreadIndex } from './thread-index';

export function ThreadListScreen() {
  const { space } = useTheme();
  const router = useRouter();
  const { threads, threadsLoaded, unreadCount, runningPursuits } = useAppData();
  const newChat = () => router.push('/threads/new');

  return (
    <Screen
      header
      left={<Wordmark size={18} />}
      right={
        <View style={[styles.actions, { gap: space.xs }]}>
          <ApprovalsBadge />
          <IconButton icon={SquarePen} accessibilityLabel="New chat" onPress={newChat} />
          <InboxIconButton count={unreadCount} onPress={() => router.navigate('/inbox')} />
          <PursuitsIconButton running={runningPursuits} onPress={() => router.navigate('/pursuits')} />
          <IconButton icon={BookText} accessibilityLabel="Memory" onPress={() => router.push('/memory')} />
          <IconButton icon={Settings} accessibilityLabel="Settings" onPress={() => router.push('/settings')} />
        </View>
      }
    >
      {threadsLoaded && threads.length === 0 ? (
        <View style={{ paddingHorizontal: space.lg, paddingTop: space.xxl }}>
          <EmptyState
            label="Chats"
            title="No chats yet."
            body="Start one and it shows up here, newest first."
            action={<Button label="New chat" arrow onPress={newChat} />}
          />
        </View>
      ) : (
        <ScrollView contentContainerStyle={{ paddingTop: space.xl, paddingBottom: space.xxxl }}>
          <ThreadIndex
            threads={threads}
            selectedId={null}
            onSelect={(id) => router.push(`/threads/${id}`)}
            inset={space.lg}
          />
        </ScrollView>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  actions: { flexDirection: 'row', alignItems: 'center' },
});
