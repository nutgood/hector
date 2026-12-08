import { createFileRoute } from '@tanstack/react-router';
import { KeyRoundIcon } from 'lucide-react';
import { SecretsSettings } from '~/components/settings/SecretsSettings';

export const Route = createFileRoute('/_app/settings/secrets')({
  staticData: {
    settingsPage: {
      label: 'Secrets',
      icon: KeyRoundIcon,
      group: 'vault',
      order: 200,
      keywords: ['vault', 'passwords', 'api keys', 'rotate', 'revoke', 'credentials'],
    },
  },
  component: SecretsSettings,
});
