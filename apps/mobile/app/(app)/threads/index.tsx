import { ChatView } from '../../../src/chat-ui/chat-view';
import { ThreadListScreen } from '../../../src/chat-ui/thread-list-screen';
import { useIsWide } from '../../../src/ui';

export default function ThreadsScreen() {
  const wide = useIsWide();
  return wide ? <ChatView threadId={null} /> : <ThreadListScreen />;
}
