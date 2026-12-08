import { createFileRoute } from '@tanstack/react-router';
import { InboxIcon } from 'lucide-react';
import { PlaceholderPage } from '~/components/PlaceholderPage';

export const Route = createFileRoute('/_app/inbox')({
  component: () => (
    <PlaceholderPage
      title="Inbox"
      heading="Nothing needs you"
      description="Updates, approvals and finished work from Hector land here."
      icon={<InboxIcon />}
    />
  ),
});
