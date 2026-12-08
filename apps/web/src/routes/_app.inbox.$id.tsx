import { createFileRoute } from '@tanstack/react-router';
import { InboxItemPage } from '~/components/inbox/InboxItemPage';

export const Route = createFileRoute('/_app/inbox/$id')({
  component: InboxItemRoute,
});

function InboxItemRoute() {
  const { id } = Route.useParams();
  return <InboxItemPage key={id} id={id} />;
}
