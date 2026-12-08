import { createFileRoute } from '@tanstack/react-router';
import { BellIcon } from 'lucide-react';
import { NotificationsSettings } from '~/components/settings/NotificationsSettings';

export const Route = createFileRoute('/_app/settings/notifications')({
  staticData: {
    settingsPage: {
      label: 'Notifications',
      icon: BellIcon,
      group: 'assistant',
      order: 120,
      keywords: ['push', 'web push', 'quiet hours', 'digest', 'heartbeat', 'time zone', 'budget'],
    },
  },
  component: NotificationsSettings,
});
