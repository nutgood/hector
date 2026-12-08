import { createFileRoute } from '@tanstack/react-router';
import { CompassIcon } from 'lucide-react';
import { PlaceholderPage } from '~/components/PlaceholderPage';

export const Route = createFileRoute('/_app/pursuits')({
  component: () => (
    <PlaceholderPage
      title="Pursuits"
      heading="No pursuits yet"
      description="Longer projects Hector works on for you show up here, with their progress and results."
      icon={<CompassIcon />}
    />
  ),
});
