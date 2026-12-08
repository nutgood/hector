import { createFileRoute } from '@tanstack/react-router';
import { Settings2Icon } from 'lucide-react';
import { GeneralSettings } from '~/components/settings/GeneralSettings';

export const Route = createFileRoute('/_app/settings/general')({
  staticData: {
    settingsPage: {
      label: 'General',
      icon: Settings2Icon,
      group: 'account',
      order: 10,
      keywords: [
        'account',
        'profile',
        'name',
        'theme',
        'devices',
        'passkeys',
        'recovery codes',
        'sign out',
        'approvals',
      ],
    },
  },
  component: GeneralSettings,
});
