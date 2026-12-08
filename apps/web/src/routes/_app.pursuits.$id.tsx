import { createFileRoute } from '@tanstack/react-router';
import { PursuitPage } from '~/components/pursuits/PursuitPage';

export const Route = createFileRoute('/_app/pursuits/$id')({
  component: PursuitRoute,
});

function PursuitRoute() {
  const { id } = Route.useParams();
  return <PursuitPage key={id} id={id} />;
}
