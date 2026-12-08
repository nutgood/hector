import { SettingsIcon } from 'lucide-react';
import { PlaceholderPage } from './PlaceholderPage';

export function SettingsPlaceholder() {
  return (
    <PlaceholderPage
      title="Settings"
      heading="Settings"
      description="Providers, runners, notifications, secrets and integrations are managed here."
      icon={<SettingsIcon />}
    />
  );
}
