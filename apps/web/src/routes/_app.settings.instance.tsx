import { createFileRoute } from '@tanstack/react-router';
import { ServerIcon } from 'lucide-react';
import { AdminInstanceSettings } from '~/components/settings/AdminInstanceSettings';

export const Route = createFileRoute('/_app/settings/instance')({
  staticData: {
    settingsPage: {
      label: 'Instance',
      icon: ServerIcon,
      group: 'admin',
      order: 520,
      adminOnly: true,
      keywords: ['embedding', 'web search', 'pause pursuits', 'limits', 'usage'],
    },
  },
  component: AdminInstanceSettings,
});
