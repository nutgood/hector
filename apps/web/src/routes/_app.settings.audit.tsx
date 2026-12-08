import { createFileRoute } from '@tanstack/react-router';
import { ScrollTextIcon } from 'lucide-react';
import { AdminAuditSettings } from '~/components/settings/AdminAuditSettings';

export const Route = createFileRoute('/_app/settings/audit')({
  staticData: {
    settingsPage: {
      label: 'Audit log',
      icon: ScrollTextIcon,
      group: 'admin',
      order: 510,
      adminOnly: true,
      keywords: ['events', 'security', 'history', 'log'],
    },
  },
  component: AdminAuditSettings,
});
