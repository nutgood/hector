import { pathFromRoute } from '@hector/client/memory-format';
import { createFileRoute, notFound } from '@tanstack/react-router';
import { MemoryFileView } from '~/components/memory/MemoryFileView';

type FileSearch = { edit?: true };

export const Route = createFileRoute('/_app/memory/$scope/$')({
  validateSearch: (search: Record<string, unknown>): FileSearch =>
    search.edit === true || search.edit === 'true' ? { edit: true } : {},
  beforeLoad: ({ params }) => {
    if (params.scope !== 'personal' && params.scope !== 'household') throw notFound();
  },
  component: MemoryFilePage,
});

function MemoryFilePage() {
  const { scope, _splat } = Route.useParams();
  const { edit } = Route.useSearch();
  const path = pathFromRoute(_splat);
  return (
    <MemoryFileView
      key={`${scope}/${path}`}
      scope={scope === 'household' ? 'household' : 'personal'}
      path={path}
      startEditing={edit === true}
    />
  );
}
