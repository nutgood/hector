import { createFileRoute } from '@tanstack/react-router';
import { JobsPage } from '~/components/jobs/JobsPage';

type JobsSearch = { new?: true };

export const Route = createFileRoute('/_app/jobs')({
  validateSearch: (raw: Record<string, unknown>): JobsSearch =>
    raw.new === true || raw.new === 'true' ? { new: true } : {},
  component: JobsPage,
});
