import { createFileRoute } from '@tanstack/react-router';
import { MessagesSquareIcon } from 'lucide-react';
import { PlaceholderPage } from '~/components/PlaceholderPage';

export const Route = createFileRoute('/_app/threads/$id')({
  component: () => (
    <PlaceholderPage
      title="Chat"
      heading="Pick a chat to continue"
      description="Select a chat from the sidebar or start a new one."
      icon={<MessagesSquareIcon />}
    />
  ),
});
