import { createFileRoute } from '@tanstack/react-router';
import { UsersIcon } from 'lucide-react';
import { AdminUsersSettings } from '~/components/settings/AdminUsersSettings';

export const Route = createFileRoute('/_app/settings/users')({
  staticData: {
    settingsPage: {
      label: 'Users',
      icon: UsersIcon,
      group: 'admin',
      order: 500,
      adminOnly: true,
      keywords: ['members', 'invites', 'disable', 'sign out everyone', 'household'],
    },
  },
  component: AdminUsersSettings,
});
