import { createFileRoute } from '@tanstack/react-router';
import { CalendarClockIcon } from 'lucide-react';
import { JobsSettings } from '~/components/jobs/JobsSettings';

type JobsSearch = { new?: true };

export const Route = createFileRoute('/_app/settings/jobs')({
  validateSearch: (raw: Record<string, unknown>): JobsSearch =>
    raw.new === true || raw.new === 'true' ? { new: true } : {},
  staticData: {
    settingsPage: {
      label: 'Jobs',
      icon: CalendarClockIcon,
      group: 'assistant',
      order: 125,
      keywords: ['scheduled', 'cron', 'watches', 'heartbeat', 'run now'],
    },
  },
  component: JobsSettings,
});
