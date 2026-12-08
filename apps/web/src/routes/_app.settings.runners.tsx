import { createFileRoute } from '@tanstack/react-router';
import { MonitorSmartphoneIcon } from 'lucide-react';
import { RunnersSettings } from '~/components/settings/RunnersSettings';

export const Route = createFileRoute('/_app/settings/runners')({
  staticData: {
    settingsPage: {
      label: 'Runners',
      icon: MonitorSmartphoneIcon,
      group: 'assistant',
      order: 110,
      keywords: ['devices', 'pair', 'shell', 'mcp', 'allowed dirs', 'share'],
    },
  },
  component: RunnersSettings,
});
