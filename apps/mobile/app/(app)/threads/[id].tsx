import { useLocalSearchParams } from 'expo-router';
import { ChatView } from '../../../src/chat-ui/chat-view';

export default function ChatScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const threadId = id === 'new' ? null : id;
  return <ChatView key={threadId ?? 'new'} threadId={threadId} />;
}
