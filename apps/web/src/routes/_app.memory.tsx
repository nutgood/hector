import { createFileRoute } from '@tanstack/react-router';
import { BrainIcon } from 'lucide-react';
import { PlaceholderPage } from '~/components/PlaceholderPage';

export const Route = createFileRoute('/_app/memory')({
  component: () => (
    <PlaceholderPage
      title="Memory"
      heading="Memory"
      description="What Hector knows about you and your household lives here, in files you can read and edit."
      icon={<BrainIcon />}
    />
  ),
});
