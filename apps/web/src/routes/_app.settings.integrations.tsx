import { createFileRoute } from '@tanstack/react-router';
import { BlocksIcon } from 'lucide-react';
import { IntegrationsSettings } from '~/components/settings/IntegrationsSettings';

type IntegrationsSearch = { name?: string };

function validateSearch(search: Record<string, unknown>): IntegrationsSearch {
  const name = search.name;
  return typeof name === 'string' && name.length > 0 && name.length <= 64 ? { name } : {};
}

export const Route = createFileRoute('/_app/settings/integrations')({
  validateSearch,
  staticData: {
    settingsPage: {
      label: 'Integrations',
      icon: BlocksIcon,
      group: 'vault',
      order: 210,
      keywords: ['installed', 'catalog', 'household', 'versions', 'diff', 'rollback', 'publish', 'uninstall'],
    },
  },
  component: IntegrationsPage,
});

function IntegrationsPage() {
  const { name } = Route.useSearch();
  const navigate = Route.useNavigate();
  return (
    <IntegrationsSettings
      selectedName={name}
      onSelect={(next) => void navigate({ search: next === undefined ? {} : { name: next }, replace: true })}
    />
  );
}
