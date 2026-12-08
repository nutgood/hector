import { createFileRoute } from '@tanstack/react-router';
import { InfoIcon } from 'lucide-react';
import { AboutSettings } from '~/components/settings/AboutSettings';

export const Route = createFileRoute('/_app/settings/about')({
  staticData: {
    settingsPage: {
      label: 'About',
      icon: InfoIcon,
      group: 'about',
      order: 900,
      keywords: ['licenses', 'version', 'server', 't3 code', 'open source'],
    },
  },
  component: AboutSettings,
});
