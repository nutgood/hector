import { BrainIcon, CalendarClockIcon, CompassIcon, InboxIcon, type LucideIcon, SettingsIcon } from 'lucide-react';

export type Destination = {
  to: '/inbox' | '/pursuits' | '/memory' | '/jobs' | '/settings';
  label: string;
  icon: LucideIcon;
  keywords: readonly string[];
};

export const DESTINATIONS = {
  inbox: { to: '/inbox', label: 'Inbox', icon: InboxIcon, keywords: ['notifications', 'approvals', 'digest'] },
  pursuits: { to: '/pursuits', label: 'Pursuits', icon: CompassIcon, keywords: ['projects', 'research'] },
  memory: { to: '/memory', label: 'Memory', icon: BrainIcon, keywords: ['notes', 'about', 'interests'] },
  jobs: {
    to: '/jobs',
    label: 'Jobs',
    icon: CalendarClockIcon,
    keywords: ['scheduled', 'cron', 'watches', 'heartbeat'],
  },
  settings: { to: '/settings', label: 'Settings', icon: SettingsIcon, keywords: ['preferences', 'account'] },
} as const satisfies Record<string, Destination>;

export const SIDEBAR_DESTINATIONS: readonly Destination[] = [
  DESTINATIONS.inbox,
  DESTINATIONS.pursuits,
  DESTINATIONS.memory,
];

export function browserLivePath(runnerId: string, approvalId: string | null = null): string {
  const path = `/runners/${encodeURIComponent(runnerId)}/live`;
  return approvalId === null ? path : `${path}?approval=${encodeURIComponent(approvalId)}`;
}
