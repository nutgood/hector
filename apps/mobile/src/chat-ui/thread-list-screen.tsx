import { useRouter } from 'expo-router';
import { ScrollView, View } from 'react-native';
import { Button, EmptyState, Screen, useTheme } from '../ui';
import { useAppData } from './app-data';
import { PhoneHomeHeader } from './phone-nav';
import { ThreadIndex } from './thread-index';

export function ThreadListScreen() {
  const { space } = useTheme();
  const router = useRouter();
  const { threads, threadsLoaded } = useAppData();
  const newChat = () => router.push('/threads/new');

  return (
    <Screen header={false}>
      <PhoneHomeHeader current="chats" />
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
