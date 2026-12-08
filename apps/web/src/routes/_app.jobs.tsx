import { createFileRoute, redirect } from '@tanstack/react-router';

export const Route = createFileRoute('/_app/jobs')({
  beforeLoad: ({ search }) => {
    throw redirect({ to: '/settings/jobs', search, replace: true });
  },
});
