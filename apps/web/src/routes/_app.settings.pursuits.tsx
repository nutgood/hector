import { createFileRoute } from '@tanstack/react-router';
import { CompassIcon } from 'lucide-react';
import { PursuitsSettings } from '~/components/settings/PursuitsSettings';

export const Route = createFileRoute('/_app/settings/pursuits')({
  staticData: {
    settingsPage: {
      label: 'Pursuits',
      icon: CompassIcon,
      group: 'assistant',
      order: 130,
      keywords: ['background', 'interests', 'sandbox', 'per day'],
    },
  },
  component: PursuitsSettings,
});
