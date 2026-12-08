import { createFileRoute } from '@tanstack/react-router';
import { ChatView } from '~/chat/ChatView';

export const Route = createFileRoute('/_app/threads/$id')({
  component: ThreadRoute,
});

function ThreadRoute() {
  const { id } = Route.useParams();
  return <ChatView key={id} threadId={id} />;
}
