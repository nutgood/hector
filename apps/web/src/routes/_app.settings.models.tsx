import { createFileRoute } from '@tanstack/react-router';
import { BotIcon } from 'lucide-react';
import { ModelsSettings } from '~/components/settings/ModelsSettings';

export const Route = createFileRoute('/_app/settings/models')({
  staticData: {
    settingsPage: {
      label: 'Models',
      icon: BotIcon,
      group: 'assistant',
      order: 100,
      keywords: ['model chain', 'providers', 'fallback', 'api key', 'openai', 'anthropic'],
    },
  },
  component: ModelsSettings,
});
