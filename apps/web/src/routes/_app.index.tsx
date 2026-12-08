import { createFileRoute } from '@tanstack/react-router';
import { ChatView } from '~/chat/ChatView';

export const Route = createFileRoute('/_app/')({
  component: NewChatRoute,
});

function NewChatRoute() {
  return <ChatView key="new" threadId={null} />;
}
