import { createFileRoute } from '@tanstack/react-router';
import { PursuitsPage } from '~/components/pursuits/PursuitsPage';

export const Route = createFileRoute('/_app/pursuits/')({
  component: PursuitsPage,
});
