import { createFileRoute, redirect } from '@tanstack/react-router';

export const Route = createFileRoute('/_app/threads/')({
  beforeLoad: () => {
    throw redirect({ to: '/', replace: true });
  },
});
