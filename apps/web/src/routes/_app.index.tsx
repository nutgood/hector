import { createFileRoute } from '@tanstack/react-router';
import { SquarePenIcon } from 'lucide-react';
import { PlaceholderPage } from '~/components/PlaceholderPage';

export const Route = createFileRoute('/_app/')({
  component: () => (
    <PlaceholderPage
      title="New chat"
      heading="Start a new chat"
      description="Ask Hector anything, or pick up a chat from the sidebar."
      icon={<SquarePenIcon />}
    />
  ),
});
